// Images given by their address on the web (a token or a custom card found online): downloaded
// once through `Http`, kept in the image cache and printed as they are.
import { createHash } from 'node:crypto';
import type { Cache } from './cache.ts';
import { MAX_WEB_IMAGE_BYTES } from './config.ts';
import { RETRY_AFTER_MS } from './gatherer.ts';
import type { FoundImages } from './gatherer.ts';
import type { Http } from './http.ts';

/** The formats the PDF can take (WebP is converted in the browser). */
const EXTENSIONS = ['png', 'jpg', 'webp'] as const;
type Extension = (typeof EXTENSIONS)[number];
/** Redirects followed at most (each new address is checked like the first). */
const MAX_REDIRECTS = 3;

/** The format of an image from its first bytes, or null for anything else (GIF, SVG, HTML...). */
export function imageFormat(data: Uint8Array): Extension | null {
  const at = (offset: number, ...bytes: number[]): boolean => bytes.every((b, i) => data[offset + i] === b);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (at(0, 0xff, 0xd8, 0xff)) return 'jpg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp'; // "RIFF....WEBP"
  return null;
}

/**
 * True for an address of this computer or of the local network (written as such: names are not
 * resolved), which the app never asks for: a shared decklist must not make it probe the network.
 */
export function isLocalAddress(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '') return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.includes(':')) {
    return host === '::' || host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host) || host.startsWith('::ffff:');
  }
  return false;
}

/** Cache file of an image address, without its extension: "web_<sha1 of the address>". */
function baseName(url: string): string {
  return `web_${createHash('sha1').update(url).digest('hex')}`;
}

export class WebImages {
  private readonly http: Http;
  private readonly cache: Cache;
  private readonly now: () => number;
  /** Address -> time before which it is not tried again. */
  private readonly failedUntil = new Map<string, number>();

  constructor(http: Http, cache: Cache, now: () => number = Date.now) {
    this.http = http;
    this.cache = cache;
    this.now = now;
  }

  /** The image at this address (downloaded unless already in the cache), or null with the reason in `reasons`. */
  async imageOf(url: string, reasons: string[]): Promise<FoundImages | null> {
    const parsed = new URL(url);
    const source = `image from ${parsed.hostname}`;
    const cached = await this.cached(url);
    if (cached) return { files: [cached], source, incomplete: false };
    if ((this.failedUntil.get(url) ?? 0) > this.now()) {
      reasons.push('the image could not be downloaded a moment ago: try again later');
      return null;
    }
    const result = await this.download(parsed);
    if (typeof result === 'string') {
      reasons.push(result);
      this.failedUntil.set(url, this.now() + RETRY_AFTER_MS);
      return null;
    }
    const file = `${baseName(url)}.${result.ext}`;
    await this.cache.writeImage(file, result.data);
    return { files: [file], source, incomplete: false };
  }

  /** The cached image of an address, if any. */
  private async cached(url: string): Promise<string | null> {
    for (const ext of EXTENSIONS) {
      const file = `${baseName(url)}.${ext}`;
      if (await this.cache.hasImage(file)) return file;
    }
    return null;
  }

  /** The image at an address (following a few redirects), or why it cannot be had. */
  private async download(start: URL): Promise<{ data: Uint8Array; ext: Extension } | string> {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'only http and https addresses can be downloaded';
      if (isLocalAddress(url)) return 'addresses of this computer or of the local network are not downloaded';
      let res: Response;
      try {
        res = await this.http.get(url.toString(), 'web', { timeoutMs: 60_000, attempts: 2, redirect: 'manual' });
      } catch {
        return `${url.hostname} could not be reached`;
      }
      const location = res.headers.get('Location');
      if (res.status >= 300 && res.status < 400 && location) {
        await res.arrayBuffer().catch(() => undefined);
        try {
          url = new URL(location, url);
        } catch {
          return `${url.hostname} redirects to an invalid address`;
        }
        continue;
      }
      if (!res.ok) {
        await res.arrayBuffer().catch(() => undefined);
        return `${url.hostname} answered HTTP ${res.status}`;
      }
      const declared = Number(res.headers.get('Content-Length') ?? '0');
      if (declared > MAX_WEB_IMAGE_BYTES) {
        await res.body?.cancel().catch(() => undefined);
        return `the image is larger than ${MAX_WEB_IMAGE_BYTES / 1_000_000} MB`;
      }
      const data = await readLimited(res, MAX_WEB_IMAGE_BYTES);
      if (!data) return `the image is larger than ${MAX_WEB_IMAGE_BYTES / 1_000_000} MB`;
      const ext = imageFormat(data);
      if (!ext) return 'the address is not a PNG, JPEG or WebP image (copy the address of the image itself, not of its page)';
      return { data, ext };
    }
    return `${start.hostname} redirects too many times`;
  }
}

/** The body of an answer, or null when it is longer than `max` bytes (reading stops there). */
async function readLimited(res: Response, max: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > max) return null; // leaving the loop cancels the rest of the body
    chunks.push(chunk);
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  return data;
}

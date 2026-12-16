// Links the user may paste in a decklist (card pages on Gatherer or Scryfall, images on the web) and the print ids made from them.
import { GATHERER_LANG, gathererPageUrl } from './config.ts';

/** `decodeURIComponent` that gives the text back as it is when it is not valid percent-encoding. */
export function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** A card page on Gatherer, as the user gave it: SET (Gatherer's code), language ("it-it"), number, slug. */
export interface GathererLink {
  set: string;
  lang: string;
  number: string;
  slug: string;
}

const GATHERER_LINK =
  /^(?:https?:\/\/)?(?:www\.)?gatherer\.wizards\.com\/([A-Za-z0-9]{1,8})\/([A-Za-z]{2}-[A-Za-z]{2})\/([\w-]{1,20})(?:\/([^/?#\s]{0,150}))?\/?(?:[?#]\S*)?$/;
const LINK_ID_PREFIX = 'gatherer:';
const GATHERER_LANGS = new Set(Object.values(GATHERER_LANG));

/**
 * The card page of a Gatherer link ("https://gatherer.wizards.com/NEO/it-it/141/fable-of-the-mirror-breaker"),
 * or null when the text is not one (or names a language Gatherer does not have).
 */
export function parseGathererLink(text: string): GathererLink | null {
  const m = GATHERER_LINK.exec(text.trim());
  const lang = (m?.[2] ?? '').toLowerCase();
  if (!m || !GATHERER_LANGS.has(lang)) return null;
  const slug = safeDecode(m[4] ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '');
  return { set: (m[1] ?? '').toUpperCase(), lang, number: m[3] ?? '', slug };
}

/**
 * Print id of a card given by its Gatherer link: "gatherer:" and the path of the page
 * ("gatherer:NEO/it-it/141/fable-of-the-mirror-breaker"). Accepted wherever a print id is.
 */
export function gathererLinkId(link: GathererLink): string {
  return `${LINK_ID_PREFIX}${link.set}/${link.lang}/${link.number}${link.slug ? `/${link.slug}` : ''}`;
}

/** The Gatherer link of a print id made by `gathererLinkId`, or null for the other ids. */
export function parseGathererLinkId(id: string): GathererLink | null {
  return id.startsWith(LINK_ID_PREFIX) ? parseGathererLink(`gatherer.wizards.com/${id.slice(LINK_ID_PREFIX.length)}`) : null;
}

/** Address of the page of a Gatherer link. */
export function gathererLinkUrl(link: GathererLink): string {
  const base = gathererPageUrl(link.set, link.lang, link.number);
  return link.slug ? `${base}/${link.slug}` : base;
}

/** A card page on Scryfall, as the user gave it: set code, collector number, language (null: Scryfall's default) and slug. */
export interface ScryfallLink {
  set: string;
  number: string;
  lang: string | null;
  slug: string;
}

/** Language codes Scryfall puts in its card addresses ("/card/neo/141/it/..."). */
const SCRYFALL_LANGS = new Set(['en', 'es', 'fr', 'de', 'it', 'pt', 'ja', 'ko', 'ru', 'zhs', 'zht', 'he', 'la', 'grc', 'ar', 'sa', 'ph']);
const SCRYFALL_LINK =
  /^(?:https?:\/\/)?(?:www\.)?scryfall\.com\/card\/([A-Za-z0-9]{2,6})\/([^/?#\s]{1,20})((?:\/[^/?#\s]{1,150}){0,2})\/?(?:[?#]\S*)?$/;
const SCRYFALL_LINK_ID_PREFIX = 'scryfall-card:';

/**
 * The card page of a Scryfall link ("https://scryfall.com/card/tmid/9/insect", with or without a
 * language before the slug: "/card/neo/141/it/..."), or null when the text is not one. Tokens and
 * other cards Gatherer does not have are found this way.
 */
export function parseScryfallLink(text: string): ScryfallLink | null {
  const m = SCRYFALL_LINK.exec(text.trim());
  if (!m) return null;
  const number = safeDecode(m[2] ?? '');
  if (!/^[\w-]{1,20}$/.test(number)) return null;
  const rest = (m[3] ?? '').split('/').filter(Boolean).map((part) => safeDecode(part).toLowerCase());
  const lang = rest.length === 2 || (rest.length === 1 && SCRYFALL_LANGS.has(rest[0] ?? '')) ? (rest[0] ?? null) : null;
  if (lang !== null && !SCRYFALL_LANGS.has(lang)) return null;
  const slug = (lang === null ? rest[0] : rest[1]) ?? '';
  return { set: (m[1] ?? '').toLowerCase(), number, lang, slug: slug.replace(/[^a-z0-9-]/g, '') };
}

/** Print id of a card given by its Scryfall link: "scryfall-card:tmid/9/insect" (Scryfall's scans). */
export function scryfallLinkId(link: ScryfallLink): string {
  return SCRYFALL_LINK_ID_PREFIX + [link.set, link.number, link.lang, link.slug].filter(Boolean).join('/');
}

/** The Scryfall link of a print id made by `scryfallLinkId`, or null for the other ids. */
export function parseScryfallLinkId(id: string): ScryfallLink | null {
  return id.startsWith(SCRYFALL_LINK_ID_PREFIX) ? parseScryfallLink(`scryfall.com/card/${id.slice(SCRYFALL_LINK_ID_PREFIX.length)}`) : null;
}

/** Address of the page of a Scryfall link. */
export function scryfallLinkUrl(link: ScryfallLink): string {
  return `https://scryfall.com/card/${[link.set, encodeURIComponent(link.number), link.lang, link.slug].filter(Boolean).join('/')}`;
}

/** Longest image address accepted (the print id carries it). */
export const MAX_IMAGE_URL = 1000;
const IMAGE_LINK_ID_PREFIX = 'image:';

/**
 * The address of an image on the web ("https://example.com/insect-token.png"): any http(s) address
 * that is not a card page of Gatherer or Scryfall. Null when the text is not one, or carries a user
 * name or password.
 */
export function parseImageLink(text: string): string | null {
  const trimmed = text.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed) || trimmed.length > MAX_IMAGE_URL) return null;
  if (parseGathererLink(trimmed) || parseScryfallLink(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.username || url.password || !url.hostname) return null;
  return url.toString().length <= MAX_IMAGE_URL ? url.toString() : null;
}

/** Print id of an image given by its address: "image:" and the address. */
export function imageLinkId(url: string): string {
  return IMAGE_LINK_ID_PREFIX + url;
}

/** The address of a print id made by `imageLinkId`, or null for the other ids. */
export function parseImageLinkId(id: string): string | null {
  return id.startsWith(IMAGE_LINK_ID_PREFIX) ? parseImageLink(id.slice(IMAGE_LINK_ID_PREFIX.length)) : null;
}

/**
 * A name for an image given by its address, from its file name ("insect_token-2.png" -> "Insect
 * token 2"), else (no file name, or only a code such as a UUID) "Image from <site>".
 */
export function imageLinkName(url: string): string {
  const parsed = new URL(url);
  const file = safeDecode(parsed.pathname.split('/').filter(Boolean).pop() ?? '')
    .replace(/\.[A-Za-z0-9]{2,5}$/, '')
    .replace(/[-_+.\s]+/g, ' ')
    .trim()
    .slice(0, 100)
    .trim();
  const name = file && !/^[\da-f ]+$/i.test(file) ? file : `Image from ${parsed.hostname.replace(/^www\./, '')}`;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** True for a card line written as a link (Gatherer, Scryfall or an image): its name is the link, not a card name. */
export function isLinkName(name: string): boolean {
  return parseGathererLink(name) !== null || parseScryfallLink(name) !== null || parseImageLink(name) !== null;
}

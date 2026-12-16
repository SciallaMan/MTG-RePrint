import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePrintRequest, parseResolveRequest } from '../src/app.ts';
import { resolveDeck } from '../src/deck.ts';
import { parseDecklist } from '../src/decklist.ts';
import {
  imageLinkId,
  imageLinkName,
  isLinkName,
  parseImageLink,
  parseImageLinkId,
  parseScryfallLink,
  parseScryfallLinkId,
  scryfallLinkId,
  scryfallLinkUrl,
} from '../src/links.ts';
import type { ResolveEvent } from '../src/types.ts';
import { imageFormat, isLocalAddress } from '../src/webimages.ts';
import { PNG, card, json, png, rig } from './helpers.ts';

const TOKEN_LINK = 'https://scryfall.com/card/tmid/9/insect';
const TOKEN_ID = 'scryfall-card:tmid/9/insect';
const SCAN = 'https://cards.scryfall.io/png/front/a/b/insect.png?1700000000';
const INSECT = card({
  id: 'insect-id',
  name: 'Insect',
  lang: 'en',
  set: 'tmid',
  collector_number: '9',
  layout: 'token',
  image_uris: { png: SCAN },
});
const IMAGE = 'https://example.com/tokens/insect_token-2.png';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 1]);

const collect = (events: ResolveEvent[]) => (event: ResolveEvent) => {
  events.push(event);
};

test('Scryfall links are recognised, with or without language, slug, https or query', () => {
  assert.deepEqual(parseScryfallLink(TOKEN_LINK), { set: 'tmid', number: '9', lang: null, slug: 'insect' });
  assert.deepEqual(parseScryfallLink('scryfall.com/card/NEO/141/it/fable-of-the-mirror-breaker?utm=x'), {
    set: 'neo',
    number: '141',
    lang: 'it',
    slug: 'fable-of-the-mirror-breaker',
  });
  assert.deepEqual(parseScryfallLink('https://www.scryfall.com/card/neo/141/ja'), { set: 'neo', number: '141', lang: 'ja', slug: '' });
  assert.deepEqual(parseScryfallLink('https://scryfall.com/card/neo/141/'), { set: 'neo', number: '141', lang: null, slug: '' });
  assert.equal(parseScryfallLink('https://scryfall.com/card/neo/141/xx/slug'), null, 'unknown language');
  assert.equal(parseScryfallLink('https://scryfall.com/search?q=insect'), null);
  assert.equal(parseScryfallLink('https://example.com/card/neo/141'), null);
  const link = parseScryfallLink(TOKEN_LINK);
  assert.ok(link);
  assert.equal(scryfallLinkId(link), TOKEN_ID);
  assert.deepEqual(parseScryfallLinkId(TOKEN_ID), link);
  assert.equal(scryfallLinkUrl(link), TOKEN_LINK);
  assert.equal(scryfallLinkId({ set: 'neo', number: '141', lang: 'it', slug: '' }), 'scryfall-card:neo/141/it');
});

test('image links: any http(s) address that is not a card page, named after its file', () => {
  assert.equal(parseImageLink(IMAGE), IMAGE);
  assert.equal(parseImageLink('ftp://example.com/a.png'), null);
  assert.equal(parseImageLink('https://user:pw@example.com/a.png'), null);
  assert.equal(parseImageLink(TOKEN_LINK), null, 'a Scryfall page is a card, not an image');
  assert.equal(parseImageLink('https://gatherer.wizards.com/NEO/it-it/141/x'), null);
  assert.equal(parseImageLink(`https://example.com/${'a'.repeat(1000)}.png`), null, 'too long');
  assert.equal(parseImageLinkId(imageLinkId(IMAGE)), IMAGE);
  assert.equal(imageLinkName(IMAGE), 'Insect token 2');
  assert.equal(imageLinkName('https://www.example.com/'), 'Image from example.com');
  assert.equal(imageLinkName('https://cards.scryfall.io/large/front/d/5/d53e20ee-b43c-45aa-9921-2c6f7ddc27fb.jpg'), 'Image from cards.scryfall.io');
  assert.equal(imageLinkName('https://example.com/Elfo%20Guerriero.jpg?w=300'), 'Elfo Guerriero');
  assert.ok(isLinkName(TOKEN_LINK) && isLinkName(IMAGE) && !isLinkName('Insect'));
});

test('a decklist line can be a Scryfall link or an image address, with a quantity', () => {
  assert.deepEqual(parseDecklist(`3 ${TOKEN_LINK}\n2x ${IMAGE}\n0 ${IMAGE}`), [
    { qty: 3, name: TOKEN_LINK, setCode: null, number: null, printId: TOKEN_ID },
    { qty: 2, name: 'Insect token 2', setCode: null, number: null, printId: `image:${IMAGE}` },
  ]);
});

test('the new print ids are accepted wherever a print id is', () => {
  const imageId = imageLinkId(IMAGE);
  assert.deepEqual(parsePrintRequest({ id: TOKEN_ID, lang: 'it' }), { id: TOKEN_ID, lang: 'it' });
  assert.deepEqual(parsePrintRequest({ id: imageId, lang: 'it' }), { id: imageId, lang: 'it' });
  const request = parseResolveRequest({
    decklist: '',
    lang: 'it',
    entries: [
      { qty: 1, name: 'Insect', setCode: 'tmid', number: '9', printId: TOKEN_ID },
      { qty: 1, name: 'Insect token 2', setCode: null, number: null, printId: imageId },
    ],
    pins: { insect: TOKEN_ID },
  });
  assert.notEqual(typeof request, 'string');
  assert.equal(typeof parsePrintRequest({ id: 'image:javascript:alert(1)', lang: 'it' }), 'string');
  assert.equal(typeof parsePrintRequest({ id: 'scryfall-card:../x', lang: 'it' }), 'string');
});

test('a Scryfall link is printed with Scryfall scan, and its line gets the card name, set and number', async () => {
  const { resolver, urls } = await rig((url) => {
    if (url.host === 'api.scryfall.com') return url.pathname === '/cards/tmid/9' ? json(INSECT) : null;
    return url.host === 'cards.scryfall.io' ? png() : null;
  });
  const events: ResolveEvent[] = [];
  await resolveDeck(resolver, { decklist: `3 ${TOKEN_LINK}`, lang: 'it', sets: [], skipBasicLands: false }, collect(events));
  const start = events.find((e) => e.type === 'start');
  assert.deepEqual(start?.type === 'start' && start.entries, [{ qty: 3, name: 'Insect', setCode: 'tmid', number: '9', printId: TOKEN_ID }]);
  const found = events.find((e) => e.type === 'card');
  assert.ok(found?.type === 'card' && found.status === 'ok');
  assert.equal(found.card.scryfallId, TOKEN_ID);
  assert.equal(found.card.imageSource, 'scryfall');
  assert.equal(found.card.gathererUrl, null, 'Gatherer has no page of a token');
  assert.deepEqual(found.card.images, ['scryfall_insect-id_0_1700000000.png']);
  assert.ok(!urls.some((u) => u.includes('gatherer')), 'Gatherer is never asked');
  assert.equal(urls.filter((u) => u.includes('/cards/tmid/9')).length, 1, 'looked up once, to name the line and to show it');
});

test('a Scryfall link that names a language asks for that language, and a missing card says so', async () => {
  const { resolver, urls } = await rig(() => null);
  const events: ResolveEvent[] = [];
  await resolveDeck(
    resolver,
    { decklist: 'https://scryfall.com/card/tmid/99/it/x', lang: 'it', sets: [], skipBasicLands: false },
    collect(events),
  );
  assert.ok(urls.some((u) => u.endsWith('/cards/tmid/99/it')));
  const missing = events.find((e) => e.type === 'card');
  assert.ok(missing?.type === 'card' && missing.status === 'not_found');
  assert.match(missing.message, /^Scryfall link: Scryfall has no card TMID #99 in IT/);
});

test('an image address is downloaded once, kept in the cache and printed as it is', async () => {
  const { resolver, urls } = await rig((url) => (url.toString() === IMAGE ? png() : null));
  const events: ResolveEvent[] = [];
  await resolveDeck(resolver, { decklist: `2 ${IMAGE}`, lang: 'it', sets: [], skipBasicLands: false }, collect(events));
  const found = events.find((e) => e.type === 'card');
  assert.ok(found?.type === 'card' && found.status === 'ok');
  assert.equal(found.card.imageSource, 'web');
  assert.equal(found.card.printedName, 'Insect token 2');
  assert.equal(found.card.scryfallUrl, IMAGE);
  assert.equal(found.card.gathererUrl, null);
  assert.match(found.card.images[0] ?? '', /^web_[0-9a-f]{40}\.png$/);
  const again = await resolver.print(imageLinkId(IMAGE));
  assert.deepEqual(again.images?.files, found.card.images);
  assert.equal(urls.length, 1, 'the second time it comes from the cache');
});

test('an image address that gives no PNG, JPEG or WebP image fails with the reason, and no name search', async () => {
  const page = 'https://example.com/page.html';
  const big = 'https://example.com/big.png';
  const { resolver, urls } = await rig((url) => {
    if (url.toString() === page) return new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } });
    if (url.toString() === big) return new Response(PNG, { headers: { 'Content-Length': '999999999' } });
    return null;
  });
  const events: ResolveEvent[] = [];
  await resolveDeck(resolver, { decklist: `${page}\n${big}\nhttps://example.com/gone.png`, lang: 'it', sets: [], skipBasicLands: false }, collect(events));
  const messages = events.flatMap((e) => (e.type === 'card' && e.status !== 'ok' ? [e.message] : []));
  assert.equal(messages.length, 3);
  assert.match(messages[0] ?? '', /^Image: the address is not a PNG, JPEG or WebP image/);
  assert.match(messages[1] ?? '', /^Image: the image is larger than 20 MB/);
  assert.match(messages[2] ?? '', /^Image: example\.com answered HTTP 404/);
  assert.ok(!urls.some((u) => u.includes('scryfall') || u.includes('gatherer')), 'no card search for an image');
});

test('local addresses are never asked for, not even through a redirect', async () => {
  const { resolver, urls } = await rig((url) =>
    url.host === 'example.com' ? new Response(null, { status: 302, headers: { Location: 'http://192.168.1.1/admin' } }) : png(),
  );
  const direct = await resolver.print(imageLinkId('http://127.0.0.1:8080/x.png'));
  assert.equal(direct.images, null);
  assert.match(direct.reasons.join(), /local network/);
  const redirected = await resolver.print(imageLinkId('https://example.com/x.png'));
  assert.equal(redirected.images, null);
  assert.match(redirected.reasons.join(), /local network/);
  assert.deepEqual(urls, ['https://example.com/x.png']);
});

test('image formats and local addresses', () => {
  assert.equal(imageFormat(PNG), 'png');
  assert.equal(imageFormat(JPEG), 'jpg');
  assert.equal(imageFormat(WEBP), 'webp');
  assert.equal(imageFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38])), null, 'GIF');
  assert.equal(imageFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])), null, 'a RIFF that is not WebP');
  for (const local of ['http://localhost/a', 'http://10.0.0.2/a', 'http://172.20.1.1/a', 'http://[::1]/a', 'http://169.254.1.1/a', 'http://printer.local/a']) {
    assert.ok(isLocalAddress(new URL(local)), local);
  }
  for (const remote of ['https://example.com/a', 'http://8.8.8.8/a', 'http://172.32.0.1/a']) {
    assert.ok(!isLocalAddress(new URL(remote)), remote);
  }
});

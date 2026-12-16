import { BASIC_LANDS } from './config.ts';
import { parseDecklist } from './decklist.ts';
import { explain, parseScryfallImageId, parseTranslationId } from './resolver.ts';
import type { FoundImages } from './gatherer.ts';
import { gathererLink } from './gatherer.ts';
import {
  gathererLinkUrl,
  isLinkName,
  parseGathererLink,
  parseGathererLinkId,
  parseImageLinkId,
  parseScryfallLink,
  parseScryfallLinkId,
} from './links.ts';
import type { Resolver } from './resolver.ts';
import { printedName, scryfallUrl } from './scryfall.ts';
import type { ScryfallCard } from './scryfall.ts';
import type { DeckEntry, ImageSource, ResolveEvent, ResolveRequest, ResolvedCard } from './types.ts';

export const INCOMPLETE_NOTE = 'back face not available on Gatherer: only the front is printed';
export const PIN_LOST_NOTE = 'the version chosen by hand has no image any more: another print was used';

/** Whose images a print id stands for: Scryfall's scans, an image on the web, else Gatherer's. */
export function imageSourceOf(id: string): ImageSource {
  if (parseScryfallImageId(id) || parseScryfallLinkId(id)) return 'scryfall';
  return parseImageLinkId(id) ? 'web' : 'gatherer';
}

/**
 * The card sent to the browser, from a Scryfall print and its images (Gatherer's, Scryfall's scans,
 * or an image on the web, whose "card" has only a name).
 */
export function toResolvedCard(
  card: ScryfallCard,
  images: FoundImages,
  extra: { requestedLang: string; requested: string | null; requestedSetFound: boolean; langNote: string | null },
): ResolvedCard {
  const image = parseImageLinkId(card.id);
  return {
    scryfallId: card.id,
    name: card.name,
    printedName: printedName(card),
    setCode: card.set,
    collectorNumber: card.collector_number,
    lang: card.lang,
    requestedLang: extra.requestedLang,
    requested: extra.requested,
    requestedSetFound: extra.requestedSetFound,
    images: images.files,
    imageSource: imageSourceOf(card.id),
    source: images.source,
    note: [extra.langNote, images.incomplete ? INCOMPLETE_NOTE : null].filter(Boolean).join('; ') || null,
    incomplete: images.incomplete,
    gathererOnly: parseTranslationId(card.id) !== null,
    gathererUrl: image || parseScryfallLinkId(card.id) ? null : (linkUrl(card.id) ?? gathererLink(card)),
    scryfallUrl: image ?? scryfallUrl(card),
  };
}

/** The card sent to the browser for a print chosen by hand: nothing was asked for, nothing to explain. */
export function chosenPrintCard(card: ScryfallCard, images: FoundImages, requestedLang: string): ResolvedCard {
  return toResolvedCard(card, images, { requestedLang, requested: null, requestedSetFound: true, langNote: null });
}

/** The reasons why a print could not be used, each once, as one sentence. */
export function joinReasons(reasons: readonly string[]): string {
  return [...new Set(reasons)].join('; ');
}

/** Why a card given by a link (Gatherer, Scryfall or an image) could not be had. */
function linkFailure(entry: DeckEntry, reasons: readonly string[]): string {
  const why = joinReasons(reasons);
  if (parseImageLinkId(entry.printId ?? '')) return `Image: ${why || 'it could not be downloaded'}`;
  if (parseScryfallLink(entry.name)) return `Scryfall link: ${why || 'no card on this Scryfall page'}`;
  return `Gatherer link: ${why || 'no card on this Gatherer page'}`;
}

function linkUrl(id: string): string | null {
  const link = parseGathererLinkId(id);
  return link ? gathererLinkUrl(link) : null;
}

/**
 * A line that was a Gatherer or Scryfall link gets the card's name, set and number (the link stays
 * its `printId`), so the list shows and saves it like the others. Unchanged if the link gives nothing.
 */
async function nameLinkEntry(print: (id: string) => ReturnType<Resolver['print']>, entry: DeckEntry): Promise<DeckEntry> {
  if (!entry.printId) return entry;
  const gatherer = parseGathererLinkId(entry.printId) && parseGathererLink(entry.name);
  const scryfall = parseScryfallLinkId(entry.printId) && parseScryfallLink(entry.name);
  if (!gatherer && !scryfall) return entry;
  try {
    const { card, images } = await print(entry.printId);
    if (!card || !images) return entry;
    return { ...entry, name: card.name, setCode: card.set, number: card.collector_number };
  } catch {
    return entry;
  }
}

/** Resolve every card of a decklist, reporting each result as soon as it is known. */
export async function resolveDeck(
  resolver: Resolver,
  request: ResolveRequest,
  emit: (event: ResolveEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const pins = request.pins ?? {};
  // the prints of the links are looked up once, to name their lines and to show them
  const links = new Map<string, ReturnType<Resolver['print']>>();
  const print = (id: string): ReturnType<Resolver['print']> => {
    if (!parseGathererLinkId(id) && !parseScryfallLinkId(id)) return resolver.print(id);
    const known = links.get(id) ?? resolver.print(id);
    links.set(id, known);
    return known;
  };
  const entries: DeckEntry[] = [];
  for (const e of request.entries ?? parseDecklist(request.decklist)) {
    if (request.skipBasicLands && BASIC_LANDS.has(e.name.toLowerCase())) continue;
    const pin = pins[e.name.toLowerCase()];
    entries.push(pin && !e.printId && !e.setCode && !e.number ? { ...e, printId: pin } : await nameLinkEntry(print, e));
    if (signal?.aborted) return;
  }
  emit({ type: 'start', entries });

  let found = 0;
  let failed = 0;
  for (const [index, entry] of entries.entries()) {
    if (signal?.aborted) return;
    const sets = entry.setCode ? [entry.setCode] : request.sets;
    const requested = [sets.map((s) => s.toUpperCase()).join('/'), entry.number ? `#${entry.number}` : '']
      .filter(Boolean)
      .join(' ') || null;
    try {
      let pinLost = false;
      if (entry.printId) {
        // a print chosen by hand (saved list): used as is, unless its images can no longer be had
        const pinned = await print(entry.printId);
        if (pinned.card && pinned.images) {
          const card = chosenPrintCard(pinned.card, pinned.images, request.lang);
          found++;
          emit({ type: 'card', index, status: 'ok', card });
          continue;
        }
        if (isLinkName(entry.name) || parseImageLinkId(entry.printId)) {
          // a link that gives no card, or an image: there is no card name to look for instead
          failed++;
          emit({ type: 'card', index, status: 'not_found', message: linkFailure(entry, pinned.reasons) });
          continue;
        }
        pinLost = true;
      }
      const { found: hit, diag } = await resolver.findCard(entry.name, request.lang, sets, entry.number);
      if (!hit) {
        failed++;
        emit({ type: 'card', index, status: 'not_found', message: explain(diag, request.lang) });
        continue;
      }
      const card = toResolvedCard({ ...hit.card, lang: hit.lang }, hit, {
        requestedLang: request.lang,
        requested,
        requestedSetFound: requested === null || hit.requestedSetFound,
        langNote:
          [pinLost ? PIN_LOST_NOTE : null, hit.lang !== request.lang ? explain(diag, request.lang) : null]
            .filter(Boolean)
            .join('; ') || null,
      });
      found++;
      emit({ type: 'card', index, status: 'ok', card });
    } catch (error) {
      if (signal?.aborted) return;
      failed++;
      emit({ type: 'card', index, status: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }
  emit({ type: 'done', found, failed });
}

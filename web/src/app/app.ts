import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, viewChild } from '@angular/core';
import type { ElementRef } from '@angular/core';
import { Api } from './api';
import type {
  Availability,
  DeckEntry,
  ImageSource,
  PrintOption,
  ResolveEvent,
  ResolveRequest,
  ResolvedCard,
  UpdateInfo,
  WishlistSummary,
} from './api-types';
import { PAGE_FORMATS, PAGE_MM, buildPdf, pdfFileName, perPage, toPageFormat } from './pdf/pdf';
import type { PageFormat, Slot } from './pdf/pdf';
import { webpToPng } from './webp';
import { MAX_QTY, addEntries, pinsOf, removeLine, toDecklist } from './wishlist';

interface Row {
  entry: DeckEntry;
  state: 'pending' | 'ok' | 'not_found' | 'error';
  card?: ResolvedCard;
  message?: string;
  /**
   * Versions of the card dialog, by language: the prints Gatherer has (with Gatherer's images) and
   * those Scryfall lists (with Scryfall's scans).
   */
  lists?: Record<string, Partial<Record<Source, VersionList>>>;
  /** A version chosen in the card dialog is being fetched. */
  switching?: boolean;
  /** Why the version chosen in the card dialog could not be used. */
  versionError?: string;
}

/** Where a list of versions, and the images of its versions, come from (an image from the web has no versions). */
type Source = Exclude<ImageSource, 'web'>;
const SOURCES: readonly Source[] = ['gatherer', 'scryfall'];
const SOURCE_NAME: Record<Source, string> = { gatherer: 'Gatherer', scryfall: 'Scryfall' };

interface VersionList {
  state: 'loading' | 'loaded' | 'error';
  prints: PrintOption[];
}

interface VersionChoice {
  id: string;
  /** Set name (or code). */
  title: string;
  /** "NEO #141 · 2022". */
  detail: string;
  /** What the list's source has of its images, once known. */
  status: string;
  disabled: boolean;
  /** The print in use (the same id). */
  current: boolean;
  /** Its image is already in the cache: it shows (and is used) at once. */
  cached: boolean;
}

/** A version shown in the card dialog in place of the card, while the pointer is on it (only when its image is in the cache). */
interface Preview {
  index: number;
  id: string;
  /** Its images, one per face. */
  files: string[];
}

interface Settings {
  lang: string;
  sets: string;
  skipBasicLands: boolean;
  format: PageFormat;
  cutMarks: boolean;
}

/** Said under a version in the card dialog when its source has not all its images (nothing when it has them). */
const AVAILABILITY_TEXT: Record<Availability, string> = { full: '', front: 'front only', none: 'no image' };

const STORAGE_KEY = 'mtg-reprint.settings';
/** The version whose "new version" notice was closed: it is not shown again for that version. */
const UPDATE_DISMISSED_KEY = 'mtg-reprint.update-dismissed';
const DEFAULTS: Settings = { lang: 'it', sets: '', skipBasicLands: false, format: 'a4', cutMarks: true };

/** `name` as the language calls itself (menus, labels); `english` inside the English UI sentences. */
export const LANGUAGES: readonly { code: string; name: string; english: string }[] = [
  { code: 'it', name: 'Italiano', english: 'Italian' },
  { code: 'en', name: 'English', english: 'English' },
  { code: 'de', name: 'Deutsch', english: 'German' },
  { code: 'es', name: 'Español', english: 'Spanish' },
  { code: 'fr', name: 'Français', english: 'French' },
  { code: 'pt', name: 'Português', english: 'Portuguese' },
  { code: 'ja', name: '日本語', english: 'Japanese' },
  { code: 'ko', name: '한국어', english: 'Korean' },
  { code: 'ru', name: 'Русский', english: 'Russian' },
  { code: 'zhs', name: '简体中文', english: 'Simplified Chinese' },
  { code: 'zht', name: '繁體中文', english: 'Traditional Chinese' },
];

/** What a "card" event of /api/resolve changes in its row. */
function cardPatch(event: Extract<ResolveEvent, { type: 'card' }>): Partial<Row> {
  return event.status === 'ok'
    ? { state: 'ok', card: event.card }
    : { state: event.status, message: event.message };
}

/** The card name in a decklist line ("2 Counterspell (MH2) 267" -> "Counterspell"); empty for a link. */
export function cardNameOf(line: string): string {
  const text = line.trim();
  if (/^(\d+x?\s+)?(https?:\/\/|gatherer\.wizards\.com)/i.test(text)) return '';
  return text
    .replace(/^\d+x?\s+/i, '')
    .replace(/\s+(\(|\[|#).*$/, '')
    .trim();
}

/** The site of an address ("www.example.com" -> "example.com"), or the address itself when it is not one. */
export function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** True for a card printed from an image given by its address: it has no versions, set or language. */
export function isWebImage(card: ResolvedCard | undefined): boolean {
  return card?.imageSource === 'web';
}

/** The versions of a row's lists, each changed by `change`. */
function mapVersions(lists: Row['lists'], change: (v: PrintOption) => PrintOption): Row['lists'] {
  if (!lists) return lists;
  const mapped: NonNullable<Row['lists']> = {};
  for (const [lang, bySource] of Object.entries(lists)) {
    mapped[lang] = {};
    for (const source of SOURCES) {
      const list = bySource[source];
      if (list) mapped[lang][source] = { ...list, prints: list.prints.map(change) };
    }
  }
  return mapped;
}

/** The lists of a row without those still loading (their answer is dropped after a new search). */
function settledLists(lists: Row['lists']): Row['lists'] {
  if (!lists) return lists;
  const settled: NonNullable<Row['lists']> = {};
  for (const [lang, bySource] of Object.entries(lists)) {
    settled[lang] = {};
    for (const source of SOURCES) {
      const list = bySource[source];
      if (list && list.state !== 'loading') settled[lang][source] = list;
    }
  }
  return settled;
}

/** A version of a row, in any of its lists. */
function findVersion(row: Row, id: string): PrintOption | undefined {
  for (const bySource of Object.values(row.lists ?? {})) {
    for (const source of SOURCES) {
      const found = bySource[source]?.prints.find((v) => v.id === id);
      if (found) return found;
    }
  }
  return undefined;
}

/** The language with this code, or undefined for one the app does not know. */
function languageOf(code: string): (typeof LANGUAGES)[number] | undefined {
  return LANGUAGES.find((l) => l.code === code);
}

/** The text of an error thrown by the server or the browser. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Like `errorMessage`, but a failed fetch (a TypeError) means the server is not there. */
function serverErrorMessage(error: unknown): string {
  return error instanceof TypeError ? 'Cannot reach the MTG RePrint server. Is it still running?' : errorMessage(error);
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const stored = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULTS, ...stored, format: toPageFormat(String(stored.format ?? DEFAULTS.format)) };
  } catch {
    return DEFAULTS; // storage blocked or corrupted: use the defaults
  }
}

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly api = inject(Api);
  private abort: AbortController | null = null;
  /** Look-ups of single rows ("Add a card", "Try again"): a new search stops them. */
  private readonly sideRequests = new Set<AbortController>();
  /** Language the current list was resolved in (the select may have changed since). */
  private resolvedLang = 'en';
  /** Increases with every search: late answers for an older list are dropped. */
  private generation = 0;
  private readonly saved = loadSettings();
  /** The open list as last opened or saved: its text, and its exact entries (with the hand-picked prints). */
  private listSource: { text: string; entries: DeckEntry[] } | null = null;
  /** True when the rows were resolved from the entries of the open list (not from edited text). */
  private rowsFromList = false;

  protected readonly languages = LANGUAGES;
  protected readonly sources = SOURCES;
  protected readonly sourceName = SOURCE_NAME;
  protected readonly pageFormats = PAGE_FORMATS;

  protected readonly decklist = signal('');
  protected readonly lang = signal(this.saved.lang);
  protected readonly setsText = signal(this.saved.sets);
  protected readonly skipBasicLands = signal(this.saved.skipBasicLands);
  protected readonly format = signal<PageFormat>(this.saved.format);
  protected readonly cutMarks = signal(this.saved.cutMarks);

  protected readonly rows = signal<Row[]>([]);
  /** Language of the versions shown in the card dialog (the list's language when it opens). */
  protected readonly dialogLang = signal('en');
  /** Row shown in the card dialog (enlarged, with its versions). */
  protected readonly dialogRow = signal<number | null>(null);
  /** The row of the card dialog, while it is open and that row exists. */
  protected readonly dialogCard = computed(() => {
    const index = this.dialogRow();
    const row = index === null ? undefined : this.rows()[index];
    return index !== null && row ? { index, row } : null;
  });
  private readonly cardDialog = viewChild.required<ElementRef<HTMLDialogElement>>('cardDialog');
  /** The version the pointer is on in the card dialog, shown in place of the card's image. */
  protected readonly preview = signal<Preview | null>(null);
  /** Images (every face) of the versions shown in this session, by print id: they are in the cache. */
  private readonly previewImages = new Map<string, string[]>();
  protected readonly resolving = signal(false);
  protected readonly resolved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pdfBusy = signal(false);
  protected readonly pdfProgress = signal<{ done: number; total: number } | null>(null);
  protected readonly notice = signal<string | null>(null);
  /** A newer release, while its notice is shown. */
  protected readonly update = signal<UpdateInfo | null>(null);

  /** Saved lists (wishlists), most recent first. */
  protected readonly savedLists = signal<WishlistSummary[]>([]);
  /** List chosen in the "Saved lists" select. */
  protected readonly selectedListId = signal('');
  /** The saved list being worked on (opened or saved), or null. */
  protected readonly currentList = signal<{ id: string; name: string } | null>(null);
  protected readonly listName = signal('');
  protected readonly listBusy = signal(false);
  /** The "Add a card" line, and whether its card is being looked up. */
  protected readonly addText = signal('');
  protected readonly adding = signal(false);
  /** "Search on Gatherer" next to "Add a card": a search for the card name typed there, else Gatherer itself. */
  protected readonly gathererSearchUrl = computed(() => {
    const name = cardNameOf(this.addText());
    return name ? `https://gatherer.wizards.com/search?searchTerm=${encodeURIComponent(name)}` : 'https://gatherer.wizards.com/';
  });
  /**
   * "Search on Scryfall" next to it, for tokens and the other cards Gatherer does not have: every
   * print of the name typed there (tokens included), else Scryfall itself.
   */
  protected readonly scryfallSearchUrl = computed(() => {
    const name = cardNameOf(this.addText());
    return name ? `https://scryfall.com/search?q=${encodeURIComponent(`!"${name}" include:extras`)}&unique=prints` : 'https://scryfall.com/';
  });
  protected readonly isWebImage = isWebImage;
  protected readonly siteOf = siteOf;

  protected readonly sets = computed(() =>
    this.setsText()
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

  protected readonly slots = computed<Slot[]>(() => {
    const slots: Slot[] = [];
    for (const row of this.rows()) {
      if (row.state !== 'ok' || !row.card) continue;
      for (let copy = 0; copy < row.entry.qty; copy++) {
        for (const image of row.card.images) slots.push({ image });
      }
    }
    return slots;
  });

  protected readonly perPage = computed(() => perPage(this.format()));
  protected readonly pageCount = computed(() => Math.ceil(this.slots().length / this.perPage()));
  protected readonly foundCount = computed(() => this.rows().filter((r) => r.state === 'ok').length);
  protected readonly failedRows = computed(() => this.rows().filter((r) => r.state === 'not_found' || r.state === 'error'));
  protected readonly doneCount = computed(() => this.rows().filter((r) => r.state !== 'pending').length);

  constructor() {
    effect(() => {
      const settings: Settings = {
        lang: this.lang(),
        sets: this.setsText(),
        skipBasicLands: this.skipBasicLands(),
        format: this.format(),
        cutMarks: this.cutMarks(),
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
      } catch {
        // storage not available: the settings just won't be remembered
      }
    });
    void this.refreshLists();
    void this.checkUpdate();
  }

  /** Show the "new version" notice, unless it was closed for that version. */
  private async checkUpdate(): Promise<void> {
    try {
      const info = await this.api.update();
      let dismissed: string | null = null;
      try {
        dismissed = localStorage.getItem(UPDATE_DISMISSED_KEY);
      } catch {
        // storage not available: the notice is shown every time
      }
      if (info.newer && info.url && info.latest !== dismissed) this.update.set(info);
    } catch {
      // no notice: the app works the same
    }
  }

  protected dismissUpdate(): void {
    const info = this.update();
    this.update.set(null);
    try {
      if (info?.latest) localStorage.setItem(UPDATE_DISMISSED_KEY, info.latest);
    } catch {
      // storage not available: the notice comes back next time
    }
  }

  /** "A4 (9 cards)", for the paper menu. */
  protected pageLabel(format: PageFormat): string {
    return `${PAGE_MM[format].name} (${perPage(format)} cards)`;
  }

  protected toPageFormat(value: string): PageFormat {
    return toPageFormat(value);
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected async resolve(): Promise<void> {
    this.abort?.abort();
    this.stopSideRequests();
    const controller = new AbortController();
    this.abort = controller;
    const request: ResolveRequest = {
      decklist: this.decklist(),
      lang: this.lang(),
      sets: this.sets(),
      skipBasicLands: this.skipBasicLands(),
    };
    if (this.listSource && this.listSource.text === this.decklist()) {
      // the text is still the open list's: resolve its exact entries (current quantities and versions)
      request.entries = this.rowsFromList && this.rows().length ? this.rows().map((r) => r.entry) : this.listSource.entries;
    } else if (this.currentList()) {
      // the text of the open list was edited: keep the versions chosen by hand, by card name
      request.pins = pinsOf([...(this.listSource?.entries ?? []), ...this.rows().map((r) => r.entry)].reverse());
    }
    this.rowsFromList = request.entries !== undefined;
    this.resolvedLang = this.lang();
    this.generation++;
    this.closeCard();
    this.rows.set([]);
    this.error.set(null);
    this.notice.set(null);
    this.resolved.set(false);
    this.resolving.set(true);
    try {
      await this.api.resolve(request, (event) => this.onEvent(event), controller.signal);
      this.resolved.set(true);
    } catch (error) {
      if (controller.signal.aborted) return;
      this.error.set(serverErrorMessage(error));
    } finally {
      if (this.abort === controller) {
        this.resolving.set(false);
        this.abort = null;
      }
    }
  }

  protected cancel(): void {
    this.abort?.abort();
    this.abort = null;
    this.resolving.set(false);
  }

  private onEvent(event: ResolveEvent): void {
    if (event.type === 'start') {
      this.rows.set(event.entries.map((entry) => ({ entry, state: 'pending' as const })));
      if (event.entries.length === 0) this.error.set('No cards found in the list.');
    } else if (event.type === 'card') {
      this.rows.update((rows) => rows.map((row, i): Row => (i === event.index ? { ...row, ...cardPatch(event) } : row)));
    }
  }

  /**
   * "Add card": look up the card(s) of the line and put them at the top of the list, without
   * searching the whole list again. A card already in the list (same name, set and number) gets
   * the quantity instead. The line also goes at the top of the decklist text.
   */
  protected async addCard(): Promise<void> {
    const line = this.addText().trim();
    if (!line || this.adding() || this.resolving()) return;
    const controller = new AbortController();
    this.sideRequests.add(controller);
    let gen = this.generation;
    this.error.set(null);
    this.notice.set(null);
    this.adding.set(true);
    /** Row of each entry of the answer, or -1 when it went into an existing row. */
    let target: number[] = [];
    const request: ResolveRequest = { decklist: line, lang: this.resolvedLang, sets: this.sets(), skipBasicLands: false };
    try {
      await this.api.resolve(
        request,
        (event) => {
          if (gen !== this.generation) return controller.abort();
          if (event.type === 'start') {
            if (event.entries.length === 0) return this.error.set(`No card in "${line}".`);
            target = this.insertEntries(event.entries);
            gen = this.generation; // a new one when rows were added
            this.addText.set('');
            if (target.every((t) => t < 0)) controller.abort(); // only quantities changed: nothing to look up
          } else if (event.type === 'card') {
            const index = target[event.index] ?? -1;
            if (index >= 0) this.patchRow(index, gen, cardPatch(event));
          }
        },
        controller.signal,
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        this.error.set(serverErrorMessage(error));
      }
    } finally {
      if (this.sideRequests.delete(controller)) this.adding.set(false);
    }
  }

  /** Look up again the rows at these indexes (cards not found or in error), each in its place. */
  protected async retryRows(indexes: number[]): Promise<void> {
    const rows = this.rows();
    const entries = indexes.map((i) => rows[i]?.entry).filter((e): e is DeckEntry => e !== undefined);
    if (entries.length === 0 || this.resolving()) return;
    const gen = this.generation;
    const controller = new AbortController();
    this.sideRequests.add(controller);
    for (const i of indexes) this.patchRow(i, gen, { state: 'pending', message: undefined });
    const request: ResolveRequest = { decklist: '', lang: this.resolvedLang, sets: this.sets(), skipBasicLands: false, entries };
    try {
      await this.api.resolve(
        request,
        (event) => {
          if (gen !== this.generation) return controller.abort();
          if (event.type !== 'card') return;
          const index = indexes[event.index];
          if (index !== undefined) this.patchRow(index, gen, cardPatch(event));
        },
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = serverErrorMessage(error);
      for (const i of indexes) this.patchRow(i, gen, (r) => (r.state === 'pending' ? { state: 'error', message } : {}));
    } finally {
      this.sideRequests.delete(controller);
    }
  }

  /** "Retry the N not found": every row not found or in error, in one request. */
  protected retryFailed(): void {
    void this.retryRows(this.rows().flatMap((r, i) => (r.state === 'not_found' || r.state === 'error' ? [i] : [])));
  }

  /**
   * Put entries at the top of the list (a card already there gets the quantity instead) and at the
   * top of the decklist text. Returns the row of each entry, or -1 for one merged into an existing
   * row. When rows are added, the others move down: work still running on them would patch the
   * wrong row, so it is dropped (a new `generation`, as for a new search) and its "in progress"
   * marks are cleared.
   */
  private insertEntries(entries: DeckEntry[]): number[] {
    const added = addEntries(
      this.rows().map((r) => r.entry),
      entries,
    );
    const old = this.rows().map((row, i) => ({ ...row, entry: added.entries[i] ?? row.entry }));
    if (added.added.length === 0) {
      this.rows.set(old);
    } else {
      this.generation++;
      this.closeCard();
      this.rows.set([
        ...added.added.map((entry): Row => ({ entry, state: 'pending' })),
        ...old.map(
          (row): Row => ({ ...row, switching: false, lists: settledLists(row.lists) }),
        ),
      ]);
    }
    this.prependToDecklist(toDecklist(entries));
    return added.target;
  }

  private stopSideRequests(): void {
    for (const controller of this.sideRequests) controller.abort();
    this.sideRequests.clear();
    this.adding.set(false);
  }

  /**
   * Remove a row, and its line from the decklist text when it is there. The rows below move up,
   * so a look-up still running on single rows is stopped (its rows would be patched at the wrong
   * place) and what it had not answered yet is marked.
   */
  protected removeRow(index: number): void {
    const row = this.rows()[index];
    if (!row || this.resolving()) return;
    const interrupted = this.sideRequests.size > 0;
    this.stopSideRequests();
    this.generation++;
    this.closeCard();
    this.rows.update((rows) =>
      rows
        .filter((_, i) => i !== index)
        .map((r): Row => (interrupted && r.state === 'pending' ? { ...r, state: 'error', message: 'Look-up interrupted: try again.' } : r)),
    );
    const before = this.decklist();
    const text = removeLine(before, row.entry);
    if (text === before) return;
    this.decklist.set(text);
    if (this.listSource && this.listSource.text === before) this.listSource = { ...this.listSource, text };
  }

  /** Lines added to the list also go at the top of its text; an open list whose text was unchanged stays in step. */
  private prependToDecklist(lines: string): void {
    const before = this.decklist();
    const text = [lines, before.trim()].filter(Boolean).join('\n');
    this.decklist.set(text);
    if (this.listSource && this.listSource.text === before) this.listSource = { ...this.listSource, text };
  }

  /** Update one row, unless a new search (`generation`) has replaced the list since the work started. */
  private patchRow(index: number, generation: number, patch: Partial<Row> | ((row: Row) => Partial<Row>)): void {
    if (generation !== this.generation) return;
    this.rows.update((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...(typeof patch === 'function' ? patch(row) : patch) } : row)),
    );
  }

  /**
   * Open the card dialog of a row: the card enlarged and its versions beside it (loaded the first
   * time). Esc, the × or a click outside close it.
   */
  protected openCard(index: number): void {
    const row = this.rows()[index];
    if (!row || row.state === 'pending') return;
    this.stopPreview();
    this.dialogLang.set(this.resolvedLang);
    this.dialogRow.set(index);
    const dialog = this.cardDialog().nativeElement;
    if (!dialog.open) dialog.showModal();
    if (!isWebImage(row.card)) this.loadVersions(index, this.resolvedLang);
  }

  /** Another language chosen in the card dialog: its versions are shown (and loaded the first time). */
  protected changeDialogLang(lang: string): void {
    const index = this.dialogRow();
    this.stopPreview();
    this.dialogLang.set(lang);
    if (index !== null && !isWebImage(this.rows()[index]?.card)) this.loadVersions(index, lang);
  }

  protected closeCard(): void {
    const dialog = this.cardDialog().nativeElement;
    if (dialog.open) dialog.close(); // the (close) event does the rest
    else this.onCardDialogClose();
  }

  protected onCardDialogClose(): void {
    this.stopPreview();
    this.dialogRow.set(null);
  }

  /** A click on the dialog itself or the empty space around its content is a click on the dark backdrop. */
  protected onCardDialogClick(event: MouseEvent): void {
    const target = event.target as Element | null;
    if (target === event.currentTarget || target?.matches('.card-dialog-body, .stage')) this.closeCard();
  }

  private stopPreview(): void {
    this.preview.set(null);
  }

  /** The version previewed in the card dialog of a row. */
  protected previewOf(index: number): Preview | null {
    const preview = this.preview();
    return preview?.index === index && this.dialogRow() === index ? preview : null;
  }

  /** What the dialog's image shows: "Kamigawa: Neon Dynasty · NEO #141 · 2022 · Italiano". */
  protected shownCaption(row: Row, preview: Preview | null): string {
    const version = preview ? findVersion(row, preview.id) : undefined;
    if (version) {
      const lang = languageOf(version.lang)?.name ?? version.lang.toUpperCase();
      const site = `image from ${SOURCE_NAME[version.id.startsWith('scryfall:') ? 'scryfall' : 'gatherer']}`;
      return [version.setName, `${version.setCode.toUpperCase()} #${version.collectorNumber}`, version.releasedAt.slice(0, 4), lang, site]
        .filter(Boolean)
        .join(' · ');
    }
    const card = row.card;
    if (!card) return '';
    if (isWebImage(card)) return `Image from ${siteOf(card.scryfallUrl)}`;
    const lang = languageOf(card.lang)?.name ?? card.lang.toUpperCase();
    return `${card.setCode.toUpperCase()} #${card.collectorNumber} · ${lang} · image from ${card.imageSource === 'scryfall' ? 'Scryfall' : 'Gatherer'}`;
  }

  /**
   * The pointer (or the keyboard focus) is on a version of the card dialog: when its image is
   * already in the cache it takes the place of the card's. Nothing is fetched: clicking the
   * version is what downloads its image (from Gatherer or Scryfall, the site of its list).
   */
  protected previewVersion(index: number, id: string): void {
    const row = this.rows()[index];
    const option = row ? findVersion(row, id) : undefined;
    const files = this.previewImages.get(id) ?? (option?.thumbnail ? [option.thumbnail] : null);
    this.preview.set(row && files && id !== row.card?.scryfallId ? { index, id, files } : null);
  }

  protected endPreview(index: number, id: string): void {
    this.preview.update((p) => (p?.index === index && p.id === id ? null : p));
  }

  /**
   * Load the versions of a row in a language, from Gatherer and from Scryfall at the same time
   * (each list shows as soon as it arrives); once per language, again after an error.
   */
  protected loadVersions(index: number, lang: string): void {
    const row = this.rows()[index];
    if (!row || row.state === 'pending') return;
    const gen = this.generation;
    const name = row.card?.name ?? row.entry.name;
    for (const source of SOURCES) {
      const state = row.lists?.[lang]?.[source]?.state;
      if (state === 'loading' || state === 'loaded') continue;
      this.patchList(index, gen, lang, source, { state: 'loading', prints: [] });
      const request = source === 'gatherer' ? this.api.gathererPrints(name, lang) : this.api.prints(name, lang);
      request.then(
        ({ prints }) => this.patchList(index, gen, lang, source, { state: 'loaded', prints }),
        () => this.patchList(index, gen, lang, source, { state: 'error', prints: [] }),
      );
    }
  }

  private patchList(index: number, gen: number, lang: string, source: Source, list: VersionList): void {
    this.patchRow(index, gen, (r) => ({ lists: { ...r.lists, [lang]: { ...r.lists?.[lang], [source]: list } } }));
  }

  /** A language as it calls itself ("Italiano"), for the card dialog. */
  protected languageName(code: string): string {
    return languageOf(code)?.name ?? code.toUpperCase();
  }

  /** A list of the card dialog, in its language. */
  protected versionList(row: Row, source: Source): VersionList | undefined {
    return row.lists?.[this.dialogLang()]?.[source];
  }

  /** The user picked another version in the card dialog (which stays open, to see it). */
  protected async chooseVersion(index: number, id: string): Promise<void> {
    const row = this.rows()[index];
    if (!row || id === row.card?.scryfallId) return;
    const gen = this.generation;
    // the version being left keeps its preview (its images are in the cache)
    if (row.card) this.previewImages.set(row.card.scryfallId, row.card.images);
    this.patchRow(index, gen, { switching: true, versionError: undefined });
    const mark = (r: Row, available: Availability, thumbnail: string | null = null): Row['lists'] =>
      mapVersions(r.lists, (v) => (v.id === id ? { ...v, available, thumbnail: thumbnail ?? v.thumbnail } : v));
    try {
      const card = await this.api.print(id, this.resolvedLang);
      this.previewImages.set(card.scryfallId, card.images);
      this.patchRow(index, gen, (r) => ({
        // the print chosen by hand is remembered when the list is saved
        entry: { ...r.entry, printId: card.scryfallId },
        card,
        state: 'ok',
        message: undefined,
        switching: false,
        lists: mark(r, card.incomplete ? 'front' : 'full', card.images[0] ?? null),
      }));
    } catch (error) {
      this.patchRow(index, gen, (r) => ({
        switching: false,
        lists: mark(r, 'none'),
        versionError: errorMessage(error),
      }));
    }
  }

  /** The choices of one list of the card dialog. */
  protected versionChoices(row: Row, source: Source): VersionChoice[] {
    const card = row.card;
    return (this.versionList(row, source)?.prints ?? []).map((v) => {
      // only the entry that was chosen: the same print in the other source's part is another choice
      const current = !!card && v.id === card.scryfallId;
      const status = v.available ? AVAILABILITY_TEXT[v.available] : '';
      return {
        id: v.id,
        title: v.setName,
        detail: [`${v.setCode.toUpperCase()} #${v.collectorNumber}`, v.releasedAt.slice(0, 4)].filter(Boolean).join(' · '),
        status,
        disabled: v.available === 'none' && !current,
        current,
        cached: v.thumbnail !== null || this.previewImages.has(v.id) || (current && !!card?.images.length),
      };
    });
  }

  protected changeQty(index: number, delta: number): void {
    this.rows.update((rows) =>
      rows.map((row, i) =>
        i === index ? { ...row, entry: { ...row.entry, qty: Math.max(0, Math.min(MAX_QTY, row.entry.qty + delta)) } } : row,
      ),
    );
  }

  protected async refreshLists(): Promise<void> {
    try {
      this.savedLists.set(await this.api.lists());
    } catch {
      // the server is not reachable: "Find cards" will say so
    }
  }

  /** Open the list chosen in the select: its text goes in the box and its cards are looked up. */
  protected async openList(): Promise<void> {
    const id = this.selectedListId();
    if (!id) return;
    this.error.set(null);
    try {
      const list = await this.api.list(id);
      const text = toDecklist(list.entries);
      this.listSource = { text, entries: list.entries };
      this.rowsFromList = false;
      this.currentList.set({ id: list.id, name: list.name });
      this.listName.set(list.name);
      this.decklist.set(text);
      this.lang.set(list.lang);
      this.setsText.set(list.sets.join(', '));
      await this.resolve();
    } catch (error) {
      this.error.set(errorMessage(error));
      void this.refreshLists(); // it may have been deleted outside the app
    }
  }

  /** Save the cards shown below (quantities and versions chosen by hand) in the open list, or in a new one. */
  protected async saveList(asNew: boolean): Promise<void> {
    const name = this.listName().trim();
    if (!name || this.listBusy() || this.resolving()) return;
    const current = asNew ? null : this.currentList();
    this.error.set(null);
    this.notice.set(null);
    this.listBusy.set(true);
    try {
      const list = await this.api.saveList({
        ...(current ? { id: current.id } : {}),
        name,
        lang: this.resolvedLang,
        sets: this.sets(),
        entries: this.rows().map((r) => r.entry),
      });
      const text = toDecklist(list.entries);
      this.listSource = { text, entries: list.entries };
      this.rowsFromList = true;
      this.decklist.set(text);
      this.currentList.set({ id: list.id, name: list.name });
      this.listName.set(list.name);
      this.selectedListId.set(list.id);
      this.notice.set(`List "${list.name}" saved.`);
      await this.refreshLists();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.listBusy.set(false);
    }
  }

  /** Stop working on the open list (the cards stay on screen; nothing is deleted). */
  protected closeList(): void {
    this.currentList.set(null);
    this.listSource = null;
    this.rowsFromList = false;
    this.listName.set('');
  }

  protected async deleteList(): Promise<void> {
    const list = this.savedLists().find((l) => l.id === this.selectedListId());
    if (!list || !confirm(`Delete the list "${list.name}"? This cannot be undone.`)) return;
    try {
      await this.api.deleteList(list.id);
      if (this.currentList()?.id === list.id) this.closeList();
      this.selectedListId.set('');
      this.notice.set(`List "${list.name}" deleted.`);
    } catch (error) {
      this.error.set(errorMessage(error));
    }
    await this.refreshLists();
  }

  /** The row shows the print chosen by hand (not a fallback because its images were lost). */
  protected isPinned(row: Row): boolean {
    return !!row.entry.printId && row.entry.printId === row.card?.scryfallId;
  }

  protected async downloadPdf(): Promise<void> {
    this.notice.set(null);
    this.pdfBusy.set(true);
    this.pdfProgress.set({ done: 0, total: this.slots().length });
    // named after the list: the one open, or the name typed for saving it
    const listName = this.listName().trim() || this.currentList()?.name || '';
    try {
      const bytes = await buildPdf(this.slots(), {
        format: this.format(),
        cutMarks: this.cutMarks(),
        title: listName,
        loadImage: (file) => this.api.imageBytes(file),
        toPng: webpToPng,
        onProgress: (done, total) => this.pdfProgress.set({ done, total }),
      });
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = pdfFileName(listName);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      this.notice.set('PDF created. Print it at 100% ("actual size"), not "fit to page".');
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.pdfBusy.set(false);
      this.pdfProgress.set(null);
    }
  }

  protected async clearCache(): Promise<void> {
    const question =
      'Clear the cache? The downloaded images and the saved Scryfall and Gatherer answers are deleted, ' +
      'so the next searches download everything again. Your saved lists are kept.';
    if (!confirm(question)) return;
    try {
      const { count } = await this.api.clearCache();
      this.previewImages.clear(); // their files are gone
      this.notice.set(`Cache cleared (${count} files).`);
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  protected imageUrl(file: string): string {
    return this.api.imageUrl(file);
  }
}

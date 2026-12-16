# MTG RePrint

A small web app that turns a Magic: The Gathering decklist into a print-ready PDF of proxies. It runs **on your own computer**: you start a local server, your browser opens, you paste a list.

- **Data** (which prints exist, in which language, from which set) comes from [Scryfall](https://scryfall.com).
- **Images** come from [Gatherer](https://gatherer.wizards.com): when a card is looked up, a print counts only if Gatherer has its image, otherwise the next print is tried. In the card window you can also pick a version from **Scryfall**'s list, which is then printed with Scryfall's own scan, so for each card you can choose the better of the two.
- **Language first**: your preferred language (default Italian) is tried before anything else, with your preferred set first and the most recent print after that. English is used only when there is no image in your language, and the card tells you why.
- **Output**: PDF in A4 or US Letter (3×3 cards per page), A3 (4×4) or US Legal (3×4), at the real size of 63 × 88 mm, with optional cut marks. Print it at 100% ("actual size").
- Double-faced cards use two slots (front and back). Quantities can be changed in the preview.
- In the preview each card name links to its Gatherer page. Click a card (or **Versions**) to see it enlarged with the list of its prints in your language beside it: first those **Gatherer** has, with Gatherer's images, then those **Scryfall** lists, with Scryfall's images. The same print can look different on the two sites (a different scan, sometimes a different language), so pick whichever looks better. Another language can be chosen there when neither list has what you want. Point at a version already downloaded to see its image in place of the card's, click a version to use it.

> This is an unofficial fan tool. Please read the [legal notice](#legal-notice) before using it.

> **Built with AI assistance**: most of the code was written with an AI assistant. See [below](#built-with-ai-assistance) for what that means.

## Run it

### Option A: the executable

Download the file for your system from the [Releases](../../releases) page and run it. Your browser opens at `http://localhost:3210`. Nothing else to install.

> The executables are not code-signed. Windows SmartScreen and macOS Gatekeeper may warn you the first time: that is expected for unsigned apps. If you prefer, build it yourself (below) or run it from the sources.

**Updating.** When a new version is out, the app shows a notice with a link to it. Download it and put the new program in place of the old one, **in the same folder**: your saved lists and the cache are in the `data` folder next to the program, and a program started from another folder does not see them. (If you already unpacked it somewhere else, move the `data` folder next to it.) To know about new versions the app asks GitHub once each time it starts; `--no-update-check` (or `MTG_REPRINT_NO_UPDATE_CHECK=1`) turns this off.

### Option B: from the sources

You need [Node.js](https://nodejs.org) 22.22.3 or newer (24 LTS is fine).

```
git clone <url of this repository> mtg-reprint
cd mtg-reprint
npm run install:all
npm run build        # builds the web app
npm start            # starts the server and opens the browser
```

Options of the server (`npm start -- --help` lists them all):

| Option | Meaning |
| --- | --- |
| `--port <n>` | Port to listen on (default 3210; if taken, the next free one is used) |
| `--no-open` | Do not open the browser |
| `--data-dir <dir>` | Where the app keeps its files (default: a `data` folder next to the program) |
| `--cache-dir <dir>` | Where searches and images are stored (default: `data/cache`) |
| `--lists-dir <dir>` | Where saved lists are stored (default: `data/lists`) |
| `--cache-days <n>` | Days before a cached Scryfall search is refreshed, `0` = never (default 30) |
| `--refresh` | Ignore cached searches for this run |
| `--clear-cache` | Delete cached searches and images, then exit |
| `--no-update-check` | Do not ask GitHub at start whether a new version is out |

Environment variables: `MTG_REPRINT_PORT`, `MTG_REPRINT_DATA_DIR`, `MTG_REPRINT_CACHE_DIR`, `MTG_REPRINT_LISTS_DIR`, `MTG_REPRINT_USER_AGENT`, `MTG_REPRINT_NO_UPDATE_CHECK`.

## Decklist format

One card per line. Exports from Moxfield and Archidekt work as they are.

```
4 Lightning Bolt
2x Counterspell
1 Fable of the Mirror-Breaker (NEO) 141    # preferred set and collector number
1 Counterspell (MH2)                       # preferred set only
1 Eluge, the Shoreless Sea #49             # collector number only
// comments, and section names like Sideboard or Commander, are handled
```

Card names are English (the Scryfall name), whatever language you want the printed card to be in.

Clicking a card opens it enlarged with the list of its prints, to pick another one: first every print Gatherer has in your language, read from Gatherer's own list of the card's prints (one request, so it also shows the translations Scryfall does not know, and the digital-only versions such as *Through the Omenpaths*), then those Scryfall lists, each with Scryfall's own image. The caption under the enlarged card says which site the image comes from. The language of the list can be changed there.

To add one card once the cards are shown, type it in **Add a card** above them (same format as a decklist line, e.g. `2 Counterspell (MH2) 267`) and press **Add card** or Enter: only that card is looked up, and it goes at the top, and at the top of the decklist text too. A card that is already there (same name, set and number) gets the quantity added instead.

A card that was not found has a **Try again** link, and the summary a **Retry the N not found** button: only those cards are looked up again, in their place. Handy when Gatherer was refusing pages for a few minutes. **Remove**, next to the quantity, takes a card out of the list and its line out of the text.

When the app does not find a card that you can see on Gatherer, paste the address of its Gatherer page instead, with a quantity before it if you like: `2 https://gatherer.wizards.com/M3C/it-it/6/cayth-famed-mechanist`. The image comes from that very page, the card data from Scryfall when it has that print. The card is marked "Version chosen by hand", is saved that way in a list, and stays a link in the decklist text. A link works in the decklist box too.

For **tokens** and other cards Gatherer does not have, paste their page on Scryfall in the same way: `3 https://scryfall.com/card/tmid/9/insect`. They are printed with Scryfall's image, and their card window lists the other prints with that name, tokens included. **Scryfall ↗**, next to **Search on Gatherer**, searches Scryfall for the card typed in **Add a card**. For anything else, such as a custom token found online, paste the address of the **image** itself (right-click it, "Copy image address"): a PNG, JPEG or WebP image of at most 20 MB, printed as it is, stretched to the card size. It is named after its file and downloaded once. Addresses of your own computer or local network are refused.

## Saved lists

Below the cards, give the list a name and press **Save as list**. A saved list remembers the cards, their quantities and the versions you picked by hand in the versions panel (marked "Version chosen by hand"); the other cards are looked up again when you open it, with the language and sets of the moment, so they pick up new prints.

- **Open** a list from "Saved lists" above the decklist. Add cards with **Add a card**, or edit its text: the versions you picked are kept for the cards that are still there. **Save** updates the list, **Save as new** makes a copy.
- Some translations exist on Gatherer but not on Scryfall (often Commander products): the app finds them anyway, marks the card "Not on Scryfall", and the Gatherer part of the card window lists them, so a list can keep them too.
- If the image of a version you picked can no longer be had (from Gatherer, or from Scryfall for a version of Scryfall's list), another print is used and the card says so.
- **Where**: one JSON file per list in `data/lists`, next to the program (see [Where files are kept](#where-files-are-kept)). This is not the cache folder: "Clear cache" never deletes your lists.

## Cache

Everything downloaded is kept on disk, so a second run on the same or a similar deck sends almost no requests.

- **Where**: `data/cache`, next to the program (see below).
- **Images** never expire. **Scryfall searches** are refreshed after 30 days, so new prints show up.
- **Offline**: if the network fails, an expired cached search is used instead of giving up.
- "Clear cache" in the app (or `--clear-cache`) removes only the files this app creates.

## Where files are kept

The app writes only inside one `data` folder next to the executable (next to the repository's root when run from the sources): `data/cache` and `data/lists`. Nothing goes to AppData, `~/.cache` or similar, so deleting the program's folder removes everything. Keep the program in a folder you can write to; to use another place, pass `--data-dir` (or `MTG_REPRINT_DATA_DIR`).

## Build the executable

```
npm run install:all
npm run exe          # creates dist/mtg-reprint (or dist/mtg-reprint.exe)
```

This uses Node's [single executable applications](https://nodejs.org/api/single-executable-applications.html): the server is bundled with esbuild, the web app is embedded as assets, and both are injected into a copy of the `node` binary you run the command with. The result works on the OS and CPU you build on. On Windows the build prints `warning: The signature seems corrupted!`: that is expected, because the copied `node.exe` is signed and the injection invalidates its signature (the executable works, but it is unsigned). Use an official Node.js build (from nodejs.org); some Linux distribution packages do not support this. The GitHub workflow `release.yml` builds Linux, macOS and Windows executables when you push a tag such as `v0.1.0`.

## Development

```
npm run dev:server   # terminal 1: API on http://localhost:3210
npm run dev:web      # terminal 2: Angular dev server on http://localhost:4200 (proxies /api)
npm test             # server tests (mocked network) and PDF tests
npm run typecheck
```

- `server/`: Node (no build step: Node runs the TypeScript files directly). Resolves cards, caches, serves images and the web app.
- `web/`: Angular app. The PDF is generated in the browser with [pdf-lib](https://pdf-lib.js.org).
- `web/src/app/api-types.ts` is a copy of `server/src/types.ts`: keep them in sync (a test checks it).

### Security notes

The server listens on `127.0.0.1` only, accepts only requests addressed to `localhost`, `127.0.0.1` or `[::1]` (protection against DNS rebinding) and requires `Content-Type: application/json` on every POST (so other websites cannot call it from your browser).

## Troubleshooting

- **A card is not found**: check the English spelling. For very recent sets Gatherer may not have the image yet.
- **A card is printed in English** although you asked for another language: the card shows the reason (for example, no image in that language on Gatherer).
- **Requests are slow**: that is on purpose. The app keeps a pause between requests to Scryfall and Gatherer. If Scryfall answers HTTP 429 the app waits and retries by itself.
- **Gatherer refuses requests** (HTTP 401 or 403): the app falls back to the older image system. If that also fails, try again later.

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up the project and what a pull request needs. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems privately as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Built with AI assistance

This project was written with substantial help from an AI assistant: [Claude](https://www.anthropic.com/claude), by Anthropic, used through [Claude Code](https://www.anthropic.com/claude-code). The maintainer decided what to build, directed the work and tried the results; the assistant wrote most of the code, the tests and the documentation, reviewed the project and fixed the bugs it found.

What this means for you:

- The code is covered by the same MIT license and the same automated tests as any other code, but like any code it may contain mistakes. Read it before relying on it, and report what you find.
- Commits made with the assistant say so with a `Co-Authored-By` line.
- AI-assisted contributions are welcome too, under the conditions in [CONTRIBUTING.md](CONTRIBUTING.md#ai-assisted-contributions).

## Legal notice

This is an unofficial fan tool. It is not affiliated with, endorsed by, or sponsored by Wizards of the Coast or Scryfall.

*Magic: The Gathering* and the card names, images and artwork are trademarks and copyrighted material of Wizards of the Coast LLC. This repository contains no card images or card data. The app downloads them from Gatherer and Scryfall on your computer, for your own use.

- Proxies are meant for personal, casual use such as playtesting. Do not sell them, and do not use them in sanctioned tournaments.
- You are responsible for following the terms of use of [Gatherer](https://gatherer.wizards.com), the [Wizards of the Coast Fan Content Policy](https://company.wizards.com/en/legal/fancontentpolicy) and the [Scryfall API guidelines](https://scryfall.com/docs/api). The app identifies itself, caches what it downloads and keeps a pause between requests, but this does not replace reading those terms.
- This is not legal advice.

## License

[MIT](LICENSE)

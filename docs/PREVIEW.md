# Preview, deny list and share target

Three ways to decide what leaves, added on top of redaction. None of them changes what the gate does once something is approved: the same redaction, the same budget, the same receipt.

## The preview

Before a question leaves, NOAI can show you exactly what would: each retrieved passage as redacted, the question as redacted, and a count of what was hidden by kind. You can send it, cancel, or take passages out first.

Taking a passage out happens before the payload is built. What is left is redacted again as a whole, so the placeholders and the counts on the receipt describe what left, not what you were shown. The receipt gets one extra field, `dropped`, with the number of passages you removed. It never carries their text. Cancel sends nothing and writes no receipt, because there was nothing to receipt.

In the browser app the preview is always on. Every passage has a Send toggle and a Never toggle, and a line above them says how many details were hidden. Cancel leaves the question in the box.

On the command line:

```bash
npm run noai -- ask --preview "When is Sami's birthday?"
```

prints the passages numbered, with their ids, then asks:

```
Send? y / n / drop 2,5 / never 3:
```

`y` sends. `n` cancels. `drop 2,5` leaves those passages out this time and shows what is left before asking again. `never 3` does the same and also writes passage 3 to the deny list, so it is not retrieved for any later question either. If stdin is not a terminal (a pipe, a cron job, a script) `--preview` refuses and says so. A preview nobody can see is not a preview.

For code that calls `disclose()` or `ask()` directly, the hook is `preview` in the options. It receives `{ passages: [{ id, source, redactedText, kinds }], question, prompt, totals }` and returns `true`, `false`, or `{ send, drop: [ids] }`. Without it the gate behaves exactly as before.

## The deny list

A list of things that must never leave the device, whatever the question. It is applied before ranking: a denied passage is not in the retriever's corpus, so it cannot be chosen, cannot reach the preview, and does not change the scores of the rest. Denying is not forgetting. The note stays in the vault and you can still read it.

Three kinds of entry:

- a passage, by the id the preview prints (`<note id>:<number>`)
- a note, by its id: every passage of it
- a source, by title: every note with that title, now or later

```bash
npm run noai -- deny Health                  # every note titled Health
npm run noai -- deny Ab3_dEf9GhIj            # one note
npm run noai -- deny Ab3_dEf9GhIj:2          # one passage
npm run noai -- deny --list
npm run noai -- allow Health
```

`note:`, `passage:` and `source:` in front of the value force the reading when the shape is ambiguous.

The list lives in `deny.json` next to `vault.json`. The vault file is not touched and keeps its format. A title is private (titles are sealed in the vault), so `deny.json` does not hold it. It holds a key derived from the title and the vault's master key. The file alone says nothing about your titles; `deny --list` opens the vault to show them. A source entry whose title no note carries any more shows as such, and is removed with `allow sourcekey:<key>` as printed.

In the browser app the list is kept in the app's store, next to the vault. The preview's Never, "never send" on a note in the vault list, and the "Never sent" panel all write to it, and the panel shows every entry with an allow button.

The local server (`npm run serve`) exposes the list to its page as part of `/api/state`, and takes `POST /api/deny` and `POST /api/allow` with `{ key }`.

## The share target

The browser app is installable. Installed on Android, it appears in the system share sheet: share text, a link, or a `.txt`, `.md` or `.pdf` file to NOAI from any app. The share lands on `share.html`, which shows what arrived and asks what to do:

- **Ask about it**: the text becomes the question and goes through the gate like a typed one, preview included.
- **Keep as a note**: text becomes a note and files go through the same importer as the Import button. Nothing is sent.
- **Discard**.

If the vault is locked, the item waits in this browser until you unlock it, and the lock screen says so.

How it works: `manifest.webmanifest` declares the share target as a `multipart/form-data` POST to `share.html`. The service worker (`sw.js`) receives that POST, puts the payload in a cache on this origin, and sends the browser to `share.html`. That page moves it into the app's store and goes to the app. The worker also caches the app shell, from a list the build writes (`lib/shell.js`, with one version for the whole set), so the installed app opens offline.

The worker never handles a request to another origin. The relay (`./api/*`), the model files and the ONNX runtime are not its business; it steps aside and the browser does what it always did. `test/gate.test.ts` scans it like every other file in the app and allows it one thing beyond the rest: the word `fetch`, as the browser's event name and as a single pass-through of the browser's own same-origin request for a shell file not yet cached. The test checks that the origin check comes first and that no other call exists.

## Limits

- Android needs the app installed (browser menu, "Install app" or "Add to Home screen") before NOAI appears in the share sheet.
- iOS does not support the Web Share Target API. Safari can install the app but not receive shares into it. Copy and paste, or import the file.
- The icons are the SVG marks in `web/app/brand`. Some launchers want PNG; the logo kit has them, they are not in the repository.
- A shared PDF needs a text layer, like any imported PDF.
- The deny list is honoured by `noai ask`, the MCP server, the local server and the browser app, all of which rank through `ask()`. Something that reads notes without ranking, such as `noai people`, is not retrieval and is not affected.
- The deny list keeps a passage from being retrieved. It does not change the question you type. If you type a private detail, redaction is what hides it, and the preview is where you see whether it did.
- `--preview` refuses without a terminal. There is no flag to approve blind, on purpose.

# Attached files

The NOAI+ extension hides private details in files a person attaches on a covered site, the same way it hides what they type. This page says what is intercepted, what kinds of file are read, the limits, how to test it, how to add a site, and what has not been checked.

## What is intercepted

On a covered site the extension listens, before the page does, for the three ways a file reaches a chat box or a compose window:

- a file chosen in a file input (the paper clip or plus button);
- a file dropped on the page;
- a file pasted from the clipboard.

The event is stopped before the website's own scripts see it. The file's text is read in the tab, hidden with the same engine (`src/redact.ts`) and the same table of placeholders as typed text, and the website is then handed a plain text copy named `<name>.redacted.txt` (so `report.pdf` becomes `report.pdf.redacted.txt`). The original file never reaches the page's scripts: a file input is emptied the moment it changes, and the copy is put in it once the person has chosen.

With `confirmBeforeSend` on (the default) the panel lists what was hidden in the files, with **Attach protected**, **Undo, attach as written** (unless the policy turns that off) and close. The button has the keyboard, so Enter attaches protected. With `confirmBeforeSend` off the copies go at once and the panel shows what was hidden. A file with nothing to hide still goes as a text copy, with a short notice saying so.

Each copy handed over gets a signed receipt, in the same format as a typed message: a hash of the copy's text and the counts of what was hidden. A file sent as written gets a receipt that hashes the file's bytes and says the values were found and not hidden. The receipt format is unchanged.

Until the extension has finished starting on a page (the first second or two) a file attached is held back and a notice asks the person to attach it again.

## Supported kinds

| Kind | Read how | What the website gets |
| --- | --- | --- |
| `.pdf` | pdf.js, vendored from the `pdfjs-dist` npm package into `extension/vendor/pdfjs/` by `scripts/build-extension.ts`, with its licence. Lines are rebuilt from glyph positions by `layoutPdfItems` in `src/ingest.ts`, so Arabic drawn glyph by glyph comes out in reading order. | The text layer, pages separated by a blank line, with placeholders |
| `.docx` | A small zip reader (`extension/src/zip.ts`) using the browser's `DecompressionStream('deflate-raw')`, then the paragraphs of `word/document.xml` in order (`extension/src/docx.ts`). Table cells are paragraphs and come out one per line. Headers, footers, footnotes and comments are not read. | Paragraph text, with placeholders |
| `.txt` `.md` `.csv` `.tsv` `.log` | UTF-8 text | The text, with placeholders |
| `.json` | Parsed; string values are hidden in one pass so the same name gets the same placeholder in every field; keys, numbers, booleans and nesting stay. A file that does not parse as JSON is treated as text. | JSON text with its shape kept |

A kind is decided by the file's extension. A name with no extension falls back to its MIME type. Anything else (`.xlsx`, `.pptx`, `.doc`, images, archives, anything unknown) is refused with a notice and never attached. Pasted screenshots are refused too.

A protected text copy ends with the same one-line note typed messages get, telling the model the placeholders are deliberate; a JSON copy does not, so its shape stays valid.

## Limits

- **Size:** a file over 10 MB is refused without being read (`MAX_FILE_BYTES` in `extension/src/files.ts`).
- **Length:** text over 250,000 characters is refused (`MAX_TEXT_CHARS`). Hiding runs on the page's thread and this much takes about two seconds; longer would freeze the tab.
- **Scanned PDFs:** a PDF with no text layer is refused with a notice. The extension cannot read what is in a picture, so it never lets one through.
- **PDF fonts:** pdf.js is given the bytes only; it fetches nothing. A PDF whose text depends on a predefined CJK CMap may come out garbled. The original still does not leave; the copy is what goes.
- **Word text boxes:** text drawn inside a text box can appear twice (Word stores it twice). Tracked deletions are left out.
- **JSON keys** are kept as they are. A private value used as a key is not hidden.
- **Images and other kinds** are refused, not hidden. There is no OCR.
- **Frames:** content scripts run in the top frame only. A composer drawn inside an iframe is not covered.
- **The File System Access API** (`showOpenFilePicker`) is not intercepted. The sites listed here use a file input.
- A copy is a text file. Formatting, images and layout do not go.

## How to test

Without a browser:

```bash
npm test
```

`test/extension-files.test.ts` builds a `.docx` with Node's `deflateRaw` and reads it back, reads a generated PDF and the image-only `test/fixtures/scan.pdf`, checks JSON keeps its shape, checks what is refused (kind, size, length, scanned, unreadable), drives the file hook with plain objects, and checks every site module is well formed and listed in the manifest.

With a browser:

```bash
npm run build:extension
node --test test/extension-e2e.test.ts
```

`test/extension-e2e.test.ts` loads the built extension into a headless Chromium (Playwright) and opens `extension/test-page/chat.html`, which takes files the way a chat site does and shows what it received. It attaches `test/fixtures/upload-note.{pdf,txt,docx,json}`, drops a file, pastes one, and checks the page received only `.redacted.txt` copies with none of the planted details inside; it checks `scan.pdf` and a `.png` are refused and nothing arrives; it chooses as written once and checks the original went; and it reads the receipts from the service worker and verifies the chain with `verifyLedger`. The test skips, with the reason, when Playwright, Chromium or the build is missing.

The fixtures are made by `node test/upload-fixtures.ts` from scratch, so every byte is known.

By hand: `npm run extension:test-page`, load the `extension` folder unpacked, open `http://127.0.0.1:8737/noai-extension-test/`, and use the plus button, drop a file on the box, or paste one. The right-hand column shows exactly what the website received.

## How to add a site

1. Add `extension/src/sites/<site>.ts` following `sites/types.ts`: `id`, `name`, `hosts`, selector lists for `composer`, `send` and `answers`, and `sendKey: 'mod-enter'` if Enter makes a new line there (mail compose windows). Put role and aria selectors first and class names last; sites change class names often. Say in the file's comment what you saw in the page and when.
2. Register it in `extension/src/sites.ts`.
3. Add its hosts to `content_scripts.matches` and `web_accessible_resources.matches` in `extension/manifest.json`. The test in `test/extension-files.test.ts` fails if a host is missing.
4. Put its id in `sites` (on by default) or `optionalSites` (off until a person turns it on in the popup) in `extension/src/policy.ts`, `extension/policy.json` and `extension/managed_schema.json`.
5. To check selectors against a page you cannot reach from a test, copy the page's chat box and send button markup into a copy of `extension/test-page/chat.html`, add the copy's selectors to `sites/local.ts`, and run the e2e test. The file hook needs no site-specific selectors: it listens for any file input, drop or paste on the page.

## What has not been checked

The site modules for **claude.ai**, **Microsoft Teams** (`teams.microsoft.com`, `teams.cloud.microsoft`), **Gmail** (`mail.google.com`) and **Outlook** (`outlook.office.com`, `outlook.live.com`, `outlook.office365.com`, `outlook.cloud.microsoft`) were written from the public page structure of those sites as of December 2026 and have **not** been checked against the live sites from this build; the build machine could not reach them. The selectors are role and aria based first, with class names and test ids as fallbacks, and each module says what it expects to find. If a selector is wrong the extension fails closed: it refuses to send and says it cannot find the box. Please check each site by hand before relying on it, and fix the module if the page differs.

Gmail and Outlook are off by default. A person turns them on in the popup; a company can force them on by listing them in `sites`, or forbid them by leaving them out of `optionalSites`. Only the message body is a composer there; subject and recipients are not covered. In Gmail and Outlook Ctrl+Enter or Cmd+Enter is the send key; plain Enter makes a new line and is left alone.

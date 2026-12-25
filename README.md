# NOAI

[![M8ven Score](https://m8ven.ai/badge/mcp/silentkeytech/noai)](https://m8ven.ai/mcp/silentkeytech/noai?s=readme)

**It delivers what it cannot see.**

*The AI writes the answer. NOAI hides the names before they leave your device and puts them back when the answer returns.*

Pronounced No Eye. A personal AI that answers questions about your private life without the model ever seeing it.

```
npm i noai-mcp
```

**Live demo (fictional data):** https://noai-silentkey.netlify.app

Four commands: `noai` (ask, remember, import), `noai-mcp` (MCP server, so your
assistant can use your vault), `noai-vault` (secrets for scripts and CI) and
`noai-staff`. Apache-2.0. Node 22.18 or newer.

## The problem

A personal assistant is only useful if it knows your life: your health notes, your bank details, your family, your contracts. Today that means shipping all of it to someone else's model and trusting a privacy policy. You cannot see what was sent, and you cannot prove it afterwards.

## How NOAI works

```
 your notes ──► sealed vault (AES-256-GCM, key from your passphrase, on device)
                      │
 question ──► on-device retrieval (BM25 + MiniLM embeddings as WASM, nothing hosted)
                      │  picks the smallest set of relevant passages
                      ▼
               EGRESS GATE  (src/gate.ts, the only file allowed to use the network)
                 1. redact    names, emails, phones, IDs, IBANs, cards, keys become [PERSON_1] etc.
                 2. budget    refuse anything over the byte ceiling
                 3. hash      sha256 of the exact bytes about to leave
                 4. send  ──► NVIDIA Nemotron 3.5 Super on Nebius Token Factory
                 5. receipt   Ed25519 signed, hash chained, sealed copy kept locally
                 6. rehydrate placeholders back to real values, on device
                      │
                      ▼
 answer with your real data ◄── the model only ever saw placeholders
```

The demo is a split screen. On the left, you ask and get an answer. On the right, a live receipt tape shows every disclosure: how many bytes left, which passages, what was redacted, and exactly what the model saw. Press **Tamper with the log** and chain verification turns red, naming the entry that was edited.

## In the browser

`web/app` is the same product running entirely in a browser tab: the vault in IndexedDB, AES-256-GCM through WebCrypto, scrypt and Ed25519 from the audited noble libraries, and the embedding model as WebAssembly. Ranking, redaction and the prompt come from the same `src/` modules the tests prove, transpiled rather than rewritten, so what leaves the browser is byte for byte what the desktop would send (test: `sends only redacted text through the relay, and the receipt verifies with the desktop verifier`).

A browser cannot hold an API key, so a relay adds it. The relay (`relay/core.mjs`, one short file) is the one component you have to trust, and it is built to be boring:

- it forwards the exact bytes it received, so the hash on your receipt is the hash of what reached Nebius
- it accepts only a NOAI disclosure: NOAI's own system prompt, an allowlisted Nemotron model, a bounded size. Anything else is refused, so the key cannot be borrowed as a general model proxy
- it logs nothing, and a test fails the build if a logging call appears in it

Receipts downloaded from the browser verify offline with `noai verify`, with no browser involved.

```bash
npm run build:web               # transpile the shared core, vendor the libraries, copy the model
npm run web                     # the browser demo and its relay on http://127.0.0.1:7791
```

Hosting: `netlify.toml` publishes `web/app` with the relay as a function at `/api/chat` and a strict Content Security Policy (no third-party script or style; the only outside connection it allows is AssemblyAI's streaming endpoint, for voice). `relay/Dockerfile` runs the relay alone for Nebius Serverless. Either way, give it a dedicated Nebius key with a spending cap, and set `NOAI_ALLOWED_ORIGINS` to the demo's own origin. The relay's per-client limit is best effort; the cap on the key is the real ceiling.

## Skills

Three reusable skills run through the same gate, redaction and receipts as any question: **draft a message**, **set a reminder** and **summarise a bill**. A skill adds a task line to the question and never changes the system prompt, so the relay's check still holds. A bill summary sends the bill with its IBAN replaced and none of your notes. A reminder comes back with a date, has its real values put back on the device, and is sealed into the vault.

If Nemotron 3.5 Super does not answer in time, or returns 404, 429 or a 5xx, the same redacted passages go once to Nemotron 3.5 Lightning. Every attempt that sent bytes is receipted, answered or not.

## Voice

Press **Speak**, ask out loud, press **Stop**. The microphone is read in the tab, downsampled to 16 kHz mono PCM and streamed in 50 ms frames to [AssemblyAI's streaming speech-to-text](https://www.assemblyai.com/docs/streaming/getting-started/transcribe-streaming-audio) (Universal-3 Pro). The formatted transcript becomes the question and goes through the gate like any typed one, so the model sees it redacted. The answer is read aloud only by a voice that runs on the device; if the browser has none, it is not read aloud.

Audio is a disclosure, so it is receipted on the same chain: the receipt carries the SHA-256 of exactly the audio bytes that were streamed, their size, the endpoint and the hash of the transcript that came back. Audio cannot be redacted, and the receipt says so: everything said while listening is sent. The AssemblyAI key stays on the relay (`/api/voice-token`), which mints a one-minute, single-session token; the audio goes from the browser straight to AssemblyAI and never through the relay. `web/app/lib/voice.js` is the second of exactly two files in the browser build that send anything, and a test holds it to that one destination. Set `ASSEMBLYAI_API_KEY` on the relay to turn voice on.

The voice files are licensed MIT OR Apache-2.0.

## Import

A vault is only useful with your life in it, so NOAI reads the files you already have, on the device: a **WhatsApp chat export** (Android or iPhone, English or Arabic, one note per day of conversation), **.txt and .md** files (one note per heading), and **PDFs** with a text layer, including Arabic PDFs drawn one glyph at a time, which are put back in reading order. Importing sends nothing and writes no receipt, and importing the same file twice adds nothing. A scanned PDF with no text layer is refused with a plain message; text recognition is not built yet.

**Contacts (.vcf)** from a phone or Google Contacts become one note per person, including Android exports where Arabic names are stored encoded. Every name in them is then hidden in every disclosure (see [Names](#names)).

```bash
npm run noai -- import "WhatsApp Chat with Sami.txt" lease.pdf notes.md contacts.vcf
npm run noai -- people          # list, on this machine, every name that will always be hidden
```

In the browser, **+ Import files** under the vault does the same in the tab, with the same parser. pdf.js is vendored and served from the same origin; it is given the bytes, never a URL.

## Names

Names of people are hidden on the device as `[PERSON_1]`, `[PERSON_2]` and put back on the device when the answer comes in, exactly like phone numbers. No model is involved, except on a gateway where the [name model](#noai-the-company-gateway) is installed: fixed lists of given and family names from about sixty countries, Arabic ones included, the shape of a name on no list (two capitalised words in a row that are not everyday words, an Arabic word before a family name such as المطيري, or a word in Arabic letters that was not built in Arabic or sounds like a listed foreign name), cue words ("Dr.", "my brother", "السيد", "أخي"), name chains ("bin", "Al-", "أبو", "عبد"), and the vault itself.

Before every disclosure NOAI reads the whole vault on the device and collects every person it names: names the rules above find in any note, the people who wrote in an imported WhatsApp chat, and imported contacts. Those names are hidden in whatever is sent, even in a passage where nothing points at them. So "My accountant is Zorbek Tamarind" in one note means "Zorbek paid the deposit" in another goes out as "[PERSON_1] paid the deposit". The list is rebuilt for each question and never stored or sent.

Arabic names are also read by sound. The engine in `src/name-engine.ts` compares an English spelling with the Arabic one letter by letter, so Ramzy, Remzi and Ramzi are all رمزي, Alharbi, Al-Harbi and Al Harbi are all الحربي, and Koury and Khouri are خوري, without every spelling being written in a list.

Names written in Russian, Chinese, Hindi, Urdu, Bengali, Japanese and Korean are hidden as well (`src/script-names.ts`). The finder looks for listed family and given names, or a listed name beside a title or a word that takes a person. Sources and licences of all the lists are in [NOTICE](NOTICE).

Spellings count as one person. For about forty common Arabic names, the usual English spellings and short forms and the Arabic script are one name: Mohd, Mhmd, Mohmd, Mhd, Mohammed, Muhammad and محمد all become the same `[PERSON_1]`, and each of them is hidden even when nothing points at it. For anyone else, teach it in a note or a memory, in English or Arabic, and both names are hidden as one person:

```text
remember that Hamoudi is short for Mohammed Haddad
remember that Zizou is a nickname for Ziad Karam
حمودي اختصار لمحمد
```

A nickname saved on an imported contact works the same way. `noai people` lists what it has learned.

Two things a known name does not swallow: a place named after a person ("King Fahd Road", "مستشفى الملك فيصل") stays as written, and a contact called Will or May hides the full name but not the everyday word "will" or "may".

What it does not do, stated plainly:

- A name that no note points at, that is not a common given name, and that is not in your imported contacts is sent as written (test: `LIMIT: a name the vault never points at and no contact holds still leaves the device`).
- It can hide too much. A contact called Grace also hides "grace" in "the grace period", and a word wrongly taken for a name after a cue ("my boss Approved") is hidden everywhere in the vault after that. Over-hiding costs answer quality, not privacy.
- A spelling that is not in its built-in list and that you have not taught it is a different name. A typo ("Mohamemd") is not recognised.
- Built-in spellings are joined by name, not by person: two different people called Mohd and Mohammed with no family name share one placeholder.
- It hides who, and some of the most personal what: where someone lives, where they are treated, a full date of birth, record numbers, and a list of medical terms (tests: `test/kinds.test.ts`).
  - Addresses: a Saudi National Address code, a numbered street ("221 Olaya Main Street"), a plot, building, villa or flat number ("Plot 77", قطعة رقم 77), a postal code after a Saudi city ("Riyadh 13521"), and whatever follows "my address is", "lives at", a P.O. box or postal code, العنوان, ص.ب, الرمز البريدي. A landmark such as "King Fahd Road" is not an address and stays.
  - Hospitals and clinics, as FACILITY: a name ending in Hospital, Medical City, Medical Center, Clinic or Polyclinic ("King Fahad Medical City"), and مستشفى, مستوصف, عيادة followed by its name. A hospital named after a king is hidden as a place, never as a person.
  - Record numbers, as RECORD: a number of five digits or more after a label that says what it is: MRN, medical record or file number, patient number, insurance policy or member number, CR or commercial registration, VAT or tax number, account number, رقم الملف, السجل التجاري, الرقم الضريبي, رقم البوليصة. The model is told it is a record, not a phone.
  - Dates of birth: a full date with a year, written after "born", "date of birth", "DOB" or تاريخ الميلاد, Gregorian or Hijri ("1388/06/15 هـ", "1405/03/22 AH"). A birthday with no year and an ordinary date stay readable, because reminders need them.
  - Medical: about 85 English conditions, about 75 medicines whose name tells what someone has (metformin, empagliflozin, sertraline, warfarin and so on) and about 55 Arabic terms (السكري, ارتفاع ضغط الدم, فقر الدم, الأنسولين and so on). It is a list, so a condition or drug not on it is sent as written. It cannot judge context: "cancer" in a horoscope is hidden too. Words that are often not medical ("stroke", "aids") are left off on purpose.
  - Everything else that describes a person ("the tall man from the bank"), places that are not an address or a hospital, amounts and ordinary dates are sent.
  - Not done: reading scanned PDFs and photos (OCR). Text in an image is neither read nor hidden.

## Memory

Start a message with "remember that" and NOAI keeps the fact in the sealed vault. That never calls the model, so it writes no receipt: nothing left.

The model can also keep things. If your question tells it something new ("Sami has a new number now, ..."), it ends its reply with a `REMEMBER:` line. It only ever saw `[PHONE_1]`, so the device swaps the real number back in before sealing the memory. Every memory shows in the vault list and can be forgotten, which deletes the sealed entry rather than hiding it.

## Voice assistants and agents (MCP)

NOAI also runs as a self-hosted MCP server, so Alexa+ or any assistant that speaks the Model Context Protocol (2025-11-25, Streamable HTTP) can ask it things. The assistant is someone else's model too, so NOAI treats every tool result as a disclosure:

- **Minimal.** The assistant gets the answer, never the passages behind it. Citations like `[P1]` are removed because they point at text it never sees.
- **Redacted.** Private values stay placeholders such as `[PHONE_1]`. The owner can allow a kind for assistants with `NOAI_MCP_REVEAL=PHONE`; everything else stays on the device.
- **Receipted.** The exact result text is hashed, signed with the device key and chained into the same ledger as the Nemotron calls, naming the client. One spoken question leaves two receipts: what Nemotron saw, and what the assistant was handed.

Four tools: `ask_noai` (questions, drafts, reminders, bill summaries), `remember` (sends nothing, writes no receipt), `list_reminders` and `verify_disclosures` (returns the chain verdict, no vault content).

```bash
export NOAI_PASSPHRASE='your passphrase'
export NOAI_MCP_TOKEN="$(node -e "console.log(crypto.randomBytes(24).toString('base64url'))")"
npm run mcp                     # http://127.0.0.1:7792/mcp
npx @modelcontextprotocol/inspector --cli http://127.0.0.1:7792/mcp --transport http \
  --header "Authorization: Bearer $NOAI_MCP_TOKEN" --method tools/list
```

The server listens on 127.0.0.1 by default and every request needs the bearer token. An `Origin` header is refused unless listed in `NOAI_MCP_ALLOWED_ORIGINS`. To reach it from a hosted assistant, put it behind an HTTPS tunnel you control (`NOAI_MCP_HOST`, `NOAI_MCP_PORT`); the vault, the keys and the ledger stay on your machine.

### The privacy gate as MCP tools

Any agent can use NOAI's gate on its own text, not only on the vault. Start the server with `NOAI_MCP_TOOLS=gate` and it offers four tools:

- `redact_text` takes a text and gives back the same text with private values swapped for placeholders, for example `Call Sami Haddad on +961 3 123 456.` becomes `Call [PERSON_1] on [PHONE_1].` The agent sends that to whichever model it likes. This tool sends nothing to any model. It also returns a handle, and the redacted text is signed into the receipt chain.
- `restore_text` takes the model's reply and the handle and puts the real values back. A handle only knows the values from its own `redact_text` call, only works in the MCP session that made it, and expires after an hour. The map behind it is held in the server's memory and never written to disk.
- `verify_receipt` checks one receipt by number or id: the Ed25519 signature, its chain entry, the whole chain, and, if you pass the text, that this exact text is what the receipt signs. It returns no vault content.
- `verify_disclosures` checks the whole chain, as above.

```bash
NOAI_MCP_TOOLS=gate npm run mcp      # redact_text, restore_text, verify_receipt, verify_disclosures
NOAI_MCP_TOOLS=all npm run mcp       # every tool: notes, agent vault and gate
```

Each text is capped at 32 KB, and a vault secret that turns up in a text is blanked on the way in and on the way out. The tests are in `test/mcp.test.ts` (suite `mcp privacy gate`): what is redacted, that nothing goes to a model, that the receipt hash equals the sha256 of the redacted text, that a handle fails in another session, that a secret never comes back, and that an edited chain entry fails `verify_receipt`.

What the gate does not do: it protects the model the agent sends the redacted text to, not the agent itself. The agent wrote the original text, so it already holds those values, and `restore_text` hands them back to it. The redactor is the same one described in [What is proven, and what is not](#what-is-proven-and-what-is-not), with the same limits.

## NOAI+: the company gateway

**It delivers what it cannot see.** NOAI+ is NOAI for business. The AI writes the answer. NOAI+ hides the names before they leave the company's machine and puts them back when the answer returns.

A company's staff keep using the AI tool they already use. The tool points at NOAI instead of the AI provider. NOAI hides private data on the company's own machine, forwards the call, signs a receipt, and puts the real values back in the answer.

It is an OpenAI-compatible endpoint (`POST /v1/chat/completions`, `GET /v1/models`), so anything that lets you set a base URL works: Open WebUI, LibreChat, Continue, scripts, the OpenAI SDKs.

```bash
export NOAI_PASSPHRASE='your passphrase'
export NOAI_GATEWAY_TOKENS="amal:$(node -e "console.log(crypto.randomBytes(24).toString('base64url'))"),omar:..."
export NEBIUS_API_KEY=...        # or NOAI_GATEWAY_KEY, with NOAI_GATEWAY_UPSTREAM for another OpenAI-compatible provider
npm run gateway                  # http://127.0.0.1:7794/v1
```

Each staff member gets their own token (24 characters or more) and uses it as the API key. Every receipt names who made the call, never the token. The gateway listens on 127.0.0.1 unless `NOAI_GATEWAY_HOST` and `NOAI_GATEWAY_PORT` say otherwise; an `Origin` header is refused unless listed in `NOAI_GATEWAY_ALLOWED_ORIGINS`. Other settings: `NOAI_GATEWAY_MODELS` (extra model ids to list), `NOAI_GATEWAY_MAX_PAYLOAD` (bytes, default 200000), `NOAI_GATEWAY_TIMEOUT_MS`.

A second upstream, optional, for when the main one is unreliable:

```bash
NOAI_GATEWAY_FALLBACK_UPSTREAM=https://...     # any OpenAI-compatible base URL
NOAI_GATEWAY_FALLBACK_KEY=...                  # or aws-role, exactly as for NOAI_GATEWAY_KEY
NOAI_GATEWAY_FALLBACK_MODEL=...                # defaults to NOAI_MODEL
NOAI_GATEWAY_FALLBACK_AFTER_MS=20000           # how long the main upstream gets
```

With these set, the gateway sends the same redacted messages to the fallback, once, when the main upstream cannot be reached, answers 429 after its waits, answers any other error status (5xx, 401 and 404 included), or answers with garbage (its first 200 characters are mostly one symbol, or one short piece repeated). A 400, 413 or 422 says the request itself is wrong and is not retried. When streaming, the main upstream must send its first word within `NOAI_GATEWAY_FALLBACK_AFTER_MS`, and its first 200 characters are held back until they pass the garbage check. Without streaming, its whole answer must arrive in that time. Once any word has reached the client the gateway never switches, so nobody sees half of one answer and the rest of another. Both attempts are receipted: the failed one with its outcome, the answer with the fallback's own model and host and `fellBack: true`. The last stream event (`noai.model`), the chat page and the receipts page name the model that answered. With no fallback set, nothing changes.

**A guest look for a meeting.** Put a `look.json` beside the vault to show the chat page in a prospect's colours under "Prepared for", with NOAI+'s own name kept and a line saying it is a demonstration and not their product. Only the people listed in it get the button, and it stays off until they press it. In this look each message is shown twice, as written and as the AI received it. The file: `{"for": ["amal"], "name": "Example Bank", "nameArabic": "...", "colors": {"main": "#1144CC", "deep": "#0A1A55", "glow": "#7788FF", "tint": "#E8EDFF"}, "starters": [{"label": "A refund letter", "text": "..."}]}`. Changes count from the next sign-in, with no restart.

**Protected names.** After signing in at `/chat`, staff first see a screen that asks who the AI should never see. They write or paste customers' names, one on each line, in Arabic or English. Each is saved with its usual other spellings in both scripts (مسفر الأحمري: Musfer Al-Ahmari, Mesfer Al-Ahmary, Musfer Alahmari), and a nickname can be added by hand. From the next message the name is hidden for everybody on the gateway. A full name is also matched by its consonants, so a spelling that is not shown, such as Mosfir Alahmary, is usually found too. The list holds real people's names, so it is sealed under the vault's key in `names.json`, never logged and never on a receipt; a person sees only the names they added, and an admin sees and can remove them all at `/admin`. Limits: a first name alone is hidden only if it is unusual or was listed on its own, and two different people whose names sound the same are both hidden. The same list is at `/v1/names` for other software (tests: `test/names.test.ts`).

**Names from the sentence.** The lists cannot hold every name, so the gateway can also run a small model that finds a person from the words around them. It runs on the company's own machine and sends nothing anywhere:

```bash
npm run name-model               # one time: 177 MB, hash checked; NOAI_NAME_MODEL=off to run without it
```

The gateway picks it up at the next start and says so. On 232 made-up sentences with a name in each, the lists and rules hid 199 and with the model 215; on 100 ordinary sentences they changed 9 and with the model 14, so it hides more names at the price of a few more words that are not names. The words come back in the answer either way. It needs about 1.4 GB of memory. A short message takes about a twentieth of a second and a thousand English words about four seconds, the first time they are sent. Each text is read once and remembered by its hash, never by its words. If the model fails, the call is refused and nothing is sent. It does not read Chinese, Japanese or Korean names; the finder for those scripts does.

What it does to every call, in this order: hide private values in every message (one placeholder space per request, plus every person the vault names and every protected name), refuse anything over the byte ceiling, hash the exact body, send it, sign and chain a receipt (the redacted body is kept sealed in the vault), put the real values back in the reply.

Limits, stated plainly:

- The AI provider still sees the redacted text. Dates, amounts and free text that are not a recognised kind are sent as written. NOAI hides what it recognises; it does not make data anonymous and does not make a company compliant.
- The ChatGPT and Copilot apps cannot be pointed at a different address, so they cannot use the gateway.
- Text only. Images, audio, files, tool calls and function calls are refused, because they can carry private data the gateway cannot hide. Nothing is sent when it refuses.
- Only settings that carry no text are forwarded (temperature, top_p, max_tokens, stop, n, seed, penalties). Anything else the client sends, such as `user` or `metadata`, is dropped.
- Streaming is real: words arrive as the provider writes them, with the real values put back in each piece. A placeholder cut in two by the network is held back until it is whole. The receipt is written when the stream ends. If a stream breaks part way, the client gets an error event and the call is receipted as an error.
- Tokens do not expire. Revoke a person and their token stops on their next call. There is no single sign-on, no email invite and no per-person spending limit yet.
- Access is per person, not per document: NOAI decides who may use AI, which models and whether they see real values. It does not decide which files someone may ask about.

### A chat page, nothing else to install

Staff who have no AI tool of their own open `http://127.0.0.1:7794/chat`, paste their token, and chat. It streams, shows the model list, and under each answer says which kinds of value were hidden and the receipt number. History lives only in the browser tab. Text only. It is a plain page served by the gateway: no Docker, no Python, no account.

If the company would rather use Open WebUI or LibreChat, point either at `http://<gateway>:7794/v1` with the staff member's token as the API key; see `docs/open-webui.md`. That route has not been tested here.

### People and the receipts page

Add people on the machine that runs the gateway. A token is printed once and not stored; `staff.json` beside the vault holds only hashes.

```bash
export NOAI_ADMIN_PASSWORD='at least 12 characters'
npm run staff -- add ramzi --admin     # may read the receipts page
npm run staff -- add amal              # may use the gateway
npm run staff -- list
npm run staff -- revoke amal
```

### Who may do what

The admin decides, per person, and it applies on their next call:

- **AI use on or paused.** A paused person keeps their token, but every call is refused with 403 and nothing is sent.
- **Which models.** Limit someone to a list; `GET /v1/models` shows them only those, and any other model, the default included, is refused before anything is sent.
- **Real values or placeholders only.** With placeholders only, private values are still hidden going out, and the answer keeps `[PERSON_1]`, `[EMAIL_1]` and the like instead of putting the real values back. Use it for someone who should get the AI's help without seeing the details.

Set it on the receipts page (People and what they may do), or on the machine:

```bash
npm run staff -- set amal --pause            # --resume to undo
npm run staff -- set amal --models model-a,model-b   # --all-models to lift the limit
npm run staff -- set amal --hide-real        # --show-real to undo
```

People with no setting may do everything, as before. People listed in `NOAI_GATEWAY_TOKENS` always have full access; use `npm run staff` for anyone whose access should be limited. An admin cannot pause themselves.

The receipts page is `http://127.0.0.1:7794/admin`. An admin signs in with name and password and sees: whether the chain is intact (red and the entry number if anything was edited), calls, bytes and hidden values per person, and the latest 200 calls. "Read what was sent" shows the redacted text that left, never the real values. Admins can revoke people and set what each one may do (below); nobody can revoke or pause themselves. Five wrong passwords lock that name for five minutes. The session cookie is HttpOnly and SameSite=Strict, the page refuses any Host that is not the machine's own (DNS rebinding), and it puts server text on the screen as text only. A staff token cannot read receipts.

Tests: `test/staff.test.ts`, and `test/access.test.ts` (a paused person sends nothing; a model outside someone's list is refused before sending; placeholders-only answers never carry the real value, streamed or not; only a signed-in admin can change access).

Tests: `test/gateway.test.ts` (names, phones and IDs never reach the provider; the receipt hash equals the sha256 of the body sent; a bad token gets 401; refused requests send nothing; concurrent calls keep the chain valid) and `test/fallback.test.ts` (the second upstream answers when the main one fails, stalls or sends garbage, and the receipt names it).

### Browser extension

The gateway protects apps that can be pointed at it. The ChatGPT, Copilot and Gemini websites cannot, so staff who type into them get no protection from the gateway. The NOAI+ browser extension (Chrome and Edge, Manifest V3, in `extension/`) covers that case: staff keep using the real websites, and the extension hides private details before they send.

When someone presses Enter or the send button on chatgpt.com, copilot.microsoft.com or gemini.google.com:

1. The extension runs NOAI's own redaction (`src/redact.ts`, the same code the gateway uses) on the text, on the computer.
2. If it finds anything, it stops that press, puts the text with placeholders such as `[PERSON_1]` and `[PHONE_1]` in the chat box, and shows a small panel listing what was hidden, with **Send protected** and **Undo, send as written**.
3. A second press (Enter, the site's button, or Send protected) sends the text with placeholders.
4. In the answer, the extension draws the real values over the placeholders on screen only, each with a soft orange highlight and a small lock, so nobody mistakes a value put back on screen for a value that was sent. They are drawn inside closed shadow roots, so the website's own scripts still read `[PERSON_1]`.

A protected message ends with one line, in the gateway's own words, telling the AI that the bracketed values are deliberate placeholders to use as written. Without it, Copilot read `[PERSON_1]` as suspicious personal data and refused to draft the reply. A company can turn the line off with `placeholderNote: false`.

A placeholder keeps its number across messages, so a name hidden in the first message is the same `[PERSON_1]` in the tenth, and a name hidden once is hidden again when it comes back alone. The table of placeholders and real values stays in the browser's extension storage on that computer, for `keepDays` days (30 by default), and the popup can forget it at once.

Each send gets a signed receipt in the gateway's own format (a hash of the text and the counts of what was hidden, never the text), chained the same way, so `verifyLedger` in `src/ledger.ts` checks an export unchanged. The toolbar popup exports them as JSON. The extension makes no network requests of its own; nothing goes to Silent Key.

**Company policy.** An admin pushes rules through Chrome or Edge enterprise policy (`managed_schema.json`; staff cannot change them) or edits `extension/policy.json` before handing it out: which sites are covered, words always hidden (client names, project code names become `[TERM_1]`), people always hidden, whether to ask before sending, whether staff may send as written, and a staff label for the receipts. A missing or mistyped field falls back to the safe default.

**When the site changes.** Each site's selectors live in one small file under `extension/src/sites/`. If the extension cannot find the chat box on a covered site, it refuses to send and says so; it never lets text through unchecked.

**Limits, plainly:**

- It covers text typed into the chat box only. File uploads, pasted images, voice input and the sites' desktop and phone apps are not covered yet.
- Chat sites change their pages often. A change can stop the extension from finding the box (it then blocks sending and warns) or from drawing values back (the answer then shows placeholders).
- It hides what it recognises. Anything it does not recognise is sent as typed. It does not make data anonymous and it does not make a company compliant.
- The site's own Copy button copies the placeholders, not the real values.
- Someone can choose "send as written" unless the policy turns that off; the receipt then says so.

**Try it without an account:**

```bash
npm run build:extension
```

```bash
npm run extension:test-page
```

Then in Chrome or Edge open `chrome://extensions`, turn on Developer mode, choose Load unpacked and pick the `extension` folder, and open `http://127.0.0.1:8737/noai-extension-test/`. The test page copies ChatGPT's chat box and shows, on the right, exactly what the website received.

Tests: `test/extension.test.ts` (names, phones, emails and IDs never stay in the box that is sent; placeholders keep their numbers across messages; the real text comes back whole; the send hook stops the first press, lets the second through, fails closed when the box is missing, and records one receipt per send; receipts verify with `src/ledger.ts`).

## Agent vault: keys your AI agents use without seeing them

Coding agents such as Claude Code need API keys to do real work. Pasting a key into the chat puts it in the agent's context, its logs and its model provider's servers. NOAI's agent vault keeps the key on your machine instead:

- **The agent only holds a placeholder.** It writes `Authorization: Bearer {{secret:github_token}}`. `src/gate.ts`, still the only file that can reach the network, swaps in the real value as the request leaves. It does this only over HTTPS, only to the exact hosts you allowed for that secret, and only in the part of the request you allowed (header by default). Anything else is refused and nothing is sent.
- **Secrets are blanked out of what comes back.** If a response or an error message contains any vault secret (as it is, base64, URL-encoded, hex or JSON-escaped, even when the response is cut off in the middle of it), the agent sees the placeholder instead. The same applies to the notes tools and to anything sent to the model.
- **Every use is receipted.** Each request that names a secret, sent or refused, gets an Ed25519-signed receipt on the same hash chain as the disclosures. It records which secret, which host and path, when, which MCP client asked and how it ended. The receipt never holds the value, or a hash of anything that contains it. `npm run vault -- verify` checks the chain offline and tells you which key signed it.
- **Local, no account.** Secrets are sealed in the same AES-256-GCM vault as the notes. Text values and small files such as an Android `.jks` are both supported.

```bash
npm run vault -- init
npm run vault -- add github_token --host api.github.com      # value typed hidden, never on the command line
npm run vault -- serve                                        # prints the one-line `claude mcp add` command
npm run vault -- receipts
npm run vault -- verify --expect <device key>
```

Five-minute setup for Claude Code on Windows: [docs/agent-vault.md](docs/agent-vault.md) (in Arabic: [docs/agent-vault.ar.md](docs/agent-vault.ar.md)). Release signing without the keystore sitting on disk: `npm run vault -- run --file KEYSTORE=... --env STORE_PASSWORD=... -- .\gradlew.bat bundleRelease`, see step 7 of the guide.

**First use: Silent Key's own release keys.** Silent Key Technologies signs its Android apps with a Play upload keystore and uses API tokens for GitHub and the Play Developer API. The plan is for those to live in the agent vault, so the agents that help with releases call the APIs by placeholder and never read the keys. The tests rehearse that setup with test values only: a stand-in `.jks`, a GitHub token and a Play access token. No real Silent Key key has been imported.

Limits: the vault keeps keys out of the agent's context, but it is not a security boundary between programs running as the same Windows user. An allowed host that stores what it is sent could be used to leak a secret placed in the body, which is why body placement is off by default. Receipts prove what your device sent or refused, not what the API did with it. The vault has not had an independent security review. The full list is in [docs/agent-vault.md](docs/agent-vault.md#limits-stated-plainly).

## What is proven, and what is not

Proven by the code and the tests:

- The vault file contains no readable note text (test: `stores nothing readable on disk and refuses a wrong passphrase`).
- Only `src/gate.ts` can reach the network. A test scans every other source file and fails the build if one calls `fetch`, `https`, `net` or sockets.
- The receipt hash equals the sha256 of the exact request body sent (test: `the receipt hash matches the exact bytes sent`).
- Redacted values never appear in the outbound body (same test). A name is hidden everywhere in one disclosure under one placeholder, so the question and the passages agree (test: `hides a name everywhere in one disclosure, under one placeholder, even when written short`).
- A name the vault points at once, or holds as a contact, is hidden in a passage where nothing points at it, in English and Arabic, on the desktop and in the browser build (tests: `test/people.test.ts`).
- Editing or deleting any ledger entry breaks verification at that entry (tests: `the ledger`).
- Removing the newest entries from the end of both files leaves a shorter chain that still verifies on its own. `noai checkpoint <file>` signs the chain's current length and last hash; keep that file off the device, and `noai verify <file>` later reports COMPLETE or TRUNCATED against it. Without a checkpoint, `noai verify` says it cannot vouch for the end (tests: `test/checkpoint.test.ts`).
- Verification needs only `receipts.jsonl` and `ledger.jsonl`. No vault, no account, no network.
- Retrieval understands meaning, on device: "who is my doctor?" finds the note that says GP, which BM25 alone misses (test: `hybrid finds the GP for "doctor", and sends nothing from other notes`).
- The embedding model is checked against a pinned SHA-256 before it runs, and refused if it does not match (test: `refuses a model file that does not match its pinned hash`).
- Saving a memory sends nothing and writes no receipt (test: `saving a memory sends nothing, writes no ledger entry, and seals it`).
- Through the company gateway, redacted values never appear in the body forwarded to the provider, and the receipt hash equals the sha256 of that body (tests: `test/gateway.test.ts`).
- An MCP client receives the answer only, with private values still placeholders, and the handover is signed into the same chain as the model call (tests: `test/mcp.test.ts`).
- Through the MCP gate tools, `redact_text` sends nothing to any model, its receipt hash equals the sha256 of the redacted text it returns, `restore_text` works only with a handle from the same session, and `verify_receipt` fails once the chain entry is edited (tests: `mcp privacy gate` in `test/mcp.test.ts`).
- When the model asks to remember something, it only ever saw placeholders. The real values are put back and sealed on device (test: `keeps what the model asks to remember, with the real values put back on device`).

- The agent vault: the API receives the real value, while the agent, the receipts, the ledger and the vault file never hold it in any common encoding. Requests to a host that was not allowed, over plain http, in a part of the request that was not allowed, or naming the host by placeholder are refused and send nothing, yet are still receipted. Echoes are blanked, editing or deleting a receipt breaks the chain, and a chain re-signed under another key names that key (tests: `test/vault.test.ts`).

The privacy claims each have their own test, including three that prove what NOAI does **not** hide: `node --test test/claims.test.ts`.

Not proven, stated plainly:

- A receipt is a signed statement by your device. It proves what your device sent and that the record was not altered afterwards. It cannot prove what the provider does with a request once it arrives.
- Semantic retrieval is looser than keyword retrieval. Asked "who is my doctor?", the demo sends the GP line, the dentist memory and the allergy line from the same health note. Nothing from money, family or travel goes out, but the allergy line is a near miss the tape shows plainly.
- Through a voice assistant, the assistant's provider already hears the spoken question and receives the answer it is handed. NOAI limits and records that handover; it cannot limit what the assistant does with it. Any kind allowed in `NOAI_MCP_REVEAL` is handed over in the clear.
- The redactor runs on the device, with no model unless the gateway's optional name model is installed. It catches structured identifiers (emails, phone numbers, Saudi national ID and Iqama numbers, passport numbers, IBANs, card numbers, API keys, IP addresses, in Latin or Arabic digits), passwords and PINs that a label points at ("password: ...", "كلمة المرور هي ..."), and names of people when they are on its lists of names, or are spelled like one that is, look like a name beside another name, follow a title or relation ("Dr.", "my brother", "السيد", "أخي"), are named that way anywhere in the vault, or are in the owner's imported contacts. A password that no label points at is sent as written, and so is a passphrase of several words that is not in quotes, after its first word. An unusual name that nothing points at, above all a first name on its own or an Arabic name without a known family name, is sent as written unless it is in the vault, in a contact, or on the gateway's list of protected names (see [Names](#names)). The lists also hide some words that are not names. Dates and free text are sent. The passages it sends are the minimum needed, and the tape shows every word of them.

## Run it

Requires Node 22.18 or later. Four runtime dependencies, none with native code: onnxruntime-web runs the embedding model as WebAssembly, pdfjs-dist reads PDFs, and @noble/hashes and @noble/curves do the browser build's cryptography. Without the model NOAI falls back to BM25 alone and says so.

```bash
git clone https://github.com/SilentKeyTech/noai && cd noai
npm install                     # the four runtime dependencies, plus typescript for dev
npm run model                   # one time: fetch the 23 MB embedding model, hash checked
echo NEBIUS_API_KEY=your_key > .env
npm test                        # 559 tests, no network
npm run serve                   # http://127.0.0.1:7788
```

In the browser, choose a passphrase to create the vault, then add notes. To load the demo notes (a fictional person) from the command line instead:

```bash
export NOAI_PASSPHRASE='pick one'
npm run noai -- init
npm run noai -- seed
npm run noai -- ask "When is my brother's birthday and what is his number?"
npm run noai -- verify
```

Configuration, all optional: `NOAI_MODEL` (default `nvidia/Nemotron-3.5-Super-VL`), `NOAI_MAX_PAYLOAD` bytes (default 8000), `NOAI_MAX_TOKENS` (default 4096), `NOAI_HOME` (default `./.noai`), `NOAI_PORT` (default 7788).

## How we used Nebius and NVIDIA

- **NVIDIA Nemotron 3.5 Super VL** (`nvidia/Nemotron-3.5-Super-VL`) answers every question, with **Nemotron 3.5 Lightning** (`nvidia/Nemotron-3_5-Lightning`) as the fast fallback. We first picked Nemotron 3 Super 120B after benchmarking the four Nemotron tiers on Token Factory: it passed every case in about one second at about USD 0.0001 per answer. Nebius retired it and Nemotron 3 Nano 30B from Serverless on 21 December 2026, and these are the replacements Nebius recommends.
- **Nebius Token Factory** serves the model through an OpenAI compatible endpoint, so the gate is one plain `fetch` with no SDK, which keeps the network surface small enough to audit in one file.
- **Deliberately not used:** the hosted embedding model. Embedding your notes on a server would disclose all of them, so retrieval stays on device.

Our honest feedback on both is in [FEEDBACK.md](FEEDBACK.md).

## Built on BurnKey

`src/crypto.ts` is byte identical to the crypto module of BurnKey, Silent Key's key destruction product, and a test checks this. NOAI uses the same vault layout (scrypt to a key encryption key, a random master key, AES-256-GCM), the same Ed25519 signing and the same canonical JSON. BurnKey proves a file was destroyed. NOAI proves what was disclosed.

## License

The code is Apache 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE), which anyone who redistributes NOAI must keep.

The names are not part of that licence. NOAI and Silent Key are trademarks of Silent Key Technologies, and a fork needs its own name. See [TRADEMARKS.md](TRADEMARKS.md).

## Built before the hackathon

One file: `src/crypto.ts` is shared byte for byte with BurnKey, another Silent Key Technologies product, where it was first committed on 1 September 2026. A test checks the two copies are identical. Everything else was written for this hackathon, from the first commit on 20 September 2026.

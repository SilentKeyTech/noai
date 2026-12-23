# How names are found

NOAI hides the names of people before a question and its passages leave the device. A name that gets through is a leak the receipt cannot undo, so names are read three times, by three different methods, and anything any of them finds is hidden. This page says what each reading is, what it is not, and how to turn the third one on.

## The three readings

**1. Rules** (`src/redact.ts`, `src/names.ts`). A fixed list of common English and Arabic given names, cue words ("Dr.", "my brother", "السيد", "أخي"), name chains ("bin", "Al-", "أبو", "عبد"), and the people the vault already names (`src/people.ts`: names found in any note, the writers of an imported chat, imported contacts). This reading always runs, inside redaction itself. Nothing in the other two can switch it off or remove what it found.

**2. Guess** (`src/guess.ts`). Heuristics on the shape of the text, with no list of names and no model:

- two to four capitalised words in a row in the middle of a sentence, when none of them is a function word, a place, a month, a brand or a word a note is headed with;
- a capitalised word after a verb of contact ("met", "called", "emailed", "spoke to", "lunch with") or before a verb of speech ("said", "asked", "promised");
- a capitalised word that owns a relation or a detail ("Zorbek's wife", "Zorbek's number"), or is paired with the owner ("Zorbek and I");
- an Arabic word after a verb of speech or contact (قال زوربك، اتصلت بزوربك، تحدثت مع زوربك), with the attached preposition taken off and the family name after it;
- a word that appears twice and is once listed with a known name ("Sami and Zorbek", "سامي وزوربك");
- a word shaped like a transliterated Arabic name: Abdul-, -allah, -eddine, AlRashid, Abu-, Bou-, -aoui.

It is built to stay quiet. `test/guess.test.ts` holds a corpus of places, companies, products, days, months, headings and ordinary sentences on which it must find nothing, because hiding "Saudi Arabia" or "Google Chrome" would make the answer worse than the leak it prevents. The price is that it misses things: a name that opens a sentence with no verb of speech after it ("Zorbek Tamarind paid the deposit.") is left to the other two readings. Two-word titles that are not in its lists (a film, a song, a product it has not heard of) can be mistaken for a name.

**3. NER** (`src/ner.ts`). A multilingual token classifier (named entity recognition) run on the device as WebAssembly through onnxruntime-web, the same way the embedding model runs. It labels each word as part of a person, an organisation, a place or nothing, and NOAI keeps only the person spans whose mean probability clears a threshold (0.6). Pieces of a word that the tokeniser split ("Zor", "##bek") are merged back, and the span is mapped to the text as written, so the placeholder stands for exactly what the owner typed. Long texts are fed in windows that fit the model.

## The pipeline

`src/detect.ts` runs the second and third readings over the question and the passages, filters every candidate through the same bar an imported contact name must clear (`cleanName`: no placeholder, no digit, no function word, no bare cue word, a capital on a Latin name, at least one word of three letters), and hands the result to redaction as the list of people to always hide. A candidate only adds a name. The rule pass inside redaction runs regardless of what the detectors say, and a detector that throws is skipped.

The same name found anywhere in a disclosure is hidden everywhere in it, so the question and the passages agree on `[PERSON_1]`, and the answer comes back with the real name on the device.

## Fetching and pinning the NER model

No NER model ships with NOAI yet, and none has been fetched and checked by hand. `src/ner.ts` names a candidate, the int8 ONNX export of `distilbert-base-multilingual-cased-ner-hrl` (trained on ten languages, Arabic and English among them), and `scripts/fetch-model.ts` knows where to get its three files: `models/ner/model.onnx`, `models/ner/vocab.txt`, `models/ner/config.json`. Their SHA-256 hashes in `NER_MODEL` are `null` until someone pins them, and the reading stays off until then. The steps:

```bash
npm run model              # fetches the embedding model as before, and the NER files, which it marks UNPINNED
npm run model -- --pin     # prints the SHA-256 of every model file on disk, ready to paste
```

Paste the three NER lines into `NER_MODEL` in `src/ner.ts`, run the tests, commit. From then on `loadNer` checks every file against its pinned hash before a byte of it runs and refuses a file that does not match, exactly as `src/embed.ts` does for the embedding model. The model files live in `models/`, which is not in the repository.

If the download of a NER file fails, `npm run model` says so and carries on: the embedding model is still fetched, and NOAI works without the third reading. If a different model is chosen, change `NER_BASE` in the script and the file names in `NER_MODEL`; the label set is read from the model's own `config.json`, and the model must take `input_ids` and `attention_mask` and return one row of logits per token. WordPiece models only: the tokeniser is the one in `src/vector.ts`.

## The switch

`NOAI_DETECT` is a comma list of the readings to run before redaction. The default is `rules,guess,ner`.

| Value | What runs |
| --- | --- |
| `rules` | the rule pass alone, as before this page existed |
| `rules,guess` | the heuristics too |
| `rules,guess,ner` | all three; `ner` is left out, without a word, when its model is not installed or not pinned |
| `guess` | the heuristics; the rule pass still runs inside redaction, but the names it finds in the texts are not also handed over as people |

A word that names no reading is ignored. A list of only such words means the default.

## What this does and does not claim

- The three readings are tested offline, against a fake model for the third. There are no accuracy numbers for any of them on real notes. The tests are claims about particular sentences, not about recall in general.
- No NER model is shipped, fetched or pinned. Until one is, the third reading does nothing.
- The heuristic reading is tuned to be quiet. It will miss names, and it can hide a two-word title that is not in its lists.
- Redaction hides what the readings find. Anything none of them finds leaves the device as written. The receipt shows exactly what left, so a miss can be seen afterwards, not prevented.
- The browser build (`web/app`) still uses the rules alone. The second and third readings run in the Node gate only.

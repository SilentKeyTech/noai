# The leak rate

How often does the redactor miss? Until now the answer was a list of tests that each prove one case. `npm run redteam` gives a number: it generates adversarial documents whose private values are known, runs them through `redact()` from `src/redact.ts`, and reports what got through and what was hidden that should not have been.

The harness is `scripts/redteam.ts`. It changes nothing in `src/`. What it finds is listed at the end of this page, with a reproduction for each.

## What is measured

Each case is one generated document with ground truth: every private value planted in it, its kind and its exact position, and every decoy, a value that looks private and is not. The document goes through `redact()` on its own, as a `redact_text` call or a gateway message would. The redacted text is then lined up with the input, placeholder by placeholder, so the harness knows exactly which input spans were replaced.

- A **leak** is a planted private value that survives, whole, or in part when the surviving part is four or more characters that are not a common word (a family name, four digits of a number, the local part of an email). Particles such as bin and al, the words street or hospital, a public mail domain, the armour lines of a key: those surviving on their own are not counted.
- An **over-hide** is a decoy that was replaced, in whole or in part.
- The **leak rate** is leaks over planted values. The **over-hide rate** is over-hides over decoys.

What is planted:

- Names across cultures: Arabic in Latin transliteration (spelling variants, Al-, El-, al-, bin, bint, ibn, Abou, Bou), Arabic script (with ال, بن, بنت, آل, and the clitics و ب ل ف ك attached), Levantine, Gulf, South Asian, East Asian (given name first and family name first), Western (hyphenated and compound names, de la, van der), African. Each in several positions: sentence start, mid sentence, possessive, plural of the family name, lists, headers, bullet points, email signatures, with and without a title or relation word. A separate generator plants given names that are not on the redactor's list with no cue at all, which the README documents as a limit.
- Names the vault already knows, passed as the `people` option: written bare, in lower case, by one part, split by a zero width character, with an Arabic clitic.
- Phones from about twenty countries in their local and international writings, IBANs from twenty countries that pass mod 97 (grouped, compact, lower case, mixed case), Luhn-valid cards (Visa, Mastercard, Amex, Discover, JCB), Saudi IDs and Iqamas, Emirates IDs, passport numbers, record numbers under English and Arabic labels, dates of birth in nine writings including Hijri, emails with plus tags and internationalised domains, API keys with common prefixes, JWTs, PEM blocks, Slack webhook URLs, labelled passwords and PINs in English and Arabic, addresses, hospitals, medical terms, companies with a legal form.
- Obfuscation on top of a value: zero width characters, soft hyphens, bidi controls, full width and Arabic-Indic digits, en and em dashes, dots and spaces inside numbers, lower and mixed case IBANs, Cyrillic homoglyphs, no-break spaces, a line break inside the value.
- Placement: JSON, CSV rows, Markdown tables, quoted replies, URLs and query strings (percent encoded), code blocks and `.env` files, WhatsApp export lines, text as a PDF reader returns it (hard wraps, words hyphenated at the margin).
- Whole documents mixing kinds: letters, chat transcripts, invoices, medical notes.

Decoys: places named after people (King Fahd Road, Al Khobar), brands and organisations, capitalised common words that are also names (Will, Grace, Mark), ordinary dates, amounts, times, versions, order and invoice numbers, public constants, hashes and UUIDs, IBAN-shaped strings that fail mod 97, 16 digit numbers that fail Luhn, and `example.com` addresses.

## How to run it

```bash
npm run redteam                                   # 2000 cases, fixed seed
npm run redteam -- --cases 5000 --verbose         # more cases, and the worst 20 examples
npm run redteam -- --seed 7 --json redteam.json   # another seed, full report as JSON
npm run redteam -- --max-leak 0.15 --max-overhide 0.09   # exit 1 when over a ceiling
```

The seed fixes the documents, so two runs with the same seed give the same numbers on any machine. Case `i` has its own stream of randomness, so `--cases 500` is the first 500 of `--cases 2000`.

CI (`.github/workflows/test.yml`) runs 5000 cases after the tests with the ceilings below and keeps `redteam.json` as an artifact of every run.

## How to read the report

Three tables, then the worst examples with `--verbose`, then two fixed lines.

- **kind**: one row per kind of planted value (PERSON, PHONE, IBAN...). `spans` is how many were planted, `leaks` how many survived, `leak%` the rate.
- **decoy**: one row per kind of decoy. `decoys` planted, `overhides` replaced.
- **generator**: one row per generator, with `docs` (cases), the planted values in those cases and their leaks, the decoys and their over-hides. This is where to look first: a high rate on `placement-csv` or `api-keys` names a shape of text, not a kind.
- **worst examples**: full leaks of the most sensitive kinds first (keys and passwords, then cards, IBANs, IDs, dates of birth, record numbers, emails, phones, addresses, names), one example per value, with the input and the output around it.
- The last two lines are for machines:

```text
leak_rate 0.118468 1036/8745
overhide_rate 0.060433 243/4021
```

The JSON written with `--json` has the same tallies as objects, plus up to 20 examples.

## Current numbers

Measured on `main` at d893844, which this harness does not change.

| run | planted | leaks | leak rate | decoys | over-hides | over-hide rate |
|---|---|---|---|---|---|---|
| default (seed 20261223, 2000 cases) | 8745 | 1036 | 11.85% | 4021 | 243 | 6.04% |
| CI (seed 20261223, 5000 cases) | 22058 | 2575 | 11.67% | 10244 | 610 | 5.95% |
| seed 7, 2000 cases | 8837 | 1003 | 11.35% | 4099 | 247 | 6.03% |

By kind, default run:

| kind | planted | leaks | leak rate |
|---|---|---|---|
| PERSON | 3601 | 498 | 13.83% |
| DOB | 398 | 225 | 56.53% |
| SECRET | 518 | 140 | 27.03% |
| EMAIL | 850 | 59 | 6.94% |
| IBAN | 527 | 44 | 8.35% |
| ADDRESS | 319 | 30 | 9.40% |
| FACILITY | 135 | 14 | 10.37% |
| MEDICAL | 245 | 14 | 5.71% |
| PHONE | 977 | 12 | 1.23% |
| CARD, COMPANY, ID, PASSPORT, RECORD | 1175 | 0 | 0.00% |

Two things carry most of the leaks. Dates of birth leak when nothing says they are one: a `dob` column in a CSV or a `"dob"` key in JSON is not a cue, and that is 188 of the 225 DOB leaks. Given names that are not on the list leak when nothing points at them: the `names-unlisted-nocue` generator alone is 120 of the 498 PERSON leaks, and the README already states this limit. The rest of the PERSON leaks are the gaps listed below.

Over-hiding has one main cause: a run of eight or more digits reads as a phone number, so order numbers like `ORD-2026-47935`, tracking numbers, the first group of a UUID and 16 digit references that fail Luhn are hidden as `[PHONE_n]`. That is 123 of the 243 over-hides. The `example.com` addresses are hidden too; the redactor does not treat that domain specially.

By generator, the highest rates: `names-unlisted-nocue` 73% (documented limit), `placement-code` 28%, `placement-pdf` 25%, `placement-csv` 22% (almost all DOB), `placement-json` 21%, `placement-urls` 21%, `api-keys` 43% (unknown prefixes, see below), `names-arabic-script` 39% (آل and family names without ال, see below). The lowest: `cards`, `phones`, `ids`, `records` at 0%, `ibans` 1%, `doc-invoice` 1%, `placement-markdown` 2%.

## Ceilings

- Leak rate: **0.15**. Measured 0.1185 (default) and 0.1167 (CI run).
- Over-hide rate: **0.09**. Measured 0.0604 and 0.0595.

The same ceilings are in `test/redteam.test.ts`, which runs 500 cases in process in well under a second, and in the CI step, which runs 5000. The headroom is for a change that moves a rate by a point or two without being a regression; a fix that closes gaps below should lower the ceilings with it.

The ceilings hold the current state. They are not a target. A leak rate of 12% means roughly one planted value in eight gets through in documents built to be hard, and the per generator table says where.

## Known gaps

Every redaction miss the harness found, ranked by what gets out. Each line has a minimal input and what `redact()` returns today. None of these is fixed in this change.

### High: keys and passwords

1. **A label in quotes.** JSON and similar formats put a quote between the label and the colon, and the password rules need the colon right after the label.
   `"password": "hunter2"` stays as written. Same for `"pwd"`, `"api_key"`, `"secret"`, `"token"`, and `"dob": "12/03/1985"`.
2. **A label with a prefix joined by an underscore.** `.env` files and shell exports.
   `DB_PASSWORD=hunter2` and `AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY` stay as written. `API_KEY=...` works, because nothing precedes the cue.
3. **A bearer token with no known prefix.** `Authorization: Bearer glpat-` followed by the twenty characters of a GitLab token stays as written, and so does any other bearer value without a known prefix. With a known prefix (`sk_live_...`) it is hidden.
4. **Bare labels.** `token:`, `secret:`, `pass:` and `door code is` are not cues. `Secret: Jeddah_77`, `pass: Sunshine2026!`, `token: Zx9mQ2pL7vR4tY8wK1nB` and `the door code is 482193` stay as written. (`password:`, `pwd:`, `api key:`, `PIN` and `OTP` work.)
5. **Key prefixes not on the list.** `hf_` (Hugging Face), `npm_`, `glpat-` (GitLab), `SG.` (SendGrid), `dop_v1_` (DigitalOcean) and Slack webhook URLs (`https://hooks.slack.com/services/T.../B.../...`) stay as written unless a label points at them. 39 of 90 planted keys in `api-keys` leaked, all of these families.
6. **A labelled secret in a query string takes the rest of the URL.** `?user=a@b.com&pwd=Secret123&page=2` becomes `?user=[EMAIL_1]&pwd=[SECRET_1]`: the secret is hidden, and so is `&page=2`. Over-hiding, not a leak, but the model loses the URL.

### Medium: money and identity

7. **An IBAN broken by a line break**, as a PDF or a hard wrapped mail does. `IBAN SA03 8000 0000 6080\n1016 7519` becomes `IBAN [IBAN_1]\n[PHONE_1]`: the first line is taken as a shorter IBAN, the second as a phone, and the two placeholders no longer name one account. With the break earlier in the number the first part survives as written.
8. **An IBAN with dashes or dots between groups.** `SA03-8000-0000-6080-1016-7519` becomes `SA03-[PHONE_1]` and `SA03.8000.0000.6080.1016.7519` becomes `SA03.[PHONE_1]`: hidden as a phone, with the country and check digits readable, and typed dashes (`KW68‐MAZF−YG7O−O17G–8J0M−FT1J—VV7T–2Q`) leave the whole IBAN as written.
9. **A grouped IBAN right after an IBAN-shaped string that fails its check.** `ref lb22 8677 2ahb 469w imu4 t6p0 yj2k IBAN LB14 5332 46BB 1LVZ Z1TK M1K5 LBPX` stays entirely as written: the failed match swallows the first group of the real IBAN, and what is left does not look like one.
10. **A phone after a percent encoded plus.** `?phone=%2B966551234567` stays as written: the letter B before the digits stops the phone rule.
11. **An email with `%40` for `@`, or split before the `@`.** `email=sami.haddad%40gmail.com` and `sami.haddad\n@gmail.com` keep `haddad` and the domain readable (the given name is hidden as a person).
12. **An internationalised email.** `jürgen.müller@exämple.de` and `أحمد@مثال.السعودية` stay as written; the email rule is ASCII only.
13. **A date of birth with nothing pointing at it.** `name,dob\nSami Haddad,12/03/1985` keeps the date. The DOB rule needs a cue word, and a column header or a JSON key is not one.
14. **A Hijri month of two words.** `DOB: 12 Rabi al-Awwal 1405` and `born 22 Dhu al-Hijjah 1410` stay as written; `1 Shaban 1405` is hidden.

### Medium: names

15. **A lower case al- family name.** `Reem al-Rashid called` becomes `[PERSON_1] al-Rashid called`. News agencies and many people write it this way.
16. **An Arabic family name without ال.** `سامي حداد اتصل` becomes `[PERSON_1] حداد اتصل`. Most Levantine family names (حداد، خوري، نصار، كرم، عون) have no article.
17. **آل in Gulf family names.** `محمد آل ثاني اتصل` becomes `[PERSON_1] آل ثاني اتصل`.
18. **A hyphenated given name.** `Jean-Pierre Dubois called` stays as written: neither half is matched. With a cue (`my brother Jean-Pierre Dubois`) it is hidden.
19. **A compound family name with lower case particles.** `Jacob de la Cruz called` becomes `[PERSON_1] de la Cruz called`; `Lauren van der Berg` likewise. `de` and `van` are join words, but the next word must be capitalised, and `la` and `der` are not.
20. **A name broken by a line break or hyphenated at the margin.** `Saud\nZahrani` becomes `[PERSON_1]\nZahrani`; `No-\nura Juhani` stays as written. PDF text does both.
21. **The plural of a family name.** `Sami Haddad invited us. The Haddads are coming.` keeps `Haddads`.
22. **A homoglyph in a name.** `Sаmi Haddad called` with a Cyrillic а stays as written, family name included.
23. **Common Levantine given names not on the list.** Carla, Lara, Rita, Maya, Nadine, Joelle, Christelle are not on the given name list, so `Carla Khoury called` stays as written. With a title it is hidden. This is the documented limit; the names are listed here because they are common in the region the product serves.

### Low: addresses, facilities, medical terms

24. **Street words not on the list.** `419 Park Place, Leeds`, `15 Rue Gouraud, Achrafieh` and `742 Evergreen Terrace` stay as written. The street rule knows Street, Road, Avenue, Boulevard, Lane, Drive and Way.
25. **A district after a unit number.** `deliver to Villa 46, Hittin District` becomes `deliver to [ADDRESS_1], Hittin District`.
26. **A facility that does not end in a listed word, or has a lower case particle.** `Johns Hopkins Aramco Healthcare` stays as written; `Hotel Dieu de France Hospital` becomes `Hotel Dieu de [FACILITY_1]`; `مستشفى دلة` stays as written because the word after مستشفى does not start with ال.
27. **A qualifier before a listed condition.** `breast cancer` becomes `breast [MEDICAL_1]`. Terms not on the list (COVID-19, appendicitis, fibromyalgia, glioblastoma, pregabalin) are sent as written, as the README says.

## Over-hiding found

- **Numbers with a year and a dash.** `ORD-2026-47935` becomes `ORD-[PHONE_1]`, `INVOICE INV-2026-3447` becomes `INVOICE INV-[PHONE_1]`. Any eight or more digits with dashes or spaces inside is a phone.
- **Long references.** `tracking 7890123456` becomes `tracking [PHONE_1]`; the UUID `20658107-c4d0-4848-8807-cb3893c69b82` becomes `[PHONE_1]-c4d0-[PHONE_2]-cb3893c69b82`; a 16 digit number that fails Luhn (`4111 1111 1111 1112`) and a lower case IBAN-shaped string that fails mod 97 are hidden as phones.
- **A date line before "Dear Dr".** `12/03/2026\n\nDear Dr Rita Tannous,` becomes `12/03/[ADDRESS_1],`: Dr reads as Drive, so the year, the salutation and the name are one street address. The name is hidden either way; the year and `Dear` are lost, and the model is told it is an address.
- **The street rule reads into the next line.** `Office: 765 Hamra Street\nNear Sheikh Zayed Road.` becomes `Office: [ADDRESS_1]Road.`: up to three capitalised words after the street word are taken, across the line break.
- **A name takes the capitalised words after it when there is no punctuation.** `Ms. Sandra Nielsen Set UTF-8.` becomes `Ms. [PERSON_1]-8.`
- **`example.com` addresses** are hidden like any email. Whether that is wrong is a choice; the harness counts it so the choice is visible.

## What the harness does not cover

- It runs `redact()` on one document at a time. The vault path, where the whole vault's names are collected first, is only sampled by `names-known-vault`.
- It plants values; it does not judge the model's answer or the rehydrated reply.
- Scanned PDFs and images: the product does not read them, so neither does this.
- A planted value is counted once. The harness does not weigh a leaked card against a leaked plural family name beyond the order of the worst examples.
- Generated text is not real text. The rates say how the rules behave on these shapes, not how often a real note trips them.

# NOAI+ for admins: policy, routing and exports

This page is for the person who runs the company gateway. It covers what you can set per person, how a request is routed, what you can export, and every environment variable. The basics (starting the gateway, adding people, the receipts page) are in the README under "NOAI+: the company gateway".

Everything here is enforced on the machine that runs the gateway, before a byte leaves it. A refused request sends nothing and writes no receipt. Every setting applies on the person's next call; nothing needs a restart.

## What the gateway does to a call

1. Checks the token, and whether the person is paused or limited to other models.
2. Hides private values in every message and counts what it hid, by kind: `EMAIL`, `PHONE`, `PERSON`, `ID`, `PASSPORT`, `DOB`, `ADDRESS`, `IBAN`, `CARD`, `MEDICAL`, `SECRET`, `IP`, `RECORD`, `COMPANY`, `FACILITY`.
3. Refuses if any hidden kind is on the person's blocked list.
4. Decides the route: local or cloud (below).
5. Refuses if the body is over the byte ceiling, or over the person's daily limit.
6. Sends, signs and chains a receipt, and notes an alert if the body was over the person's alert threshold.
7. Puts the real values back in the answer, all of them, none, or only the kinds the person may see.

## Policy per person

Set with `npm run staff -- set <name> ...` on the gateway machine, or on the receipts page (People and what they may do, the Policy column). Anyone with no setting has no limit, exactly as before. People listed in `NOAI_GATEWAY_TOKENS` have no record, so no limits apply to them; use `npm run staff` for anyone who should be limited.

| Setting | Flag | What it does |
|---|---|---|
| Daily limit | `--daily-bytes N`, `--no-daily-limit` | Most bytes this person may send in one UTC day, counted from the receipts. A request that would go past the limit is refused with 429 and nothing is sent. A request that lands exactly on the limit goes. The count starts again at midnight UTC. Failed and timed-out calls count, because the bytes left. |
| Blocked kinds | `--block-kinds A,B`, `--block-none` | If the request holds a value of any listed kind, it is refused with 403 before anything is sent. |
| Reveal kinds | `--reveal-kinds A,B`, `--reveal-none` | For a person who sees placeholders only (`--hide-real`): the kinds that are still put back in the answer. Every other kind stays a placeholder. Setting a reveal list also hides the rest, unless `--show-real` is given on the same line. With `--show-real`, the list has no effect. |
| Alert | `--alert-above N`, `--no-alert` | A request bigger than N bytes still goes. A line is added to `alerts.jsonl` in the gateway's data folder: who, when, how many bytes, how many values of each kind were hidden, the receipt id. Never any text. |
| Local only | `--local-only`, `--any-route` | Every request of this person goes to the local upstream, whatever it holds. If no local upstream is configured, the request is refused with 503 and nothing is sent. |

The byte counts are of the redacted body as it leaves, which is what the receipt records. A short question is a few hundred bytes with the placeholder note; a long chat history is tens of thousands.

Examples:

```bash
npm run staff -- set amal --daily-bytes 2000000            # about 2 MB a day
npm run staff -- set amal --block-kinds MEDICAL,IBAN,CARD   # never sends health or payment data
npm run staff -- set amal --reveal-kinds PERSON,EMAIL       # sees names and emails back, nothing else
npm run staff -- set amal --alert-above 100000              # a note when a request is over 100 kB
npm run staff -- set amal --local-only                      # everything stays on the local model
npm run staff -- set amal --no-daily-limit --block-none --no-alert --any-route --reveal-none --show-real
npm run staff -- list
```

Kinds are not case-sensitive on the command line. Something that is not a kind (a word with spaces, say) is refused. Flags that contradict each other (`--pause --resume`, `--local-only --any-route`) are refused.

Two requests from one person sent at the very same moment are both counted against the daily limit while they are under way, so they cannot both squeeze under it.

## Routing by sensitivity

A company that runs a model of its own (Ollama, vLLM, LM Studio, anything OpenAI-compatible) can keep the most sensitive requests on its own network and send the rest to the cloud.

```bash
NOAI_GATEWAY_LOCAL_UPSTREAM=http://10.0.0.5:11434/v1   # the local server's OpenAI-compatible base URL
NOAI_GATEWAY_LOCAL_KEY=                                 # optional; many local servers need none
NOAI_GATEWAY_LOCAL_MODEL=llama3.1:70b                   # the model to ask there; defaults to NOAI_MODEL
NOAI_GATEWAY_LOCAL_KINDS=MEDICAL,SECRET,IBAN,CARD,ID    # the default; set your own list to replace it
```

With a local upstream set:

- A request whose hidden values include any kind in `NOAI_GATEWAY_LOCAL_KINDS` goes to the local upstream, under the local model. The client's `model` is ignored for that request.
- Every request of a person marked `--local-only` goes there too.
- Everything else goes to the cloud upstream as before.
- Values are hidden on both routes. The local model sees placeholders too.
- The fallback upstream is never used for a request routed local. If the local upstream is down, the request fails with 502 and nothing goes anywhere else. That is the point: a request that must stay inside does.
- The receipt says which route the request took: `route: "local"` or `route: "cloud"`. Receipts from before this field have none, and all went to the cloud. The last stream event and the JSON answer carry `noai.route` too. The receipts page shows a `local` chip on those calls.

Without `NOAI_GATEWAY_LOCAL_UPSTREAM`, nothing changes: every request goes to the cloud, and `--local-only` refuses.

## Exports

Three read-only exports of the record, each derived from `receipts.jsonl`, `ledger.jsonl` and `alerts.jsonl` and nothing else. Those files hold hashes, counts, names of staff and models, and times; they hold no text of any request or answer, so the exports cannot either. Nothing is written except the file you ask for.

```bash
npm run staff -- export jsonl  [--from 2026-12-01] [--to 2026-12-31] [--person amal] [--out receipts.jsonl]
npm run staff -- export syslog [--from ...] [--to ...] [--person ...] [--out gateway.log]
npm run staff -- export report [--from ...] [--to ...] [--person ...] [--controller "Acme Trading LLC"] [--out report.md]
```

Without `--out`, the export goes to stdout. Dates are UTC days, inclusive at both ends. On the receipts page, the Exports section offers the same three files as downloads, with the same filters.

**jsonl**: one JSON object per line, in time order. A receipt line is `{"type":"receipt","seq":12,"entryHash":"...","receipt":{...},"signature":"..."}`: the signed receipt exactly as the record holds it, with its place in the chain. An alert line is `{"type":"alert","at":...,"client":...,"receiptId":...,"payloadBytes":...,"alertAbove":...,"redactions":{...},"model":...,"route":...}`. Each line stands alone, so a SIEM can take the file as a stream.

**syslog**: one RFC 5424 line per receipt and per alert, for a SIEM. Facility local0. An answered call is informational (`<134>`), a call that left but failed is a warning (`<132>`), an alert is a notice (`<133>`). The structured data block `[noai@32473 ...]` carries receiptId, seq, client, model, endpoint, route, bytes, payloadHash, outcome, fellBack, hidden (total values hidden) and one `kind.X="n"` per kind. The message after it says the same in words.

```
<134>1 2026-12-23T09:14:02.511Z gw01 noai-gateway - disclosure [noai@32473 receiptId="..." seq="12" client="amal" model="llama3.1:70b" endpoint="10.0.0.5:11434" route="local" bytes="1843" payloadHash="..." outcome="answered" fellBack="false" hidden="2" kind.IBAN="1" kind.PERSON="1"] amal sent 1843 bytes to llama3.1:70b at 10.0.0.5:11434 (local), 2 value(s) hidden, answered
```

**report**: a processing report in Markdown, in the vocabulary of the Saudi Personal Data Protection Law: controller, processing activity, processors (the models and hosts asked), period, counts (requests, failures, bytes, routes, fallbacks, people, alerts), categories of personal data by redaction kind with how many values were hidden and in how many requests, which of those are sensitive data under the law (health information), a retention statement, and whether the hash chain verifies. The controller's name comes from `--controller` or `NOAI_CONTROLLER`. The chain is always verified over the whole record, whatever the filter, because a filtered chain cannot be verified.

The report says what the gateway did. It does not make a company compliant, and it says so: free text the gateway does not recognise as a kind is sent as written.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `NOAI_GATEWAY_UPSTREAM` | Nebius Token Factory | Cloud upstream base URL |
| `NOAI_GATEWAY_KEY` | `NEBIUS_API_KEY` | Cloud upstream key, or `aws-role` |
| `NOAI_GATEWAY_MAX_PAYLOAD` | `200000` | Byte ceiling on any one body |
| `NOAI_GATEWAY_TIMEOUT_MS` | `120000` | How long an upstream gets |
| `NOAI_GATEWAY_FALLBACK_UPSTREAM`, `_KEY`, `_MODEL`, `_AFTER_MS` | unset | Second cloud upstream, tried once when the main one fails. Never used on the local route. |
| `NOAI_GATEWAY_LOCAL_UPSTREAM` | unset | Local upstream base URL. Unset, there is no local route. |
| `NOAI_GATEWAY_LOCAL_KEY` | empty | Key for the local upstream, if it wants one |
| `NOAI_GATEWAY_LOCAL_MODEL` | `NOAI_MODEL` | Model asked on the local route |
| `NOAI_GATEWAY_LOCAL_KINDS` | `MEDICAL,SECRET,IBAN,CARD,ID` | Kinds that send a request local |
| `NOAI_CONTROLLER` | unset | The controller named in the processing report |
| `NOAI_HOME` | `.noai` | Where staff.json, receipts.jsonl, ledger.jsonl and alerts.jsonl live |

## Files

| File | Written by | Holds |
|---|---|---|
| `staff.json` | `npm run staff`, the receipts page | Names, roles, token and password hashes, access and policy. No tokens. |
| `receipts.jsonl` | every call that sent bytes | Signed receipts: hashes, counts, who, model, route. No text. |
| `ledger.jsonl` | every call that sent bytes | The hash chain over the receipts. |
| `alerts.jsonl` | a call over someone's alert threshold | Who, when, bytes, kind counts, receipt id. No text. |

Tests: `test/policy.test.ts` (every rule above, with fake upstreams and an injected clock) and `test/exports.test.ts` (the three exports, their shape, and that no export carries a word of a request).

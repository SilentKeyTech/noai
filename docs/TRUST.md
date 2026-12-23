# The trust chain, in plain words

NOAI makes a claim: your private details never reach the model, and you can prove what left your device. This page says exactly what is proven, by whom, and what is not. Everything here can be checked by someone who is not you, with public keys and the two log files, and without asking NOAI, Silent Key or the relay for anything.

## Four links

A disclosure passes through four hands. Each one leaves a signed trace, or none.

| Link | Who signs | What it says | Where it is kept |
|---|---|---|---|
| Receipt | your device key | these exact bytes left, to this host, for this model, at this time, and this exact answer came back | `receipts.jsonl` |
| Chain | your device key, through hashes | these receipts, in this order, and nothing was edited, removed from the middle or reordered | `ledger.jsonl` |
| Relay signature | the relay's key | the relay forwarded a request with this hash and handed back an answer with this hash at this time | on the receipt, as `relay` |
| Anchor | your device key, then git or a time stamping authority | the chain had this head, at this entry, by this time | `anchors.jsonl`, plus a commit or a token |

### What the device signs

Every call that leaves the device gets a receipt (`src/types.ts`, `DisclosureReceipt`). It holds the sha256 of the exact request body, how many bytes, which passages by note and chunk hash, how many values of each kind were replaced, the sha256 of the answer as received, the model and the host, the time, and the device's public key. The device signs the canonical JSON of that receipt with Ed25519 (`src/ledger.ts`, `signDisclosure`). The receipt never holds the text that left: only its hash. The text itself is sealed in the vault for the owner alone.

Each receipt is then linked into a chain (`ledger.jsonl`). Entry *n* holds the hash of entry *n-1* and its own hash over its fields. Editing any receipt, deleting one from the middle, or swapping two breaks the chain at a named entry.

### What the relay signs

In the browser, the request goes through a relay (`relay/core.mjs`) because a browser cannot hold the provider's API key. The relay checks that the body is a NOAI disclosure and nothing else, forwards the exact bytes, and hands back the exact answer. When it has a signing key, it also countersigns every answer it forwards:

- the signed bytes are the UTF-8 of three lines: the sha256 of the request body it forwarded, the sha256 of the response body it handed back, and the time, ISO 8601
- the signature is Ed25519, in the response header `x-noai-relay-signature` (base64url)
- the relay's public key is in `x-noai-relay-key`, as SubjectPublicKeyInfo DER, base64url, the same form a device key takes on a receipt
- the time is in `x-noai-relay-at`

The device checks the signature before it trusts the answer (`src/gate.ts` and `web/app/lib/gate.js`). An answer whose signature fails is refused, and the disclosure is still receipted, marked unanswered. An answer whose signature holds is receipted with the three values as the `relay` field. Since the two hashes the relay signed are already on the receipt (`payloadHash` and `responseHash`), the relay's signature can be checked later from the receipt alone, with the relay's public key and nothing else (`src/relay-signature.ts`).

The relay's signature says: a party holding this key saw a request with this hash and returned an answer with this hash at this time. Paired with the device's signature over the same two hashes, two different keys now vouch for the same bytes.

### What an anchor proves

The chain catches edits, gaps and reorders in the middle. It cannot catch a cut at the end: whoever can write both files can drop the newest lines of each and leave a shorter chain that still verifies. A checkpoint (`noai checkpoint`) closes that gap when it is kept somewhere the device cannot write.

An anchor is a checkpoint written to be published. `noai anchor` appends one line to `anchors.jsonl`: the number and hash of the chain's last entry, the time, the device's public key, and the device's checkpoint signature over those. Then `scripts/anchor-publish.ts` puts the line on record outside the device:

- **git**: appends the line to `noai-anchors/<device key>.jsonl` in a repository you name and commits it with a fixed message (`noai anchor <entry> <hash>`). Push the commit anywhere. The commit hash, and the date the host recorded for it, say the chain had this head by then.
- **RFC 3161**: sends the sha256 of the line to a time stamping authority and keeps the signed token it returns. The token says the authority saw that hash at that time. Only the hash leaves; the line itself holds no disclosed text anyway.

`noai verify` reads `anchors.jsonl` and, for each anchor, checks the device signature and whether the chain as it stands still holds the anchored entry at its number. It says REACHED, or BROKEN when the chain is shorter than the anchor or the entry at that number is another one. It lists the commit or token on record for each anchor.

An anchor proves the chain existed in this state by a certain time. It does not prove the receipts in it are true; that is what the signatures are for.

## How an outsider checks a receipt

Needed: `receipts.jsonl`, `ledger.jsonl`, and the owner's device key fingerprint, which `noai init` printed and the owner can read you. Nothing else: no vault, no account, no network.

1. Run `noai verify` (or `npm run noai -- verify`) with `NOAI_HOME` pointing at a folder that holds the two files. It walks the chain from the first entry, checks every signature, every link, and that each receipt matches its entry.
2. Check the signer. A valid chain proves nothing was edited; it does not prove who wrote it. `npm run vault -- verify --expect <fingerprint>` refuses a chain signed by another key.
3. For a receipt with a `relay` field, the same `noai verify` run rebuilds the three signed lines from `payloadHash`, `responseHash` and `relay.at` and checks `relay.signature` with `relay.key`. It reports how many receipts were countersigned and whether every signature holds. Compare `relay.key` with the key the relay operator publishes; a signature by some other key proves only that some other key signed.
4. If the owner gives you the redacted text that left for one receipt (the vault keeps it), its sha256 must equal `payloadHash`. The MCP tool `verify_receipt` does this check given the text.

Every step uses only Ed25519 verification, sha256 and canonical JSON (keys sorted, no whitespace). A reader who distrusts NOAI's code can do them with any library: `src/ledger.ts` and `src/relay-signature.ts` are short and say the exact bytes signed.

## How an outsider checks an anchor

Needed: the anchor line (from `anchors.jsonl`, from the git repository, or read out to you) and the chain.

1. Rebuild the checkpoint the anchor stands for: `{ version: 1, kind: "noai.checkpoint", length: seq + 1, head: entryHash, at, signer: publicKey }`, in canonical JSON, and check `signature` with `publicKey`. `noai verify` does this.
2. Look at entry `seq` of `ledger.jsonl`. Its `entryHash` must equal the anchor's. If it does, every entry up to there is the chain the anchor saw, and anything after was written later.
3. For a git proof: `git show <commit>` in the repository shows the line and the commit date. The line's sha256 must equal `anchor sha256` in the commit message.
4. For an RFC 3161 proof: the token is base64 DER in `anchors.jsonl`. `openssl ts -reply -in <token> -token_in -text` shows the hashed message and the time. The hashed message must equal the sha256 of the anchor line. The authority's own signature on the token is checked with that authority's certificate, as for any time stamp; NOAI keeps the token and does not check that signature itself.

## What is not proven

Stated plainly, because a trust page that only lists proofs is a brochure.

- **The provider.** A receipt is your device's word about what left it and what came back. It cannot say what the provider did with the request once it arrived.
- **The relay's code.** The relay's signature proves that the holder of the relay key saw these bytes. It does not prove which program was running. A different binary holding the same key would sign the same way. What you can check is the published source (`relay/core.mjs`), the tests that hold it to forwarding exact bytes and logging nothing, and the deploy manifest (below) for the files the site serves. The relay itself is a function, not a served file, so the manifest does not cover it.
- **The relay key.** A key is only as meaningful as its publication. If the operator has not published the relay's public key somewhere you trust, a valid relay signature proves only that some key signed.
- **Anchors prove time, not truth.** A git commit or a time stamp proves the anchor line existed by a certain time. It does not prove the chain behind it is honest; the signatures do that. An anchor of a chain that was already cut vouches for the cut chain.
- **Time.** The times on receipts and anchors are the device's clock. The relay's time is the relay's clock. Only an RFC 3161 token, or a git host's recorded date, is a third party's clock.
- **The same user, the same machine.** Receipts and anchors are signed by a key that lives in the vault. Someone with the passphrase can sign anything. Checkpoints and anchors kept elsewhere limit what they can hide afterwards; they do not stop a new, false chain from being started.

## Checking a deploy

`npm run verify-deploy` builds the site and the extension into a temporary folder and prints a manifest: the sha256 of every file, in the format `sha256sum -c` reads. The build is reproducible (`scripts/reproducible.ts`): no time or machine name goes into any file, directories are read in one order, and every output has the same fixed modification time. So the manifest of a commit is one fixed thing.

- `npm run verify-deploy -- --out manifest.txt` writes it.
- `npm run verify-deploy -- --against <file or URL>` compares with a manifest kept or published elsewhere.
- `npm run verify-deploy -- --site https://noai-silentkey.netlify.app` fetches every built file from the running site and compares hashes.

The published site includes the embedding model when the owner ran `npm run model` before building. Build with the model fetched for a full match; without it, the model files are reported as missing here.

## Setting NOAI_RELAY_SIGNING_KEY

The relay signs when `NOAI_RELAY_SIGNING_KEY` is set in its environment (the Netlify site's environment, `.env` for `npm run web`, or the container's). Without it, no header is added and nothing else changes. The value is base64 (standard or URL alphabet, padding optional) of one of:

- the PKCS8 DER of an Ed25519 private key (48 bytes), which is what OpenSSL writes:

  ```bash
  openssl genpkey -algorithm ed25519 -outform DER | base64 -w0
  ```

- the raw 32 byte seed of the key.

Keep the value out of the repository, like `NEBIUS_API_KEY`. To publish the public key, start the relay once and read `x-noai-relay-key` from any answer, or derive it: `openssl pkey -in key.der -inform DER -pubout -outform DER | base64` gives the same SubjectPublicKeyInfo bytes in standard base64. Publish it where people can find it and where you cannot quietly change it; an anchor repository is one place. A relay with a key it cannot read answers 503 and forwards nothing.

## Where the tests are

- relay signing, device check, refusal, verify count, old receipts unchanged: `test/relay-signature.test.ts`
- anchors, both publishers, verify's anchor report: `test/anchor.test.ts`
- builds reproducible, manifest comparison, site comparison: `test/reproducible.test.ts`
- the relay forwards only NOAI disclosures and logs nothing: `test/relay.test.ts`
- chain, checkpoints, truncation: `test/ledger.test.ts`, `test/checkpoint.test.ts`

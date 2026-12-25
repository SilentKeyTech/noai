# Security policy

NOAI stands between people's private data and AI models, so a weakness here matters. Thank you for looking.

## Reporting a vulnerability

Please report it privately, not in a public issue or pull request:

**[Report a vulnerability](https://github.com/SilentKeyTech/noai/security/advisories/new)** (GitHub's private form)

Tell us what you found, the version or commit, and the steps to see it. Use made-up data only. Never send us real personal data, keys or passwords, even as an example.

## What happens next

- We confirm we have it within 3 working days.
- We tell you whether we can reproduce it, and what we plan to do, within 10 working days.
- We agree with you when the details are published, and credit you by name if you want that.

There is no bug bounty.

## What counts

- Private data reaching a model, a log or another person when NOAI should have hidden it.
- Getting past the gateway's sign in, a person's access limits or an admin check.
- Reading a vault, a sealed copy or a secret without the key.
- A receipt or ledger that verifies after it was changed.

Names NOAI doesn't recognise, dates, amounts and unusual free text can go through as written. That is a stated limit in the README, but a pattern it should have caught is worth a report.

## Safe testing

Test on your own copy. Please don't test our hosted demo with heavy traffic, and don't try to reach other people's data. If you act in good faith and follow this page, we won't take legal action over your research.

## Supported versions

Fixes go into the `main` branch. NOAI has not had an independent security audit yet.

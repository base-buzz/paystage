# Seller index

<!-- seller-index:start -->
**13 sellers · 15 endpoints — add yours** — open a PR with one file in this directory.
<!-- seller-index:end -->

One Markdown file per seller, at `sellers/<host>.md`, in this repository. **Profiles are self-declared.**
This is not a ranking and not a second measured directory: [402board.com](https://402board.com/) measures sellers by
attributed settlements and keeps the ranking. No placement is paid for.

**An issue gets you listed on [402board.com](https://402board.com/); a pull request makes you a contributor here.**
If you can use git, open the PR — GitHub records your account as the commit's author, and a merged PR is a
contribution to this repository.

## Add yours

1. Add `sellers/<host>.md`, where `<host>` is your lowercase hostname (for example `api.example.com.md`).
2. Fill the frontmatter and list at least one endpoint that answers 402 to **GET** or **HEAD**.
3. Say `self-declared` in the body and link your measured seller page:
   `https://402board.com/seller/<your payTo, lower-cased>`.
4. Regenerate the index: `node bin/check-seller-index.mjs --write`.
5. Run the gate: `node bin/check-seller-index.mjs`.

## Profile format

```markdown
---
host: api.example.com
name: Example Data
category: data
website: https://example.com/
docs: https://example.com/docs
manifest: https://api.example.com/.well-known/x402
payTo: "0x…"
added: 2026-12-16
---

Self-declared seller profile; measured on [402board](https://402board.com/seller/0x…).

| Method | Path | Price |
| --- | --- | --- |
| GET | /v1/rates | 0.005 USDC per call |
```

- **Required:** `host`, `name`, `category`, `website`, `added`.
- **Optional:** `docs`, `manifest`, `payTo`. Leave one out, or write `unknown`, when you do not have it — the index
  never invents an address or a manifest.
- **`host`** must match the filename and be a lowercase hostname.
- **`category`** is a lowercase slug such as `data`, `search`, `security`, `weather`, `news` or `infrastructure`.
- **One file per host.** A second file for the same host is refused; edit the existing profile instead.

## The gate

`node bin/check-seller-index.mjs` checks the schema, the host format, duplicate hosts, endpoint paths, that
`sellers/INDEX.md`, `sellers/index.json` and the README count lines are current, and that **the host answers a
402**. It probes each listed endpoint with a read-only GET and then HEAD, with a five-second timeout. It never
signs a payment and never spends money.

A dead host, a non-x402 host, a malformed profile or a stale index is refused, with the reason printed. The
same check runs in CI, so a seller's one-file PR passes only when the host really answers a 402.

The probe is GET/HEAD only. If your endpoint answers only `POST`, list a GET or HEAD endpoint on the same host
that also returns 402, or it will not be admitted by this gate.

## What this is not

- **Not a paid placement.** No one can buy a position here.
- **Not a ranking.** Rows are alphabetical by host; [402board.com](https://402board.com/) ranks by attributed
  settlements and stays the measured board.
- **Not a second measured directory.** The probe is a liveness and x402 check, not a measurement of volume or
  quality.

## Seed

Seeded on 2026-12-16 from the 16 measured services in [`registry/services.json`](../registry/services.json), which
cover 14 hosts. Thirteen hosts (15 endpoints) are listed here. `api.paystage.xyz` is not seeded: its measured
endpoint is POST-only and answers 404 to GET/HEAD, so it does not meet this gate until a GET/HEAD 402 endpoint is
listed for it.

Regenerate this index with `node bin/check-seller-index.mjs --write`; the generated files are
[`INDEX.md`](INDEX.md) and [`index.json`](index.json).

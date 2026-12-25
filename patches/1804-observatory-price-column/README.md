# #1804 — the observatory page price is the price column, and an unsourced asset is never normalised (ops patch)

This is the #1804 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because `loop.items` stores the row with `repo = paystage` and the dispatcher created
`/work/.wt/paystage-1804`, while every file the row names lives in the ops repo. The lane cannot
write `/work/.wt/ops-run`, so the patch is the durable delivery (the same convention as
`patches/1701-lane-collect-mid-work/` and `patches/1167-backlog-filed-at/`).

## Provenance

| Fact | Value |
|---|---|
| Row | #1804, from the store (`backlog_rows` body), filed by R671, child R732 |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `30aeab062` (rebased 2026-12-25 from `549135f6`; the only drift was the `sweep-probe.mjs` import added by #1200, resolved by keeping both imports) |
| Patch | `patches/1804-observatory-price-column/ops-1804.patch` (`git format-patch` mbox over one commit) |
| Built in | a scratch clone under the lane's ignored `artefacts/` directory |
| Row state | `taken` by the dispatcher session; this lane session is not the claimant, so it cannot tick or release |

## Apply

```sh
git clone https://github.com/base-buzz/paystage-ops && cd paystage-ops
git checkout -b lane/1804-price-column-and-sourced-decimals origin/main
git am /work/.wt/paystage-1804/patches/1804-observatory-price-column/ops-1804.patch
node --test test/observatory-page.test.mjs test/page-vs-accept.test.mjs
node bin/check-page-vs-accept.mjs
```

The test and the guard read `docs/state/host-sweep-2026-12-19.json`, which is git-ignored and exists
only on the ops volume; copy it (and `docs/state/r647-page-vs-accept-2026-12-19.json`) in first, or the
test fails on a missing input rather than a wrong answer.

## What it fixes

1. **The price is the price column, not the earliest `$`.** The sweep flattened each endpoint row to
   text and took the first `$` after the path (`bin/lib/sweep-probe.mjs:171`). R671 re-read the 85
   page-higher hosts with that regex and 16 of 76 took a figure from the description:
   `polynews.news` "$500+ trades" → 500 against 0.001, `api.tickersfeed.net` "peg deviation from $1"
   → 1 against 0.001, `api.aislabs.ai` "$19/30d" → 19 against 0.005. The new
   `bin/lib/observatory-page.mjs` parses the table cells: the price is the price column (the figure
   in the cell before the networks cell), and each sweep row records `pagePriceSpan`
   (start/end/text/source) so the matched bytes are auditable. The fixture
   `test/fixtures/observatory-page/description-dollar.html` carries all three shapes, and its test
   proves the old regex still reads 500 from it while the new parser reads 0.001.
2. **Every asset's decimals is sourced, or the asset is un-normalised.**
   `bin/lib/asset-decimals.mjs` records a source per asset: an on-chain `decimals()` read with its RPC
   URL and date (56 assets read on 2026-12-22, `eth_call 0x313ce567` for ERC-20, the parsed SPL mint for
   Solana), a registry entry, or a file. An asset with none of those is reported in `unNormalised` and
   its USD is `null`; it is never divided at a guess. The old fallback ("unknown 0x asset → 6, anything
   else → 0") is gone. A test asserts every table entry carries `decimals`, a `source` kind, a URL and
   a read date, and that an unsourced asset normalises to `null` (never 0 or 6).
3. **World Chain USDC is 6.** `0x79A02482A880bCE3F13e09Da970dC34db4CD24D1` was in the map at 7; the
   contract answers `0x…06` (`eth_call 0x313ce567` on `480.rpc.thirdweb.com`, re-read 2026-12-22). The
   `api.exa.ai` accept that read 0.0001 now reads 0.001, and a test asserts no World Chain host shows
   an exact 10× pair.

## Re-derived counts (2026-12-19 sweep, sourced decimals)

| Figure | R647 (guessed units) | #1804 (sourced) |
|---|---|---|
| hosts with both | 4,432 | 4,430 |
| match | 4,005 | 4,004 |
| differ | 427 | 426 |
| page higher | 85 | 86 |
| page lower | 263 | 338 |
| page-zero | 106 | 106 |
| mixed | 79 | 2 |
| network-varying | 246 | 56 |

R647's record is kept as history and its 246 is still asserted where it is cited; the new record is
the sourced reading. The `networkVarying` figure counts hosts whose normalised accepts still differ;
an accept whose asset is unsourced keeps its atomic amount with `usd: null` and `decimals: null` and is
named in the field's `unNormalised` list, never converted to fit.

## Verification

Run in the scratch clone at ops `origin/main` `30aeab062` with the patch's commit applied:

- `node --test test/observatory-page.test.mjs test/page-vs-accept.test.mjs` → **15 pass, 0 fail**;
- `node bin/check-page-vs-accept.mjs` → **ok** (re-derives the record, the patch mirror and the preview counts);
- `node --check bin/lib/sweep-probe.mjs` → clean;
- the rest of the ops suite fails on this clone for pre-existing reasons (missing git-ignored state files, unbuilt local deps); those failures reproduce with the patch stashed.

## Notes

- The row's done-when says the network-varying count is 117. That number does not reproduce:
  R671's 246 → 117 was written as 246 − 129, but 121 of the 129 exact-10× hosts stop varying (129 → 8),
  so correcting only World Chain USDC on R647's map gives **125**. At fully sourced decimals with no
  guessed fallback over the same sweep it is **56** (123 if R647's map is still used wherever it covers
  an unsourced asset). The patch publishes the measured 56 rather than the remembered 117.
- The patch's own `patches/1705-page-vs-accept.patch` mirror and its preview were regenerated from the
  new record, so the two records cannot disagree.

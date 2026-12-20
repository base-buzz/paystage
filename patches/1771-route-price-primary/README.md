# #1771 — route-level `x-payment-info` is the atlas price; the unmatched transfers re-classed (ops patch)

This is the #1771 implementation for `base-buzz/paystage-ops`, carried as an applicable patch in the
paystage tree because the row is labelled `repo: paystage` in the store (`docs/rows/1771.md` line 7) and
the dispatcher created `/work/.wt/paystage-1771` — while every file the row names (`bin/lib/census-atlas.mjs`,
`bin/lib/dedicated-payee-attribution.mjs`, `bin/check-census-atlas.mjs`, `bin/harvest-route-price-gap.mjs`)
lives only in the ops repo. A paystage lane cannot write `/work/.wt/ops-run`, so the patch is the durable
delivery (same convention as `patches/1701-lane-collect-mid-work/` and the earlier ops-patch deliveries).

## Provenance

| Fact | Value |
|---|---|
| Row source | `/work/.wt/ops-run/docs/rows/1771.md` |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | `origin/main` `858ff9c9dc932fd3707d451c162aa88b5088e4d6` |
| Patch | `patches/1771-route-price-primary/1771-route-price-primary.patch` (`git format-patch` mbox) |
| Lane branch | `lane/1771-make-route-level-x-payment-info-the-primary` (paystage) |
| Row state | `taken` by `session-28aac3ad-ab10-46cc-be8d-d5236fffb0a8`; this lane is `session-da92f6cf-b569-4416-8d3c-d1b6066dbb18`, not registered in `loop.sessions` |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/1771-route-price-primary origin/main
git am /work/.wt/paystage-1771/patches/1771-route-price-primary/1771-route-price-primary.patch
TMPDIR=/tmp node --test bin/lib/route-price-set.test.mjs bin/lib/census-atlas.test.mjs bin/check-census-atlas.test.mjs test/route-price-reclass.test.mjs
TMPDIR=/tmp node bin/build-route-price-reclass.mjs --check
TMPDIR=/tmp node bin/check-live-402-agreement.mjs
```

Then propose the ops commit against #1771 (the row is currently labelled `paystage`; a lane cannot relabel it).

## What it does

1. **The atlas price field is the route `x-payment-info` set.** `bin/lib/route-price-set.mjs` is one reader
   shared by the atlas, the gap harvest and the re-class. `probeCensusHost` now writes `price` (route set),
   `priceSource: "x-payment-info"`, `priceSecondary` (the manifest list, kept), `priceSources` and `priceGap`
   (route minus manifest) on every row; `bin/check-census-atlas.mjs` refuses a row with a drifted gap or no
   secondary source, and `atlasPriceProblem` is the single rule.
2. **The blocksize 0.005/0.008 case shows as a route price.** `mcp.blocksize.info` `/v1/metal/{ticker}` is 0.005
   and `/v1/bidask/{pair}` min/max 0.002/0.008; its manifest is a bare `resources[]` list. The live 402s are
   `5000` and `8000` atomic USDC (re-read 2026-12-20), and `bin/lib/route-price-set.test.mjs` pins both.
3. **The re-class: 1,308 of 1,344 unmatched transfers (8.657 USDC) match a route price.** `bin/lib/route-price-reclass.mjs`
   derives it from the R618/R652 captures plus the 65-host route-price re-read, as its own record
   (`docs/research/r677-route-price-reclass-2026-12-20.json`) so the two earlier findings stay byte-for-byte
   unchanged. The 36-transfer residue (98.984 USDC) is labelled: 3 above every route price (agentfuel/fizzl 49/29/10),
   5 inside the range but equal to no published value (agentfuel/fizzl 5.180571/5, mekler 0.66, palmyr 0.000078),
   18 with no route price at their host, 11 below every route price; dust 0.043497.
4. **The live-402 agreement sample: 37 of 37 manifest-priceless hosts agree** (36 exact, 1 in-range; 40 sampled,
   3 answered no 402). `bin/harvest-live-402-agreement.mjs` writes it and `bin/check-live-402-agreement.mjs` guards it.

## What the live sample corrected

The first 30-host run found `cian-x402.netlify.app` charging 0.05 USDC while its document said `amount: "50000"`
read as USD 50,000. A top-level `x-payment-info.amount` is atomic micro-USDC (`onvexia.com` publishes
`{amount: "1000", decimals: 6, display: "$0.001"}` and its 402 charges `1000`). The reader now treats a top-level
amount as micro-USDC (or `10 ** decimals` when `decimals` is present) and keeps the nested `price.amount` as USD.
The census-wide recount with the fix is `docs/research/r677-route-price-gap-recount-2026-12-20.json`:
2,500 hosts publish route prices (was 2,509), 1,808 have a gap (was 1,842), 1,624 manifest-priceless (was 1,632),
184 narrower (was 210). Of the 92 changed host rows, 82 changed by the reader alone, 4 by live drift, 6 undecided.

## Verification

Run in `/tmp/ops-1771-src` (a writable copy of the ops tree at `origin/main` with the patch content):

- `node --test bin/lib/route-price-set.test.mjs bin/lib/census-atlas.test.mjs bin/check-census-atlas.test.mjs test/route-price-reclass.test.mjs test/shared-payee-attribution.test.mjs test/dedicated-payee-attribution.test.mjs`
  — **41 pass, 0 fail**;
- `node bin/build-route-price-reclass.mjs --check` — exit 0;
- `node bin/check-live-402-agreement.mjs` — exit 0;
- `node bin/check-dedicated-payee-attribution.mjs`, `check-shared-payee-attribution.mjs`, `check-manifest-price.mjs`,
  `check-route-payment-info.mjs`, `check-price-source.mjs` — exit 0;
- the full `test/*.test.mjs` run has the same 28 pre-existing failures as the untouched tree (patches against
  payflip checkouts, `paystage` method pages absent from this tree), 0 new ones;
- `node bin/check-census-atlas.mjs` fails on both trees for the same pre-existing reason: the 2026-12-20 census
  snapshot has 6,081 hosts and no census-atlas JSONL has been generated for it, so it falls back to the legacy
  tools atlas (609 covered, 5,472 unprobed). Not a regression from this patch.

## Row-state note

The row's lease is held by the dispatcher session `session-28aac3ad-…`; this lane session is not registered, so
`loop-state tick`, `release` and `propose` refuse LO001. The row therefore stays `taken` until the holder or the
CoS collects this worktree.

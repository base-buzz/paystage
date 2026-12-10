# #683 — the x402 share of Base USDC activity

## What is published

A measured share of **all USDC `Transfer` logs on Base mainnet** that went to one of the
805 known x402 `payTo` addresses, beside the market's reported/organic income figure. The
share is stated **by count and by value**, for a **stated window**, with the **known-address
coverage** and the **number of distinct recipients seen** in the same sentence.

A near-zero share is the expected and publishable finding, not a failure: 805 known payees
is a small map, so every share is a **floor** on the true x402 share, never a ceiling and
never "the market is this small".

## Provenance beside the number (#974)

The figure renders as one block: **Window** `from → to UTC` · **Method** `USDC on Base ·
eth_getLogs · 805 known payees` · **Read** `generatedAt` UTC, then the count and value
numbers, then the floor statement. All four are read from
`x402-share.generated.json` through `shareProvenance()`; none is typed into the page, and a
missing window, source, read date or floor flag throws instead of rendering the number bare.
`apps/console/tests/x402-share.test.ts` renders the block and drops each property from a
fixture in turn, expecting the render to fail; `scripts/check-x402-share.mjs` also fails if
the provenance line or the floor label leaves the component's source.

## Window and block range

Base produces ~0.2 s blocks (measured 2026-12-03: 3,000 blocks = 600 s; 6,000 = 1,200 s).
One hour is therefore **~18,000 blocks**, not 1,800. The window is located **by timestamp,
not by a block count**:

- **Window A**: `2026-12-03T14:00:00Z` – `2026-12-03T15:00:00Z` (the most recent complete
  clock hour when the measurement runs).
- **Window B**: `2026-12-03T13:00:00Z` – `2026-12-03T14:00:00Z` (the adjacent previous hour —
  the independent second measurement).

At measurement time a binary search over `eth_getBlockByNumber` finds the first block at or
after each boundary. The committed JSON records the exact `fromBlock`/`toBlock` inclusive
range and both boundary timestamps, so a reader can re-fetch the same bytes. The two windows
are adjacent and share the boundary block; the transaction window is `[from, to)` by
timestamp to avoid double counting.

## Classification

For every log where `address == USDC` (`0x833589fC…02913`) and `topics[0] ==
keccak256("Transfer(address,address,uint256)")`:

1. decode `from = topics[1][12:]`, `to = topics[2][12:]`, `amount = uint256(data)` — 6
   decimals, so `usd = amountAtomic / 1e6`; the peg is stated as 1 USDC = $1.
2. lower-case `to` and test membership in the committed `payto-watchlist.generated.json`
   (805 addresses).
3. `to ∈ watchlist` → **x402 known payTo**; otherwise → **any other address**.

There is no per-address RPC query and no paid indexer. One `eth_getLogs` filter serves each
chunk; the join is local. The 805 addresses are the coverage, not a complete census.

## Coverage statement

- **Known payees:** 805 distinct Base `payTo` addresses recovered by the 2026-12-02 probe and
  joined to a listing. The watchlist's own header says these cover 1,312 hosts and 484,655 of
  5,011,498 listed weekly transfers; an address with no recovered `payTo` is not watched.
- **What the share is a floor on:** the x402 share of Base USDC activity **to the subset of
  x402 sellers whose payout address we hold**. USDC moved to a real x402 seller whose address
  is absent from the map counts as "other". Therefore the measured x402 share is a **lower
  bound** on the true share; the `other` side is an upper bound on non-x402 activity.
- **Distinct recipients seen** in the window (all addresses, and known ones) are recorded, so
  the denominator is the activity actually seen, not a list length.
- Any figure computed from this map is labelled **"known-address coverage: 805 payees — a
  floor"** on the page and in the JSON.

## Value and interval

- **Count share** = known transfers / all USDC transfers; 95% **Wilson** score interval.
- **Value share** = known USD / all USD; 95% interval by a **deterministic bootstrap** over
  the per-transfer amounts (2,000 resamples, fixed seed), because value is heavy-tailed and a
  normal approximation would understate the interval. The JSON records the method and the
  exact interval, so the page does not recompute it.
- **Second measurement:** Window B is measured independently (its own RPC walk, its own
  counts, its own interval). Window A's interval is the stated interval; the page reports
  whether B's point estimate falls inside A's interval for count and for value, and if it does
  not, prints both figures and the discrepancy rather than choosing one.

## Chunking, failures and the honest label

Public endpoints are free and unequal: `base-rpc.publicnode.com` accepts ~1,000-block
`eth_getLogs` ranges with a 20,000-result cap; `base.drpc.org` free is 100 blocks;
`mainnet.base.org` rate-limits. The script fetches ~1,000-block chunks, splits a chunk that
exceeds the result cap, rotates endpoints, and counts failed chunks. A window with failed
chunks is still published but labelled **partial** with the failed/total count; a window
where every chunk failed is not published at all. If a full hour cannot be completed on the
public endpoints in reasonable time, the committed JSON states the shorter window actually
measured — no number is invented and no assumed block count is substituted for a measurement.

## Deliverables

1. `bin/x402-share.mjs` — the measurement; `--check` re-derives intervals and aggregates from
   committed bytes without a network; default run fetches both windows and writes the JSON.
2. `apps/console/src/lib/x402-share.generated.json` — committed measurement: method, both
   windows (block range + wall clock), coverage (805 payees, distinct recipients), per side
   count/value, shares and intervals, reproduction verdict, endpoints, chunk/partial facts.
3. `apps/console/src/lib/x402-share.ts` — pure types/labels/format helpers over the JSON.
4. A market-page figure component rendered beside the reported/organic market number on the
   market tab (board-site), stating the share by count and by value, the window, the coverage
   line and the second-window reproduction.
5. `apps/console/tests/x402-share.test.ts` — **offline fixture test** of the classification:
   decode logs, split known/other, count/value, Wilson + bootstrap intervals, floor label.
6. `scripts/check-x402-share.mjs` — a cheap static/fixture guard wired into `ci-local`'s fast
   pass: JSON self-consistency, no network in the test or lib, the page renders the figure and
   the coverage label.

No payment path, no wallet, no key, no secret; `eth_getLogs` and `eth_getBlockByNumber` only.

## Measured result (2026-12-03)

Both hours completed on `base-rpc.publicnode.com` in 18 chunks each, no failed chunk. The
measured block time was 0.200 s, so each hour is 18,000 blocks.

| window (UTC) | blocks | USDC transfers | to a known payTo | share by count | value | share by value |
|---|---|---|---:|---:|---:|---:|
| A 14:00–15:00 | 65,580,122–65,598,121 | 294,168 | 515 | 0.1751% (95% 0.161–0.191) | $130.63 of $3,645,345,307.28 | 0.00000358% (95% 0.00000021–0.0000106) |
| B 13:00–14:00 | 65,562,122–65,580,121 | 255,009 | 111 | 0.0435% (95% 0.0361–0.0524) | $36.24 of $2,519,139,705.99 | 0.00000144% (95% 0.00000013–0.00000401) |

Window A saw 22,241 distinct recipient addresses, 32 of them known payTo addresses. The value
share is dominated by a handful of large non-x402 transfers (single blocks moved $200m+), so
its interval is wide relative to the point estimate; the bootstrap is the right shape for it.

**The second measurement does not reproduce the count share.** Window B's 0.0435% is below
window A's 95% interval (0.161–0.191%), about 4× fewer known transfers per USDC transfer. The
value share does fall inside window A's interval. Both windows are published with the
discrepancy; no hour was chosen for looking steadier, and no window was lengthened after seeing
the result. A one-hour count share is volatile at this scale — 515 versus 111 known transfers —
and the page says so.

## Fraction first, percentage beside it (#975)

The published figure is a **labelled fraction**, not a percentage. Both sides are printed with
thousands separators and neither is reduced:

- **By count** — `515 of 294,168` · *x402-known payTo transfers out of all USDC transfers on
  Base*, over the window, then `(0.175%, 95% CI 0.161%–0.191%)`.
- **By value** — `$130.63 of $3,645,345,307.28` · *USDC value to a x402-known payTo out of all
  USDC value moved on Base*, then `(0.00000358%, 95% CI 0.000000213%–0.0000106%)`.

The percentage survives only inside the parenthetical after the fraction, because at 0.175% a bare
`%` reads as zero and hides what was counted against what. `shareFraction(window, kind)` derives the
two sides from the committed JSON (`known` and `known + other`) and throws when the sides do not add
up, so a fraction cannot be rounded into a different pair; `FRACTION_LABELS` carries the two names.
`apps/console/tests/x402-share.test.ts` renders the block and fails when a `%` appears without an
adjacent `N of M`, when either label is missing, when the rendered fraction disagrees with the
artefact, or when a percentage escapes the fraction blocks. The second-window reproduction line is
printed the same way (`111 of 255,009`), and `scripts/check-x402-share.mjs` fails if the component
formats a percentage itself instead of taking it from `shareFraction`. No number changed: the
artefact, the counts, the sums, the shares and the intervals are the ones in the table above.

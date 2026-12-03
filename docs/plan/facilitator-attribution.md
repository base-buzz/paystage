# Facilitator attribution from the on-chain payer-of-record (#673)

**Status:** plan, committed before any code. **Read date:** 2026-12-03. Worktree `/work/wt-673`,
branch `lane-673`, cut from `main`. Never pushed.

## The defect this fixes

R48: the facilitator split is published by **one source only** and its per-facilitator history is
defective; **our own 402 responses carry no facilitator field**, so the split cannot be taken from
our side. It has to come from the chain.

The field is derivable because a facilitator settles through its own address: the **payer-of-record
on the USDC `Transfer`** — topic `from` — identifies the facilitator, while `payTo` identifies only
the seller. A settlement whose `from` is a known settler address is attributed to that operator.
A settlement whose `from` is anything else is **unattributed**, not guessed.

## Address map

`data/exclusions/facilitator-addresses.json` is the map, unchanged (version 1, read 2026-12-03):
**9 settler addresses across 3 operators** (Meridian 2, RelAI 1, FluxA 6), each with the public page
that names it (`x402-trust.com/facilitator/<operator>`, cross-cited for three by
`x402stats.io/methodology`) and the date read. The fetcher reads this file; it does not contain a
second copy of the addresses. No entry is added, removed or inferred in this lane.

## Seller set (the denominator)

`apps/console/src/lib/payto-watchlist.generated.json` — the committed watched-payTo set, 805 Base
payTo addresses (generated 2026-12-02 from the ops probe/listings/census join). These are the
"known seller addresses" this attribution scans.

`data/payees/intel402-approved.json` **does not exist in this repository at any commit**
(`git log --all -- data/payees` is empty; the tree has `data/exclusions`, `data/external`,
`data/it-auctions`, `data/payments` only). This lane therefore uses the committed watchlist as the
seller set and says so in the output, rather than substituting an invented file. If that file is
meant to exist elsewhere, the seller set changes and the run must be repeated.

## Block range

**Correction, 2026-12-03 (measured after this plan was first committed).** An earlier draft of this
section said "Base is 2 s/block, so seven days is 302,400 blocks". The 2 s figure came from #638 on
2026-12-02 and was stale within a day: the chain timestamps put block 65,579,122 at
2026-12-03T13:56:40Z and block 65,276,723 at 2026-12-02T21:08:40Z — 302,399 blocks in ~17 hours,
i.e. **~0.2 s/block**. A 302,400-block "seven days" was really a 17-hour window. The row's window
is therefore anchored to **time, not a block count**:

1. read the head (`eth_getBlockByNumber("latest")`) → `(headBlock, headTimestamp)`;
2. binary-search the greatest block whose timestamp is `<= headTimestamp − 7×86,400` (about 22
   `eth_getBlockByNumber` calls); that is `fromBlock`;
3. scan `fromBlock … headBlock`.

The first real run covered `62,556,506 … 65,580,505` — **3,024,000 blocks, 2026-11-26T14:01:16Z …
2026-12-03T14:01:16Z**, an observed 0.200000 s/block. The JSON records the exact range, both block
timestamps, `blockSecondsObserved`, the endpoint and the read date. A number derived from a
remembered block time is not a window; the timestamps are.

## Method

1. One `eth_getLogs` filter per block chunk, no per-address requests:
   `address = USDC`, `topics = [Transfer, null, [payee topics…]]` — the `to` topic is an OR-list of
   the 805 payees. This was cross-checked against a local join over the same blocks on
   2026-12-03 (1,498-block window: 19,987 raw logs → 6 matched locally → the OR filter returned
   the same 6 transactions/log indexes). Chunks are at most 50,000 blocks
   (`base-rpc.publicnode.com` rejects a wider range with `exceed maximum block range: 50000`);
   a chunk that fails is halved once, then counted as a failed chunk, and the result is marked
   `partial` with the exact uncovered block ranges.
2. Decode each log: `from` (payer-of-record), `to` (payTo), `amount` (6-decimal USDC), block,
   tx, log index. Reject `removed` logs, non-USDC addresses, non-Transfer topics, zero amounts.
3. Attribute: lowercase `from` is looked up in the 9-address map. Hit → that operator. Miss →
   `unattributed`. Nothing is attributed by inference, proximity, or a "likely" rule.
4. Publish per facilitator: transfer count and USD value; then the unattributed count and value,
   named as the remainder, with the block range, endpoint and read date beside the split. USD is
   the sum of the 6-decimal amounts, also carried as an exact atomic-unit string, so a total can be
   re-derived from the logs.

## Coverage: what this method can and cannot reach

**Can reach.** Every USDC `Transfer` on Base in the window whose `to` is one of the 805 committed
payees, and whose `from` is one of the 9 sourced settler addresses → attributed to that operator.
That is a complete count of *transfers in the scan set*, not a sample.

**Cannot reach — and why the split is a floor, not a census:**

- **The seller set is 805 of ~5,073 providers.** Transfers to a seller payTo outside the committed
  watchlist are not in the scan at all; the JSON states the scan set's size and its origin.
- **The map is 9 addresses / 3 operators.** The exclusion file's own `checked.note` says the other
  facilitators on x402-trust were not checked; their settler addresses are absent by construction.
  A settlement from a facilitator not on the map lands in `unattributed`.
- **A payer that is a router, relayer, EOA proxy, smart account or batching contract** is not the
  facilitator's published settler address even when a facilitator caused the payment. Those stay
  `unattributed`; this method does not trace contract calls or internal transactions.
- **A facilitator paying gas only, or settling off-chain / netting balances**, produces no
  `Transfer` and is invisible here.
- **Reorgs and endpoint windows** are bounded by the recorded head and chunk failures. The output
  names any uncovered block ranges rather than filling them.

Therefore: `attributed + unattributed = scanned transfers`, and `attributed` is a **lower bound**
on facilitator-settled volume. The published copy must carry that sentence, the map size, the
seller-set size and the remainder — a split that silently drops most transfers is worse than no
split.

## Publisher

`apps/console/src/lib/facilitator-attribution.ts` holds the pure decode/attribute/summarise
functions and the schema check for the committed output; the JSON
(`apps/console/src/lib/facilitator-attribution.generated.json`) is generated by
`bin/facilitator-attribution.mjs` and committed with this note. Tests use fixtures only — no
network in tests — and assert: a known settler's transfer is attributed to its operator; a transfer
from an unknown payer is `unattributed`; the remainder is present even when it is the majority;
the total equals attributed + unattributed.

## Result (run 2026-12-03)

`bin/facilitator-attribution.mjs` fetched the true 7-day window from
`https://base-rpc.publicnode.com` in 61 chunks of 50,000 blocks; **0 chunks failed, 0 uncovered
ranges**. Inputs: `data/exclusions/facilitator-addresses.json` (9 addresses / 3 operators, read
2026-12-03) and `apps/console/src/lib/payto-watchlist.generated.json` (805 seller payTo addresses,
generated 2026-12-02 overall `transfers7d`). Output:
`apps/console/src/lib/facilitator-attribution.generated.json`.

| Item | Transfers | USD | Share |
|---|---:|---:|---:|
| Volume scanned (all transfers to the 805 seller payees) | 348,895 | 22,400.61 | 100% |
| Meridian (2 settler addresses) | 0 | 0.00 | 0% |
| RelAI (1 settler address) | 0 | 0.00 | 0% |
| FluxA (6 settler addresses) | 0 | 0.00 | 0% |
| **Remainder — unattributed, payer not on the map** | **348,895** | **22,400.61** | **100%** |

**The map could address 0.0% of scanned transfers.** That is the honest result, not a bug papered
over: the two committed sets do not intersect in this window. A second pass shows why. The 9 mapped
settler addresses did send USDC in the window — **817 transfers, $14,564.77** — but **0 of them paid
one of the 805 seller payees**. All 817 went to **12 payees outside the committed seller set**
(largest: `0x1cec…dd4` 139 transfers / $2,164.13; `0x752f…6a4` 139 / $2,117.43; `0xa6a9…09d` 135 /
$2,032.94). By operator: Meridian 816 / $14,264.77, FluxA 1 / $300.00, RelAI 0. Those 817 transfers
are outside the scan by construction, so they are **not** added to the split or to the remainder —
the split is the 348,895-transfer scan only.

### The blocker this exposes

The seller watchlist is 805 recovered payTos out of ~5,073 providers, and the facilitator map is 9
addresses out of an unchecked population. In this window the 9 settlers paid 12 payees that no
committed seller source names, so **no non-zero per-facilitator split is derivable from the two
committed inputs** without expanding one of them. `data/payees/intel402-approved.json` — the row's
other named seller source — **does not exist in this repository at any commit**, so it could not
widen the seller set. Expanding either set is a sourcing decision, not a code change: a new address
may enter only with the public page that names it and the date read.

The result is therefore a **correct zero**: the method is wired end to end, the volume and the
remainder are published, and the split is empty because the map and the seller set share no
observed transfer. It is not evidence that no facilitator settles USDC.

## Done when

1. Seven days of USDC `Transfer` logs to the committed seller set are fetched from a free public
   endpoint, with the exact range, endpoint and date recorded; a rate-limit stop is reported as the
   range actually covered plus the exact reason, never filled in.
2. Each transfer whose `from` is one of the 9 settler addresses is attributed to that operator;
   every other transfer is `unattributed`.
3. The per-facilitator split (count + USD) is published beside the volume, followed by the
   unattributed count and value named as the remainder.
4. The coverage statement below the split says the 9-address map is small, gives the seller-set
   size, and calls the split a floor rather than a census.
5. A fixture-based test for the attribution function (no network) plus the committed JSON with its
   method note.
6. `node scripts/ci-local.mjs` result recorded; nothing pushed.

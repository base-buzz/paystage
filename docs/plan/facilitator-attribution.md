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

Base is 2 s/block, so seven days is **302,400 blocks**. The fetcher reads the chain head at run
time (`eth_getBlockByNumber("latest")`) and scans:

```
fromBlock = head - 302400 + 1
toBlock   = head
```

At the time of writing the head was **65,579,122** (2026-12-03T13:56:40Z), giving
`65,276,723 … 65,579,122`, i.e. **2026-11-26 … 2026-12-03**. The exact range, head timestamp,
endpoint and read date are written into the generated JSON: a range without its read date is not
checkable.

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

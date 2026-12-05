# #690 — Name the networks on every published market figure

**Status:** plan, committed before any code. **Read date:** 2026-12-03. **Branch:** `lane-690`.

## The defect

The observatory's published dollar figure is **not a Base figure**. Its own committed row
(`apps/console/src/lib/market-observatory.source.json`) defines the measure as:

> `transfers`: "USDC transfers to payout addresses, all networks, not x402 calls"

R60 established the direction: bitrefill's 1,551 weekly transfers match a three-chain count
projecting ~1,900, while Base alone projects 112. A dollar figure labelled "Base" therefore may
be counting Base, Solana, Arbitrum and Polygon at once. The 402board header also says
"Base mainnet · USDC" above a market table whose settlements and income are the all-networks
observatory count, and the x402 share (correctly Base-only, #683) sits next to it without saying
that it is the one Base-only number in the block.

The fix is not to re-derive the split. It is to **name the networks each figure covers**, and
where the capture carries no split, to say the split is not derivable from it, with the reason.

## Figure inventory, and what each actually covers

"Named" means the committed bytes state the network(s). "Unstated" means the capture does not
say, and the page says so rather than assuming Base.

### paystage.xyz/lab — `MarketObservatoryPanel` (the observatory block)

| figure | coverage | where it comes from |
|---|---|---|
| Providers listed | **unstated** | a directory count; a listing is not a transfer and may advertise any network |
| With a transfer · 7 days | **multi-chain: all networks** (set not enumerated) | `income.definitions.transfers` in the committed snapshot: "all networks" |
| Top-10 share | **multi-chain: all networks** | same denominator as above |
| Median | not published (`unknown`) | the series has no percentile; unaffected by networks |
| Series table: income counted / naive, each row | **multi-chain: all networks** | each row is the same all-networks measure |
| Income counted / naive / excluded host | **multi-chain: all networks** | same definition; **per-chain split not derivable from this capture** |
| Reported | **multi-chain: all networks** | `REPORTED_DEFINITION` already says "all networks" |
| Organic | **multi-chain: all networks** | same measure minus excluded addresses |
| x402 share (by count and by value) | **Base only (`eip155:8453`)** | `x402-share.generated.json` → `asset.network = eip155:8453`; #683 measured Base |

### 402board.com market tab — `MarketSections` + the shared figures

| figure | coverage | where it comes from |
|---|---|---|
| Sellers settled · 7d | **multi-chain: all networks** | observatory count |
| Per-seller Settlements 7d / Wallets 7d / Income 7d | **multi-chain: all networks** | observatory count; the row's `Networks` column is what the seller **advertises**, not the chain the transfers landed on |
| Our index 7d | **Base only (`eip155:8453`)** | our own events index is Base mainnet |
| Reported / Organic | **multi-chain: all networks** | shared component |
| x402 share | **Base only** | shared component, #683 |
| Page header "Base mainnet · USDC" | **our index only** | must stop reading as the market's scope |

### intel402.xyz

| figure | coverage | where it comes from |
|---|---|---|
| Route prices ($0.02 / $0.03 / $0.01) | **Base only (`eip155:8453`)** | paid in USDC on Base over x402 |
| Origins covered (1,239) | **coverage unstated** | a catalogue-origin count; the sweep applies no network filter |
| 96 of 100 answered a v2 challenge | **coverage unstated** | a challenge-liveness sample; not filtered by network |
| External callers (0) | **Base only** | payments to us settle in USDC on Base |
| Certificate `settlement_7d` field | **multi-chain: all networks** | documented as x402scan/observatory income |

## Where the per-chain split comes from (and what it does not cover)

The observatory publishes **one chain-blind 7-day total and no per-chain split**. No committed
observatory capture can produce a split, so the page must not invent one, and the model must not
pretend it has one.

The only measured split in committed bytes is `docs/research/r57-chain-coverage.md` (the R57
probe, 2026-12-02): a **24-hour probe of the top-20 sellers' `payTo` addresses**, 2026-12-01T17:54Z
– 2026-12-02T17:54Z, measuring **$185,239.95** of address inflow:

- Solana **$92,633.79 (50.01%)**
- Base **$45,007.71 (24.30%)**
- Arbitrum One **$28,243.83 (15.25%)**
- Polygon PoS **$19,354.62 (10.45%)**
- Lightning not probed (no public counter)

Two limits are part of the figure and stay beside it: it covers **the top 20 only**, and
**address inflow is not x402 revenue**. It is quoted as a separate measurement, never as the
split of the 7-day market total.

Where the split is not derivable, the copy says exactly that, with the reason: the observatory
publishes a single all-networks total and no per-chain breakdown.

## The network-coverage model

New pure module `apps/console/src/lib/network-coverage.ts`:

- `type NetworkCoverage = { kind: "base-only" | "multi-chain" | "unstated"; label: string; networks: string[] | null; statement: string }`.
- `observatoryCoverage(definition)` reads the committed `income.definitions.transfers`; if it
  contains "all networks" the figure is `multi-chain` with `networks: null` (the set is not
  enumerated), otherwise `unstated` with the reason. **No literal "all networks" in a component.**
- `x402ShareCoverage(assetNetwork)` reads `x402-share.generated.json`; `eip155:8453` → `base-only`,
  otherwise `unstated`.
- `sellerCoverage(networks)` reads a seller's committed `networks` array; names the CAIP-2 chains
  (`eip155:8453` → Base, `solana:…` → Solana, `eip155:42161` → Arbitrum One, `eip155:137` →
  Polygon PoS), `[]` → `unstated`.
- `directoryCoverage()`, `indexCoverage()`, `intel402PriceCoverage()`, `intel402OriginsCoverage()`.
- `PUBLISHED_FIGURES`: the registry of figure ids → surface, so the guard can fail when a figure
  loses its label.
- `SplitAvailability`: `"derivable"` only where a committed capture carries the split; the
  observatory total is `"not-derivable"` with the reason sentence.

A shared `CoverageLabel` component renders a stable `data-network-coverage="<id>"` attribute, the
label ("Base only" / "multi-chain: all networks" / "coverage unstated"), and the one-line reason.

## Exact copy change per surface

**`MarketObservatoryPanel.tsx`**
- Add a coverage line under each tile: Providers → "coverage unstated — a listing is not a
  transfer"; With a transfer and Top-10 → "multi-chain: all networks (not enumerated by the
  capture)"; Median → no network label (not published).
- Income sentenced becomes: "Income, 7 days … **multi-chain: all networks** — $X counted of a
  naive $Y."
- Replace the current "Chain coverage." paragraph with: "**Network coverage and the split.** The
  7-day total is multi-chain — the observatory counts USDC transfers on whichever network a payout
  address receives on, and publishes no per-chain split. The total's split is therefore **not
  derivable from this capture**. A separate 24-hour probe of the top-20 sellers' payTo addresses
  (2026-12-01T17:54Z–2026-12-02T17:54Z) measured $185,240: Solana $92,634 (50.0%), Base $45,008
  (24.3%), Arbitrum $28,244 (15.2%), Polygon $19,355 (10.4%); Lightning was not probed. It covers
  the top 20 only, and address inflow is not x402 revenue."
- Series caption: "each row is a multi-chain (all networks) capture."

**`ReportedOrganicFigures` / `market-organic.ts`** — a coverage line under each of Reported and
Organic ("multi-chain: all networks"), and both definitions keep "all networks".

**`X402ShareFigure.tsx`** — title stays; add "**Coverage: Base only (`eip155:8453`)** — this is
the one Base-only figure in the block; #683 measured it on Base USDC logs."

**`listings.ts`** — `MARKET_SOURCE.definition` and `MARKET_NOTE`: replace "all networks" as the
only scope word with "multi-chain (all networks) — the observatory publishes no per-chain split".

**`MarketSections.tsx`** — header "Base mainnet · USDC" → "our index: Base mainnet · USDC";
table sub-line states per-seller settlements/wallets/income are multi-chain all networks while the
row's networks column is advertised networks; Our index column labelled Base only; `MARKET_NOTE`
as above.

**intel402** — a `cov` span beside each figure:
- home/status figures: "coverage unstated" on origins and liveness, "Base only" on external
  callers;
- method table: "coverage unstated" on origins/liveness, "Base only" on payments;
- every priced page: "Base only (eip155:8453)" beside the price; footer sentence becomes "All
  prices are USDC on Base only (eip155:8453), via x402. No account, no API key."
- certificate `settlement_7d`: "income when the observatory has one · multi-chain: all networks".

## The guard

`scripts/check-network-coverage.mjs`, offline, runs in `ci-local`'s fast pass:

1. the committed observatory snapshot still says "all networks" and the model derives
   `multi-chain`, not a literal;
2. the x402-share JSON still measures `eip155:8453` and the component says "Base only";
3. every figure id in `PUBLISHED_FIGURES` has a rendered `data-network-coverage="<id>"` in one of
   the registered surface files — a figure without a coverage label fails;
4. the word "Base" may not be attached to the observatory aggregate: a source line carrying the
   income figure must also carry the multi-chain label, and `"the Base market"` / `"Base market"`
   anywhere in the three surfaces fails;
5. intel402: every required page states its figures' coverage, and a priced page that loses
   "Base only" fails;
6. the split paragraph says "not derivable" beside the observatory total.

Exit 0 clean · 1 a coverage label is missing or a Base claim is unattached · 2 a source file is
unreadable.

## Tests (offline)

`apps/console/tests/network-coverage.test.ts`:

- a **multi-chain provider fixture** (`networks: ["eip155:8453", "solana:…"]`) renders
  "multi-chain: Base, Solana";
- a **Base-only provider fixture** (`networks: ["eip155:8453"]`) renders "Base only";
- the two renders differ, and neither is "coverage unstated";
- a provider with no networks renders "coverage unstated", never "Base only";
- `observatoryCoverage` derives multi-chain from the committed definition and refuses to claim a
  split;
- `x402ShareCoverage` derives Base only from the committed asset network.

The guard's negative cases live in the test file so a lost label or a reattached "Base" is proven
to fail, not assumed to.

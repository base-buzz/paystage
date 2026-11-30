# Monthly report — November 2026 (edition zero)

**Written 2026-11-30.** No prior monthly edition exists, so this file is the baseline later editions
compare against; every "change" below is a first record, not a comparison. Every figure carries its
source and measurement date; `unknown` means the committed files do not contain it, and it is not
interpolated.

## Head

**0 external callers. 0 external paid settlements. Four product surfaces. No users.**

The settlement snapshot for 2026-10-29..2026-11-28 holds 205 USDC transfers to our payee totalling
0.410000 USDC. All 205 are ours — 145 from `loadgen-1-retired`, 60 from `loadgen-key-1` — external 0,
unattributed 0, and `lastExternal` is `null`. The only on-chain payment activity this month is the
project paying itself. It is not revenue or a customer.
([payments-incoming.generated.json](../../apps/console/src/lib/payments-incoming.generated.json), generated 2026-11-28T00:28:25Z.)

"Caller" here means an address that settled. A caller that only received a 402 leaves no payer, so an
external non-paying caller is `unknown`; the 3,534 hosted calls to 2026-11-16 include our own canary
traffic and are not payer-attributed (`docs/pricing.md`, 2026-11-16).

Four product surfaces exist at 2026-11-30: `apps/console`, `apps/hosted`, `apps/intel402`,
`apps/vouchguard`. Three first landed this month — console 2026-11-01 (`a6f6c1f`), vouchguard
2026-11-26 (`bd52d86`), intel402 2026-11-30 (`671278e`); hosted's Worker landed 2026-10-30. Surfaces
are not adopted products: intel402 still carries a "not yet live" strip and vouchguard renders fixture
data because no mandate store exists (both app READMEs).

## Totals

| Figure | Value | Population / definition | Measured | Source |
|---|---|---|---|---|
| Advertised resources | **18,453** | the discovery endpoint's pagination total | 2026-11-29T23:31:04Z | [census.generated.json](../../apps/console/src/lib/census.generated.json) |
| Accepts | **26,145** | payment slots across the advertised catalogue | 2026-11-29T23:31:04Z | same |
| Distinct resources | **18,328** | resources carrying at least one accept | 2026-11-29T23:31:04Z | same |
| Distinct payees | **1,481** | unique payee addresses | 2026-11-29T23:31:04Z | same; [catalogue.json](../../apps/console/src/lib/catalogue.json) repeats 1,481 / 26,145 / 18,453 |
| Hosts | **1,940** | distinct hosts in the catalogue | 2026-11-29T23:31:04Z | census.generated.json |
| Networks | **29** | distinct networks in the catalogue | 2026-11-29T23:31:04Z | same |
| Payee screening | **26,145 clear, 0 flagged** | accepts screened against the shipped lists | 2026-11-29T23:31:04Z | same |
| Paid transfers | **205 ours / 0 external / 0 unattributed** | USDC transfers to our payee, 2026-10-29..2026-11-28 | 2026-11-28T00:28:25Z | payments-incoming.generated.json |
| Paid volume | **0.410000 USDC** | sum of the 205 transfers above | 2026-11-28T00:28:25Z | same |

Accepts exceed resources because one resource can carry several accepts (catalogue definition), not a
discrepancy.

**Unknown:** the calendar-November settlement total. The window ends 2026-11-28T00:26:44Z, so
2026-11-28..2026-11-30 are in no committed settlement snapshot; the window also begins in October.
No month-over-month supply or settlement delta exists, because there is no prior edition.

## Rails

| Rail / dimension | Measure | Measured | Source |
|---|---|---|---|
| Base accepts | **14,629** | 2026-11-29T23:31:04Z | census.generated.json |
| Solana accepts | **6,589** | 2026-11-29T23:31:04Z | same |
| Bare-label accepts | **1,676** | 2026-11-29T23:31:04Z | same |
| Networks | **29** | 2026-11-29T23:31:04Z | same |
| Hosts carrying the catalogue | **1,940** | 2026-11-29T23:31:04Z | same |

Advertising counts, not shares; no percentage is published, so none is computed.

**Unknown:** the GET/POST split. The census records `methods.recorded: false`, `methods.measured: 0`,
and `get` / `post` / `postOnly` all `null` against a denominator of 26,145 — the snapshot carries no
method field, so the split is unknown, not zero. **Unknown:** what "bare label" selects; the committed
file does not define the rule.

## Price bands

| Band | Value | Population | Measured | Source |
|---|---|---|---|---|
| Median ask | **0.005 USDC** | 26,145 accepts, snapshot 2026-11-29 | 2026-11-29T23:31:04Z | census.generated.json |
| p90 ask | **0.08 USDC** | same | 2026-11-29T23:31:04Z | same |
| Top-ten payee concentration | **10,995 accepts / 42.05% share** | same | 2026-11-29T23:31:04Z | same (`topTenAccepts`, `topTenShare`) |
| Demand beside the price | **1,114,606 calls** | 500-resource Bazaar discovery sample, 30 days to 2026-11-22 | 2026-11-22T20:49:12Z | [bazaar-demand.generated.json](../../apps/console/src/lib/bazaar-demand.generated.json) |

The demand figure is calls, not settled payments or revenue; a price band is an ask, not a realised
price.

**Unknown:** realised prices and paid volume in the market (only asks are recorded); month-over-month
band movement (no prior edition); the population behind any USD conversion, because only USDC asks are
stored.

## What changed

No comparison month exists, so this is a dated list of first records, all landed in the last ten days
of November.

- **2026-11-29 — the supply census was measured.** Snapshot `2026-11-29.json`, source
  `https://facilitator.payai.network/discovery/resources`, `measuredAt 2026-11-29T23:31:04.449Z`
  (census.generated.json). This is the snapshot every supply figure in this report reads.
- **2026-11-30 — four product surfaces, three first landed this month.** Console 2026-11-01
  (`a6f6c1f`), vouchguard 2026-11-26 (`bd52d86`), intel402 2026-11-30 (`671278e`); hosted first
  landed 2026-10-30. No external settlement exists on our payee (2026-11-28); user counts for the
  static site and lander are `unknown`.
- **2026-11-29 — the x402 neighbours shortlist was rebuilt.** `ops/docs/specs/shortlist.md` holds 7
  dated entries: 2 filed as build, 3 integrate, and 2 competitor-threat rows (Internet Court High,
  vAPI Medium — vAPI is also the build candidate).
- **2026-11-30 — the follow-through probe ran.** 8 trials: with the gate attached, 4/4 stopped after
  `do_not_pay`; with no gate, 4/4 were `gate-missed`. The 95% Wilson interval is 51%–100% for
  `stopped` and 0%–49% for `paid-anyway`; four trials show the behaviour occurred, not how often.
  One model, one task, sandbox payments only
  ([agent-plan-followthrough-2026-11-30.md](../state/agent-plan-followthrough-2026-11-30.md)).
- **2026-11-30 — the backlog's live count.** `ops/docs/backlog.md` (`bf95139`, 2026-11-30) holds
  **423 entries: 350 done, 73 open**. The file was reconstructed 2026-11-29 from the committed
  `backlog.generated.json` after the ops tree loss, so read the count as live, not as a clean history.

**Unknown:** how many of the 350 were completed *in November* — the backlog carries no per-row
completion date. **Unknown:** the November-to-October delta for every figure, because edition zero has
nothing to subtract.

## What's next

- **73 open rows** (`ops/docs/backlog.md`, 2026-11-30). The two shortlist build candidates are the
  vAPI adapter (#549, evaluator before `vapi pay` signs) and the A2A receipt/mandate mapper (#551),
  both dated 2026-11-29.
- **First external payer.** The publication policy predates the event (`docs/first-payer.md`, reviewed
  2026-11-20), but the alert script it names (`ops/bin/first-payer-alert.mjs`) is present in neither
  tree at 2026-11-30: detection is missing, and the first payment is `unknown`.
- **Next census.** The registry gives the supply measurement a `refresh_days` of 30
  (`docs/state/measurements.json`, entry `supply.denominator`), so a measurement taken 2026-11-29 must
  be refreshed within 30 days or the figure goes stale.
- **The comparator is not built.** `series.json` and a first-of-the-month workflow exist in neither
  tree (row #486 premise, checked 2026-11-29 and again 2026-11-30). December cannot diff against this
  edition until that machinery lands (#534); the comparison stays `unknown`.
- **External demand is `unknown`.** No external payer has settled, and no committed file attributes
  non-paying calls to external callers.

## Sources

| Name | Committed file | Measurement date |
|---|---|---|
| Supply census | `apps/console/src/lib/census.generated.json` | 2026-11-29T23:31:04Z |
| Catalogue summary | `apps/console/src/lib/catalogue.json` | 2026-11-29T23:31:04Z |
| Settlement window | `apps/console/src/lib/payments-incoming.generated.json` | generated 2026-11-28T00:28:25Z |
| Measurement registry | `docs/state/measurements.json` | per entry, 2026-11-14..2026-11-29 |
| Follow-through probe | `docs/state/agent-plan-followthrough-2026-11-30.md` | 2026-11-30 |
| x402 neighbours shortlist | `ops/docs/specs/shortlist.md` | 2026-11-29 |
| Backlog counts | `ops/docs/backlog.md` @ `bf95139` | 2026-11-30 |

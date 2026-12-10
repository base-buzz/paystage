# R973 — the licence/approval column and the rows we cannot serve

Built **2026-12-10** on `lane/973-market-licence`, cut from `origin/main` (`59590f7`) and stacked on
`efb5ef1` (#972, the barrier/cost table). One merge, clean; no second barrier source.

## What shipped

- `apps/console/src/lib/market-licence.ts` — the fixed vocabulary and the join: `none`,
  `registration`, `paid plan`, `contract only`, `not resellable`, `not read`. Each non-`not read` value
  carries a source URL, the exact quoted sentence and the read date behind it. `assertMarketLicences()`
  fails the build on a missing source, a `none` without a no-approval sentence, or a blocked row
  rendered as servable.
- A **Licence / approval** column on the `/access-barriers` table (the data-source market table) and a
  **Licence / approval** column on the `/board-site` market host table, with the same vocabulary.
- A visible text marker on every row we cannot serve: `cannot serve — resale blocked` for
  `not resellable`, `cannot serve — contract required` for `contract only`.
- A derived licence census on the barrier page: six values, zeros printed.

## The join keys, stated

- **Barrier table (`/access-barriers`): by source id.** Each #972 row is joined to the resale term
  #965/#968 already read for that source. A vertical join would be wrong: `legal-entity lookup`
  contains GLEIF (CC0, resellable) and OpenCorporates (a paid plan with no resale term read).
  Docket Alarm uses the second resale quote (its own terms); PACER uses the first (the fee schedule).
- **Market host table (`/board-site`): by hostname**, exact after stripping `www.`. The barrier rows
  are data-source hosts (`gleif.org`, `pacer.uscourts.gov`, …); a seller row is a host such as
  `ax1-new.vercel.app`. A host with no barrier entry is **`not read`**, with the basis
  `no barrier entry for <host> — not read, never a guess`.

**No real market host matched.** Scanning all 5,705 rows of `listings.generated.json` against the
eight barrier evidence hostnames found **0 matches**, so the top-25 table the page renders is
`not read` ×25. That is the honest state of our coverage, and the table note says so. The licence
values that are known live on the barrier table, where every row maps to a source.

## Licence counts (7 barrier rows, derived)

| licence | rows | sources |
|---|---|---|
| none | 2 | GLEIF, Wisconsin |
| registration | 1 | Companies House |
| paid plan | 1 | OpenCorporates |
| contract only | 1 | CourtListener |
| not resellable | 2 | PACER, Docket Alarm |
| not read | 0 | — |

Three rows cannot be served, and all three carry their marker in the table.

## Rule for `none` and for silence

A `none` is printed only with a quoted sentence matching #972's `NO_APPROVAL_SENTENCE` proof
("no license/registration", "free of charge", "any interested party", "CC0", …). A row with no
barrier entry is `not read`; the guard rejects a record that claims a value while its basis says
`no barrier entry`. A quoted resale prohibition is stricter than the access barrier, so it replaces
the barrier value with `not resellable` rather than sitting beside it.

## Verification

- `apps/console/tests/market-licence.test.ts` — 15 tests. `apps/console/tests/access-barriers.test.ts`
  — 24 tests, unchanged and green. Full console suite: **113 files, 1,228 tests, exit 0**.
- Negative proof: forcing the two `not resellable` rows to `blocked: false, marker: null` fails at
  page import:

```
Error: market-licence: incomplete licence row — pacer-court-documents: not resellable: rendered as
servable; pacer-court-documents: not resellable: missing marker "cannot serve — resale blocked";
docket-alarm-court-documents: not resellable: rendered as servable; ...
 ❯ assertMarketLicences src/lib/market-licence.ts:255
 ❯ src/app/access-barriers/page.tsx:56
EXIT:1
```

Restored, the suite is green. `npx tsc --noEmit -p apps/console` exits 0.

## What this opens

- A real host join needs a committed host→barrier map with its own read date; the keyword match
  ("gleif" in a hostname) is deliberately **not** used, because a host that names a source has not
  proved what it serves.
- The 25 `not read` rows are a measured coverage gap. Reading the top sellers' advertised resources
  is the next honest step, and each host needs its own barrier row before the column can say more.
- `manual approval` is a #972 barrier with no value in this vocabulary. No committed row uses it; the
  guard would mark it `not read` rather than invent a label.

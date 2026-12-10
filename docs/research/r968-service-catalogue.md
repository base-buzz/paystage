# R968 — the per-call service catalogue, with the gap column

Built **2026-12-10** on `lane/968-catalogue-gap`, cut from `origin/main` (`59590f7`).

## Stacking decision

`#965` (`077cdfb`) and `#966` (`826f46f`) were both reachable from the shared object store, and both
are siblings of `main` at the same base — neither contains the other. This lane **merged both** rather
than rebuilding a third catalogue:

```
59590f7 main
├── 077cdfb  feat(pricing) … (#965)  human-services.json + /pricing section
├── 826f46f  feat(compare) … (#966)  price-comparison.json + /compare/prices
└── lane/968-catalogue-gap  = main + 965 + 966 + this row
```

The catalogue therefore **adds a derived view, not a data file**: `service-catalogue.ts` joins
`human-services.json` (services, our prices, resale basis) and `price-comparison.json` (vendor prices,
quoted sentences, read dates). There is no `catalogue.json`; a third copy is the drift this row was
meant to prevent.

## The gap status, derived

`deriveGapStatus()` is the only writer of a status. `assertCatalogue()` recomputes it at build time and
refuses any row whose stated status disagrees with its own data.

| status | derivation |
|---|---|
| `covered` | ≥1 vendor publishes a quotable price **in the row's own unit** |
| `vendor exists, no quoted price` | ≥1 vendor named with a page read, zero prices stated in the unit |
| `no public vendor` | no vendor recorded in either source; the row must render no vendor number |
| `not resellable` | a quoted term forbids resale; no our-price and no margin |

Committed output: 3 rows — 2 `covered` (legal-entity, unclaimed-property), 1 `not resellable`
(court-documents), 0 in each gap-of-supply status. A zero is printed as a zero; the two empty states
are exercised by fixtures in the test rather than by inventing a row to fill them.

## One disagreement between the two source files

`human-services.json` read that court-document retrieval is **not resellable**, while
`price-comparison.json` still carries a `$0.25–$1.00` band for it from `courts-pricing.json`
(read 2026-12-05, before the resale finding). This lane does **not** repeat that band as a price and
does **not** edit #966's page: the catalogue prints the conflict in its own section, keeps the row
`not resellable`, and renders `not offered — resale blocked`. The comparison lane owner should decide
whether the stale band stays on `/compare/prices`.

## Guards

`apps/console/tests/service-catalogue.test.ts` (16 tests) fails when:

- a rendered status differs from the status the row's data derives;
- a status is stored in either JSON file (`gapStatus` must not exist);
- a vendor price loses its URL, exact sentence or read date, in data or footnote;
- a `no public vendor` row carries a quoted vendor price, a named vendor, or a number in another unit;
- a price cell's unit differs from its row's unit;
- a not-resellable row carries an our-price, or repeats the old band.

Negative proof run: the empty-row fixture given `quotedVendors[0]` → exit 1 with
`status "no public vendor" does not follow from the data, which derives "covered"` and
`no-public-vendor row carries a quoted vendor price`; restored fixture → exit 0.

## What this opens

- A fourth candidate (apostille handling, title/deed search) can be added only with a vendor page and
  a resale term read, or it lands as `vendor exists, no quoted price` / `no public vendor` — the two
  states the page currently has to show by fixture.
- The court-document band conflict is a real decision for `#966`: keep the published band with a
  "not resellable" note, or drop it from the per-document comparison.

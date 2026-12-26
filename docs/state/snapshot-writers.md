# Snapshot writers after #745

2026-12-05. One writer now owns the proof envelope: `scripts/lib/provenance.mjs`.
`writeSnapshot({path, at, source, sourceTotal, fetched, rows})` writes `snapshot/1` and refuses
`fetched !== sourceTotal` unless `allowPartial: true` and a written `reason` are supplied.
`writeProvenArtefact` puts the same proof fields beside a derived payload.

## Migrated (6)

| writer | artefact | proof |
|---|---|---|
| `scripts/fetch-observatory-endpoints.mjs` | `provider-endpoints.source.json` | 5,073 / 5,073, complete |
| `scripts/gen-provider-resources.mjs` | `provider-resources.generated.json` | source 5,073 / 5,073, complete |
| `scripts/gen-market-observatory.mjs` | `market-observatory.generated.json` | 5,092 / 5,092, complete |
| `scripts/gen-page-path-liveness.mjs` | `page-path-liveness.generated.json` | 80 / 80, complete |
| `scripts/gen-catalogue-snapshot.mjs` | `census.generated.json` | 28,388 / 28,388, complete |
| `scripts/gen-payer-alert.mjs` | `payer-alert.generated.json` | 0 / 11, **complete:false + reason** (the sweep stores no rows) |

## Left, with the reason

Every other script that writes a JSON/JSONL artefact still writes its own bytes. The full list of
scripts calling `writeFileSync` is below; the ones that write a *snapshot-like* artefact are marked:

- `scripts/agent-plan-probe.mjs` — dated probe JSON, no walk total
- `scripts/breadth-probe.mjs` — probe JSON, no walk total
- `scripts/build-municipal-portals.mjs` — portal build output
- `scripts/check-agent-surfaces.mjs` — `--write` audit snapshot
- `scripts/derive-agent-followthrough.mjs` — derived follow-through JSON
- `scripts/first-user-check.mjs` — ops baseline
- `scripts/gen-bazaar-demand.mjs` — demand JSON copied from the repo collector state (`scripts/bazaar-demand.mjs`)
- `scripts/bazaar-demand.mjs` — dated five-page CDP demand sample (after the ops collector was lost)
- `scripts/gen-category-ranking.mjs` — derived ranking
- `scripts/gen-chain-split-measured.mjs` — derived chain split
- `scripts/gen-checked-sellers-segment.mjs` — segment record copy (`scripts/uncensored-inference-segment.mjs`)
- `scripts/uncensored-inference-segment.mjs` — dated keyword sweep, probe and payee-screening record (repo rebuild of the lost ops pipeline)
- `scripts/bazaar-rank-snapshot.mjs` — dated top-100 rank snapshot from the full discovery walk
- `scripts/bazaar-price-vs-calls.mjs` — price-vs-calls correlation from the full discovery walk
- `scripts/gen-checked-sellers.mjs` — ops liveness-and-price monitor copy
- `scripts/gen-discovery-shares.mjs` — derived from the 56 MB atlas
- `scripts/gen-hit-rate-provenance.mjs` — derived provenance table
- `scripts/gen-integrations.mjs` — registry render
- `scripts/gen-lists-manifest.mjs` — TypeScript manifest
- `scripts/gen-market-chain-split.mjs` — series JSON/JSONL
- `scripts/gen-market-payer-concentration.mjs` — chain-log sample JSON
- `scripts/gen-market-series.mjs` — series copy
- `scripts/gen-mocks-index.mjs` — index
- `scripts/gen-not-live-probe.mjs` — derived probe
- `scripts/gen-origin-categories.mjs` — classifier copy
- `scripts/gen-provenance-table.mjs` — provenance table
- `scripts/gen-reason-codes.mjs` — reason-code table
- `scripts/gen-host-census.mjs` — #1305 derived census host payee rows (`payee_count`, `payee_set`, `top_payee`) re-derived from the dated discovery snapshot and census host list; no walk total of its own
- `scripts/gen-unclaimed-hit-rate.mjs` — derived hit rate
- `scripts/gen-host-coverage.mjs` — #1299 derived union summary (reads dated source snapshots; no walk total of its own)
- `scripts/gen-verified-payees.mjs` — verified-payee table
- `scripts/large-header-clients.mjs` — header-client snapshot
- `scripts/loadgen-spend.mjs` — payments snapshot
- `scripts/sample-x402-liveness.mjs` — liveness sample
- `scripts/scan-municipal-socrata.mjs` — Socrata scan
- `scripts/soak-block-space.mjs` — soak sample
- `scripts/verify-provider-resources.mjs` — verification output
- `scripts/gen-catalogue-snapshot.mjs` — **also** writes `catalogue.json` raw (the census half is migrated)
- `scripts/gen-page-path-liveness.mjs` — **also** rewrites the fixture `r133-page-sample.json` under `--probe`
- `scripts/regen-census.mjs` — writes `docs/state/measurements.json`
- `scripts/incident-drill.mjs` — writes a markdown drill record
- `scripts/pattern-experiment.mjs`, `scripts/refusal-summary.mjs`, `scripts/it-auctions-pvp.mjs`,
  `scripts/r693-ok-sample.mjs`, `scripts/r704-match.mjs`, `scripts/r704-neutral-names.mjs`,
  `scripts/r789-precision.mjs` — research samples, not published snapshots
- brand/render/badge writers (`brand-kit`, `gen-brand-*`, `record-brand-manifest`, `paystage-mark`,
  `render-*`, `write-canary-badge`) — assets and settings, not data snapshots
- `scripts/sync-glossary.mjs`, `scripts/sync-tool-docs.mjs`, `scripts/gen-build-info.mjs` —
  generated TypeScript/text, not snapshots

The ops writers named by #742 (`/work/ops/bin/ingest-listings.mjs`,
`/work/ops/bin/capture-market-series.mjs`, `/work/ops/bin/x402-supply-inventory.mjs`) are outside
this repository and were not touched; `docs/state/artefact-ledger.jsonl` records the one repo
artefact that depends on them (`listings.generated.json`) as `unreproducible`.

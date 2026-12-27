# ci-local checks that are local-only

Each check `scripts/ci-local.mjs` runs that none of `.github/workflows/ci.yml`, `console-ci.yml` or `deploy-console.yml` runs is listed below under the reason it is local-only. `scripts/check-ci-parity.mjs` fails by name when a ci-local check is neither in a workflow nor documented here, and when a section has no reason sentence. (The shared workflow checks themselves are in `ci/checks.json` and are run locally from that list.)

Why this exists (#1983): on 2026-12-25 main stayed green on GitHub while the pre-push gate failed on `check-titles.mjs` and `gen-payer-alert.mjs --check`, because neither ran in `ci.yml`. Anything that must stay local-only needs a reason a reviewer can read, not an omission.

## offline-data-guard — offline re-derivation of a committed artefact against its committed source; local-only because the fast pass catches stale local captures before push and GitHub CI lacks that local capture context

- `check-alpha-manifest.mjs`
- `check-board-numbers.mjs`
- `check-category-ranking.mjs`
- `check-census-funnel.mjs`
- `check-challenge-price.mjs`
- `check-dataset-names.mjs`
- `check-dead-path-probe.mjs`
- `check-derived-provenance.mjs`
- `check-directory.mjs`
- `check-discovery-index.mjs`
- `check-etl-contract.mjs`
- `check-figure-labels.mjs`
- `check-figure-units.mjs`
- `check-finding-predicates.mjs`
- `check-harvest-models.mjs`
- `check-host-census.mjs`
- `check-host-coverage.mjs`
- `check-host-visits.mjs`
- `check-income-per-payee.mjs`
- `check-income-scope.mjs`
- `check-income-validity.mjs`
- `check-inflow-caveat.mjs`
- `check-licence-allowlist.mjs`
- `check-liveness-check-age.mjs`
- `check-loop-series.mjs`
- `check-market-chain-split.mjs`
- `check-market-payee-source-sets.mjs`
- `check-market-payee-split.mjs`
- `check-market-shape.mjs`
- `check-market-solana-leg.mjs`
- `check-municipal-socrata.mjs`
- `check-network-coverage.mjs`
- `check-non-evm-gap.mjs`
- `check-not-live-probe.mjs`
- `check-notice-manifest.mjs`
- `check-observatory-freshness.mjs`
- `check-one-shot-payees.mjs`
- `check-page-path-liveness.mjs`
- `check-payer-type.mjs`
- `check-price-tiers.mjs`
- `check-provenance-extension.mjs`
- `check-provider-paths.mjs`
- `check-provider-payouts.mjs`
- `check-provider-resources.mjs`
- `check-published-profile.mjs`
- `check-published-routes.mjs`
- `check-settlements-feed.mjs`
- `check-shared-payee-overlap.mjs`
- `check-sweep-rotations.mjs`
- `check-socrata-snapshots.mjs`
- `check-unclaimed-fanout.mjs`
- `check-unvisited-probe.mjs`
- `check-window-fields.mjs`
- `check-x402-sellers.mjs`
- `check-x402-share-series.mjs`
- `check-x402-share.mjs`
- `check-x402helper-apps.mjs`
- `gen-board-categories.mjs`
- `gen-category-ranking.mjs`
- `gen-chain-split-measured.mjs`
- `gen-demand-supply.mjs`
- `gen-derived-provenance.mjs`
- `gen-discovery-shares.mjs`
- `gen-figure-register.mjs`
- `gen-glossary.mjs`
- `gen-host-census.mjs`
- `gen-host-visits.mjs`
- `gen-intel402-snapshot.mjs`
- `gen-lists-manifest.mjs`
- `gen-loop-board.mjs`
- `gen-loop-series.mjs`
- `gen-market-chain-split.mjs`
- `gen-market-inflow-band.mjs`
- `gen-market-observatory.mjs`
- `gen-market-payee-source-sets.mjs`
- `gen-market-payee-split.mjs`
- `gen-market-payees.mjs`
- `gen-market-payer-concentration.mjs`
- `gen-market-shape.mjs`
- `gen-market-solana-leg.mjs`
- `gen-non-evm-gap.mjs`
- `gen-not-live-probe.mjs`
- `gen-observatory-movement.mjs`
- `gen-origin-categories.mjs`
- `gen-page-path-liveness.mjs`
- `gen-payee-clusters.mjs`
- `gen-payee-view.mjs`
- `gen-payer-alert.mjs`
- `gen-price-tiers.mjs`
- `gen-provider-paths.mjs`
- `gen-provider-payee-groups.mjs`
- `gen-provider-payouts.mjs`
- `gen-provider-resources.mjs`
- `gen-reason-codes.mjs`
- `gen-route-leaderboard.mjs`
- `gen-sweep-rotations.mjs`
- `gen-verified-payees.mjs`
- `gen-x402-sellers.mjs`
- `probe-unvisited-hosts.mjs`
- `sweep-payees.mjs`

## offline-source-guard — offline static guard over source, copy or repository invariants; local-only because it needs no CI build and catches drift in the pre-push fast pass

- `check-agent-entry.mjs`
- `check-as-of-convention.mjs`
- `check-demo-vocabulary.mjs`
- `check-discovery-claims.mjs`
- `check-fail-closed.mjs`
- `check-hardcoded-paths.mjs`
- `check-intel402-static.mjs`
- `check-listing-tools.mjs`
- `check-llms-txt.mjs`
- `check-mean-claims.mjs`
- `check-median-population.mjs`
- `check-migrations-private.mjs`
- `check-no-keys.mjs`
- `check-relative-imports.mjs`
- `check-release-list.mjs`
- `check-tests-read-tracked.mjs`
- `check-titles.mjs`
- `check-unit-economics.mjs`
- `check-workspace-pins.mjs`
- `gen-x402-tool-facts.mjs`

## live-probe-advisory — live network, registry, RPC or ops-volume probe; local-only so a third-party outage or a missing local mount never fails GitHub CI

- `check-agent-tool-parity.mjs`
- `check-badges.mjs`
- `check-discovery-surface.mjs`
- `check-facilitator-gas.mjs`
- `check-faucet-live.mjs`
- `check-mcp-live.mjs`
- `check-receipt-live.mjs`
- `check-repo-depth.mjs`
- `check-sanctions-live.mjs`
- `check-tarballs.mjs`

## ops-volume-dependent — reads the ops volume or research record that GitHub runners do not mount; exits 2 when absent, so it stays local-only

- `gen-bazaar-demand.mjs`
- `gen-checked-sellers.mjs`

## post-build-artefact — reads built HTML, brand assets or build-info generated in ci-local local build; local-only because it asserts the local build output rather than a fresh runner

- `check-brand-assets.mjs`
- `check-brand-commands.mjs`
- `check-pass-assets.mjs`
- `check-structured-data.mjs`
- `gen-build-info.mjs`

## fixture-only — runs the hosted conformance fixtures offline; local-only because the nightly cadence workflow owns the live counterpart and GitHub CI already runs the root test suite

- `conformance-fixtures.mjs`


# R679 (recorded for #1766) — read the manifest's advertised free/sample paths before the nine conventional handler paths

**2026-12-20, 22:25–22:42 NZDT (2026-12-20 09:25–09:42 UTC).** The nine conventional free/sample paths (`/try`, `/api/try`, `/api/try/status`, `/sample`, `/v1/sample`, `/v1/try`, `/sandbox`, `/v1/sandbox`, `/demo`) are a guess about a seller's naming. This probe reads what each seller's own manifest advertises first and probes those paths, then falls back to the nine. It was run over the 4,671 402 hosts of the 12-19 sweep. Evidence: [`manifest-sample-2026-12-20.json`](../state/manifest-sample-2026-12-20.json). No payment, no database.

## Bottom line

Of the 4,671 hosts, **928 advertise at least one free/sample path** in `/.well-known/x402`, `llms.txt` or `openapi.json`; **1,864 such paths were probed** (at most 4 per host). **7 answered 5xx/410**; at re-probe **6 strict** challenge-live · handler-broken (paid route 402, sample still 5xx/410, control 404) and 1 (`mizan-bazar.higgsfield.app`, no manifest, paid route 502) is no longer challenge-live. **None of the 6 is one of the nine-path probe's 5 strict hosts** (the nine-path report: rigoblock, agentx.sale, suprsonic, poorboyai, pool.linkrra) — the two sets are disjoint because the paths differ, not because the hosts do. The 6 are grok-backtest-api.fly.dev, quantx402.app, voice.madebydevx.com, travel.forgemesh.io, duet-csv-preflight.projectlantern-review.workers.dev and procurecheck.procurecheck-worker.workers.dev.

The bigger number is the free surface the nine cannot see: **506 of the 928 answer on a manifest-advertised path and on none of the nine** (383 with a 200, 73 with a 402, 39 with a 405, 11 with another status). 300 answer on both, 32 only on the nine, 90 on neither.

## The answer split, re-derived

A host's class uses one precedence: 5xx/410 first, then 200, then 402, then any other 4xx/405, then no answer.

| what the manifest-advertised paths answered | hosts |
|---|---:|
| at least one 200 | 645 |
| at least one 402 (a paid route advertised among free ones) | 85 |
| only 4xx/405 | **190** |
| 5xx/410 | 7 |
| no answer (transport failure) | 1 |

**Correction to the R679 findings text (ops volume):** it printed `191` for the 4xx/405 class and split the 506 as `39 × 405` + `11 other`. Re-derived from the committed rows it is **190** 4xx/405 and `38 × 405` + `12 other` (both totals 506) — the one-host difference is `cryptoadvertising.net`, whose manifest path answered `405, 401`: a 405 host under an "any 405" rule and an "other" host under an "every status is 405" rule. No other figure moves: 928, 1,864, 7, 6, 506, 300, 32 and 90 all re-derive exactly.

## What it settles

1. **The handler-broken class is 11 strict, not 5** (the nine-path probe's 5 + the manifest's 6), still a lower bound: at most 4 paths per host, a manifest is not a route list, and 1,282 hosts publish no `/.well-known/x402`.
2. **The nine-path probe undercounts the free surface far more than it undercounts broken handlers:** 506 of 928 hosts answer only on the manifest path. A handler probe must read the manifest first and use the nine as fallback.
3. **An advertised "free/sample" path is not a promise of free:** 85 answer 402 and 190 answer only 4xx/405.

## What this opens

The probe lives in `scripts/lib/manifest-sample-paths.mjs` + `scripts/probe-manifest-sample-paths.mjs`, and `scripts/check-manifest-sample-paths.mjs` re-derives every figure above from the committed rows, so the next run cannot quietly change a number. The handler sub-state (`strict` / `host-wide` / `sample-answers` / `challenge-only`) is the labelling half owned by #1720.

## Rows

added: #1766 — the manifest-first handler probe, the committed evidence and the guard that re-derives its figures.
not added: a row per host of the 7 or the 506 — #1766 covers the class; the evidence file carries the per-host rows.

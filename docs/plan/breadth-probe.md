# #686 — breadth before depth: 50 unclaimed portals × 50 state registries

2026-12-03. Plan committed before any probe code, per the row.

## Why this shape

The second alpha-manifest scan found the categories split **by state rather than by value**: Texas
exposes a JSON API and answers 200, California and New York return 403. A headline count of
"portals" therefore says nothing about whether a category is workable. The **guarded ratio** —
the share of entries a machine can actually read — is the measure this row ranks on.

## The two populations (exactly 50 each, written down as data)

1. **Unclaimed-property portals — 50 US states, one portal per state.** Chosen from the NAUPA
   state directory (`https://unclaimed.org/reporting/<state>/`), which links each state's own
   official search/claim portal. Where a state has several (treasurer landing page, claim site,
   white-label search), the **state's own claim/search portal** is the entry and the directory
   page is named as the selection source. DC, Guam, USVI and the Canadian provinces in the NAUPA
   directory are excluded: the row says 50 states.
2. **State business/entity registries — 50 US states, one registry search per state.** The
   Secretary of State (or equivalent) business-entity search is the entry; where a state runs
   several (corporations vs. LLC vs. trade names), the **general entity-name search** is the one
   picked and the choice is recorded per row.

Both populations live in data, not prose: `data/breadth-probe/populations.json`, each row
`{id, state, name, category, url, selection}`. The guard asserts exactly 50 + 50 unique states.

## What "guarded" means

An entry is **guarded** when any of these holds:

- **status guard** — the landing page did not return a readable `2xx` (a `403`, `401`, `429`, a
  `5xx`, a DNS/TLS failure, or a redirect loop). `3xx` is followed once; the final status is what
  counts.
- **robots guard** — the host's `robots.txt` disallows the landing path for a normal agent. A
  `robots.txt` that answers `401`/`403` is also a guard (the operator is refusing crawlers, not
  merely omitting a policy); `404` is *absent*, which is not a guard.
- **reuse guard** — the page states a prohibition on reuse/resale/scraping (a verbatim sentence,
  its URL and read date are stored). `unknown` (no statement found) is **not** a reuse guard and
  is not `ok` either: it is recorded as `unknown` and reported as such.

**Guarded ratio** = (# entries that are not guarded) ÷ (population size). Denominator = 50 per
population. The formula is deliberately conservative: a `200` that carries a robots disallow or a
stated no-resale clause is guarded.

## How the three verdicts are recorded

| field | values | rule |
|---|---|---|
| `status` | `ok` / `guarded` / `unreached` | `ok` = final 2xx; `guarded` = 401/403/429/451; `unreached` = DNS/TLS/timeout/5xx, with the reason |
| `api` | `yes` / `no` / `unknown` | `yes` only with a discoverable JSON endpoint, OpenAPI/Swagger link, or documented bulk file **and the quote + URL**; `no` = page read and none found; `unknown` = page not readable enough to decide |
| `robots` | `allowed` / `disallowed` / `absent` / `blocked` / `unknown` | path-specific evaluation of the final host's `robots.txt`; `blocked` = robots itself 401/403 |
| `reuse` | `reusable` / `restricted` / `unknown` | `reusable` only with a quoted grant + URL + read date; `restricted` with a quoted prohibition; otherwise the literal `no statement found` |

Every row also carries `readAt` (date), `finalUrl` (after redirects), and `note` when a choice or
a failure needs explaining. One GET per landing URL, one `robots.txt` per host, a normal
user-agent, **no retries, no captcha work, no result scraping**. A 403 is a result.

## Time-box and honesty

Probing is capped at **20 minutes**. Anything not answered inside that window is `unreached` with
its reason; nothing is promoted to `ok` by optimism.

## The five categories

The row ranks the five public-record categories measured by the alpha-manifest line of work:
**courts, state registries, county recorders, licence boards, unclaimed property**. This row
re-measures two of them (state registries and unclaimed property, 50 each); the other three keep
the R63 numbers with their sample size and date, clearly marked as carried forward. The ranking
states, beside every ratio, the numerator, the denominator and whether the number is fresh or
carried.

## Deliverables

- `data/breadth-probe/populations.json` — the two 50-row lists and selection notes
- `scripts/breadth-probe.mjs` — the probe (writes the state file; `--check` validates offline)
- `docs/state/breadth-probe.json` — status, API, robots, reuse, date, final URL per row + ratios
- `docs/research/r686-breadth-probe.md` — findings and the ranked five
- `scripts/check-breadth-probe.mjs` — guard: 50+50 rows, every row has status/api/robots/date,
  and **no row is `reusable` without a quoted sentence or an explicit "no statement found"**

## Rules for this lane

Work only in `/work/wt-686` (branch `lane-686`). **Never push.** `/work/paystage` and `/work/ops`
are read-only. No secret is read or printed. No `npm ci` — the disk is at 97%, and this row needs
only `node`. Commit every ≤20 minutes.

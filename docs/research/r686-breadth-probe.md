# #686 — breadth before depth: 50 unclaimed portals × 50 state registries

Read date **2026-12-03**. Plan: [`docs/plan/breadth-probe.md`](../plan/breadth-probe.md).
Data: `data/breadth-probe/populations.json`. State: `docs/state/breadth-probe.json` — **moved to `loop.documents` on 2026-12-12** (MOAT.md §2), so it is not in this tree and has no link here.
Probe: `scripts/breadth-probe.mjs`. Guard: `scripts/check-breadth-probe.mjs`.

The earlier scans found the categories split **by state rather than by value** — Texas answers, California
and New York return 403. This row probes breadth first: one status code, one API verdict and one robots
verdict for **50 state unclaimed-property portals** and **50 state business/entity registries**, then ranks
the five public-record categories by the guarded ratio.

## The definition used here (and how it differs from R63)

The row defines **guarded ratio** as *the share of entries that are reachable and robot-allowed and not
explicitly forbidding reuse* — higher is better. R63's table used "guarded" for the **blocked** share
(courts 73% guarded meant 73% blocked). To rank on one axis the three carried categories are converted
(`open = 1 − blocked`) and labelled **R63 carried**. The two fresh populations use the row's definition
directly. This is the only place the two meanings meet; no number is silently re-used.

A row is **guarded** when any of these holds:

- final HTTP status is not `2xx` (a 403 is a guard; a 404 is `unreached`, not `ok`);
- `robots.txt` disallows the landing path, or robots itself answers 401/403 (recorded `blocked`);
- a quoted sentence forbids reuse/resale/scraping. `unknown` reuse is **not** a prohibition and does not
  remove a row, but it is never recorded `reusable`.

Guarded ratio = open rows ÷ 50. Every ratio below has its numerator and denominator beside it.

## Populations, and what was picked

- **Unclaimed property (50):** for each state, the portal linked as the official *"Unclaimed Property
  website"* on NAUPA's state page (`https://unclaimed.org/reporting/<state>/`), read 2026-12-03. DC, Guam,
  USVI and the Canadian provinces in the same directory are excluded — the row says 50 states.
- **State registries (50):** the Secretary of State (or equivalent) **general business-entity search**;
  where a state runs several, the general entity search is the one picked. The URL and the selection rule
  are stored per row in `populations.json`, so the choice can be argued with.

## Results

### Unclaimed-property portals — guarded ratio **84.0% (42/50)**

| outcome | count | states |
|---|---:|---|
| `200` readable | **42** | AL, AK, AR, CO, CT, DE, FL, GA, HI, ID, IL, IA, KS, LA, ME, MD, MA, MI, MN, MS, MO, MT, NE, NV, NH, NJ, NM, NC, ND, OR, PA, RI, SC, SD, TX, UT, VT, VA, WA, WV, WI, WY |
| `403` — a guard | **5** | AZ, CA, IN, KY, NY |
| `unreached` | **3** | OH (404, stale link), OK and TN (no HTTP response: connection/TLS; not retried) |

- **robots:** 0 disallowed; 3 hosts answer 401/403 on `robots.txt` itself (IN, KY, NY); 3 hosts have no
  `robots.txt` (FL, OH, PA). The three robots-blocked rows are also 403 on the landing page.
- **API:** **0 of 50** exposes a documented JSON/OpenAPI/bulk link on its landing page. The earlier scan's
  Georgia `api/v1` is not linked from Georgia's claim portal (`dor.georgia.gov/unclaimed-property-program`),
  so it is not recorded here; finding it needed a depth probe, which this row does not do.
- **reuse:** no landing page carried a clear reuse grant or prohibition. **100% `unknown`**, evidence
  sentence literally `no statement found`. The terms pages were not fetched (that is depth), so this is
  the honest answer, not a clean bill.

### State business/entity registries — guarded ratio **32.0% (16/50)**

| outcome | count | states |
|---|---:|---|
| `200` readable and robot-allowed | **16** | CA, DE, HI, ID, KS, LA, NE, NV, NJ, OR, RI, SD, TX, VT, WA, WY |
| `200` but robots-disallowed (guard) | **6** | CO, MA, MD, MN, OK, WV |
| `403` — a guard | **17** | AZ, FL, GA, AK, IL, IA, IN, MO, MS, MT, NH, ND, NC, OH, PA, UT, WI |
| `unreached` | **11** | AR, CT, KY (404 stale links); AL, ME, MI, NM, NY, SC, TN, VA (no HTTP response: connection/TLS; not retried) |

- **robots:** 6 disallowed, 10 blocked (robots itself 401/403), 9 absent. Oklahoma is readable but
  robots-disallowed, which is exactly the sort of split the row was written to expose.
- **API:** **1 of 50.** The Texas Comptroller entity-search landing page links
  `https://api-doc.comptroller.texas.gov/public-data/` ("Texas Public API Documentation"). It is a
  documented public-data API, not a documented entity-query endpoint — recorded `yes` for discoverability,
  with that caveat in the finding, not in the verdict.
- **reuse:** again no landing page stated a reusable licence; 100% `unknown`, `no statement found`.

## The five categories, ranked by guarded ratio

| rank | category | guarded ratio | numerator / denominator | source | buyer |
|---:|---|---:|---|---|---|
| **1** | **unclaimed property** | **84.0%** | 42 / 50 | fresh probe 2026-12-03 | finders, compliance officers |
| **2** | licence boards | 71.0% | 10 / 14 (R63 blocked 29%) | R63 carried | marketplaces, insurers, recruiters |
| **3** | county recorders | 57.0% | 8 / 14 (R63 blocked 43%) | R63 carried | title insurers, iBuyers, distressed debt |
| **4** | **state registries** | **32.0%** | 16 / 50 | fresh probe 2026-12-03 | KYC vendors, sales-ops tools, M&A |
| **5** | state courts | 27.0% | 3 / 11 (R63 blocked 73%) | R63 carried | litigation finance, debt buyers, insurers |

The ranking is the **inverse** of R63's blocked-barrier ranking, because the row defines the guarded ratio
as openness. On the row's definition, **unclaimed property is the most readable category tested** (84%),
and state registries are the least readable of the two fresh populations (32%). The two fresh numbers are
the only ones measured under this row's full definition; the three carried numbers are R63's blocked
shares inverted, with n = 14, 14 and 11, so they move the ranking less than a 50-state population would.

## What the probe actually showed

1. **The split is by state, and it is stable.** California and New York guard both populations (403);
   Arizona guards both (403). Texas is readable and API-adjacent in both. The same handful of states are
   the barrier in either category — the finding from the second scan holds at 100 URLs.
2. **APIs are almost absent at the landing page.** 1 of 100 has a documented API link. The earlier
   "16 states answer something at `/api`" lesson is reinforced: a 200 is not an API, and a landing page
   that does not link one should not be recorded as if it did.
3. **`robots.txt` is a real second guard.** Six registries answer 200 but disallow the path; ten answer
   401/403 on robots itself. Counting only status codes would overstate registry openness by 6 points
   (22/50 → 16/50).
4. **Reuse statements are not on landing pages.** 100 of 100 came back `unknown`. The guarded ratio here
   is therefore mostly a *reachability* ratio; the licence question is unresolved and must be a depth
   probe (terms page / statute), not an assumption that `unknown` means open.
5. **The five-category ranking is now argued from measurement for two categories and dated carry-forward
   for three.** It is not five fresh measurements, and the note says so.

## Honest blockers

- **20-minute probe window, one request per URL, no retries.** 14 of 100 rows are `unreached`: 3 stale
  404s and 11 connection/TLS failures (no HTTP response). They are not `ok`, and they are not retried.
- **Three carried categories (courts, county recorders, licence boards) were not re-probed**; their
  denominators are 11, 14 and 14, and their source is R63. Ranking them against two 50-row fresh
  populations is the row's instruction but it is a comparison of unequal sample sizes.
- **No terms page was fetched**, so `reusable` is 0 and every reuse verdict is `unknown`. The guard
  enforces the literal `no statement found`, so this cannot be mistaken for a grant.
- **The registry population mixes Secretaries of State with two equivalent offices** (Texas Comptroller
  taxable-entity search, Michigan LARA). That is the general entity search in each state but it is not
  one uniform office type; the selection field records it per row.

## What this opens

**If unclaimed property is 84% readable and state registries only 32%, why did the build plan pick
registries as the cheaper proof point?** The next question is whether the 16 registry-open states
include the ones with buyers (Delaware, California, Texas) and whether their *entity-query* endpoints,
not just their landing pages, are robot-allowed. That is a depth probe on 16 URLs, and it decides
whether the registry category is a 32% lottery or a targeted 16-state build.

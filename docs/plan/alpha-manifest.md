# #685 — the alpha manifest: score 150 public data sources

## What this is for

The operator said on 2026-12-03: **focus on sources to investigate for new alpha, not x402
questions** — which datasets can be wrapped and distributed quickly, by reproducing or deriving
something an agent would pay for. This plan scores **150** real public data sources on buyer
value, history depth and first-record effort, and carries the top ten into
`docs/research/r685-alpha-manifest.md` with what each would become. No backlog row is filed: the
top ten are the operator's decision.

## Population: where the 150 come from

Two lists, both recorded per row. Nothing is invented, and no row enters the manifest without a
`population.source` naming the list and a `population.listUrl` that a reader can open.

1. **CKAN catalogue scan — 100 rows, from two lists in the same catalogues.**
   - **40 rows reused from `/work/ops/docs/state/goldmines.json`** (read-only, 700 CKAN datasets
     already scored on 2026-12-02 by `scripts/goldmines-scan.mjs` from `catalogue.data.govt.nz`
     and `data.gov.ie`). Deterministic: sort by the goldmines total desc, then metadata age asc,
     then id, at most **2 datasets per publishing organisation**.
   - **60 rows from a fresh CKAN `package_search` run on the same two catalogues**, across 16
     themes (company, business, finance, health, transport, energy, environment, procurement,
     statistics, population, housing, education, tourism, agriculture, water, employment), at
     most 2 per organisation. The goldmines 700 are only the top-scored 300 per catalogue, so
     this is how the population reaches datasets the earlier scan never ranked — and it stops
     the 100 being 100 council parks. Each row records the catalogue base, the search URL, the
     CKAN dataset id and URL, and whether it also appears in goldmines.
2. **Official registers and first-party providers — 50 rows.** A curated list in
   `scripts/lib/alpha-sources.mjs`, each entry naming its own register/provider, its access URL,
   its terms/licence URL and its history URL. These are the sources a derived record could
   plausibly be sold from (company registries, sanctions lists, statistics APIs, patents,
   procurement, health, scholarship, market data). The list is a **candidate list**, not a
   verdict: an entry that needs a key, a login or a contract is scored `no access route` or
   `restricted`, not worked around.

Rows are keyed by `id`; duplicates across the two lists are dropped by URL host+path. The run
reports the number actually probed and never pads: if the window closes early the remainder are
emitted with `probe.status = "unprobed"` and empty fields, and the note says so plainly.

## A scan per source

One bounded GET (15 s timeout, identifying user agent, no cookies, no key, no login, no captcha,
no paid API) against the source's own page, plus one `robots.txt` fetch per host (cached). Each
row records:

| field | content |
|---|---|
| `access` | exact URL, method, how it was reached (HTTP status, redirect, datastore/API/plain file), formats seen |
| `robots` | `allowed` / `disallowed` / `absent` / `unreadable`, the matched directive, the robots URL |
| `obstacle` | one line: none found / terms unstated / key required / login required / captcha / robots disallow |
| `resale` | `open` / `restricted` / `unknown`, plus the **exact sentence**, its URL and the read date |
| `history` | earliest year the source itself states, the **exact sentence/field**, its URL, and the bands below |
| `effort` | roughly the hours to a first record, the reason, and the estimator basis |
| `probe` | `ok` / `partial` / `unprobed` / `error` with the HTTP status or error text |

Fetched bytes are turned into text (`<script>`, `<style>` and tags stripped); a sentence is
always a contiguous span of that text, so the quote is checkable against the page.

## Scoring

### The four axes are reused verbatim

`buyerValue` is exactly `scoreCandidate()` from `scripts/lib/harvest-seeds.mjs` — usefulness
(machine formats), freshness (metadata age), cost (datastore/API present) and licence — each
0–3, `total` 0–12. No second vocabulary: the alpha manifest imports the function, and the guard
re-computes every row's four axes from the stored signals.

One normalisation is documented rather than hidden: `scoreCandidate`'s `OPEN_LICENCES` regex
matches `CC-BY`/`CC0`/`OGL` tokens but not the spelled-out "Creative Commons Attribution" that
CKAN pages print. The scanner therefore passes the quoted licence sentence to
`licenceTokenFromSentence()`, which rewrites "Creative Commons Attribution 4.0" → `CC-BY 4.0`
and nothing else. The raw sentence is stored beside the normalised token, so the mapping is
auditable and `harvest-seeds.mjs` itself is untouched.

### The two axes the row names

| axis | 3 | 2 | 1 | 0 |
|---|---|---|---|---|
| `history` (depth) | source states coverage ≥ 10 years | 5–9 years, or "since 2015"-style | < 5 years, current-only, or a one-off snapshot | no statement found |
| `effort` (inverse: quicker = better) | ≤ 1 h to a first record | 1–3 h | 3–8 h | > 8 h, or no route |

`history` is taken only from the source's own statement (a date range in its title, description
or temporal field) and stored with that sentence and URL. `effort` is an **estimate**, not a
measurement: it is derived from the access shape with a stated basis —

- datastore/API returning JSON in one call: 1 h;
- a single CSV/JSON/XML file download: 2 h;
- several resources or a paginated API: 3 h;
- arcgis/geospatial service or a ZIP of shapefiles: 4 h;
- HTML/PDF only, needs parsing or OCR: 8 h;
- key/login/contract: not estimated, `no access route`/`restricted`.

The estimator is a function, one basis string per band, so two runs price a source the same way
and a reader can argue with the basis rather than the number.

### Combination, and why the new axes cannot silently dominate

```
rankScore = 12 × buyerValue + 3 × history + 3 × effort      (max 162)
```

The four reused axes carry **two-thirds** of the weight (12 of 18 scale points) and the two new
axes one-third. The ordering is checkable: the best possible four-axis score with both new axes
at zero is `12×12 = 144`; a source three points weaker on the four axes with both new axes
perfect scores `12×9 + 6 = 114`. Because 6 < 12×3, **the new axes can never overturn a
three-point buyer-value gap**. The note states this bound, and a test asserts it. Ties are broken
by buyerValue, then history, then effort, then id — so a high-effort, deep-history source never
outranks a more valuable one on the strength of the new axes alone.

## Resale status: never `public` unless the sentence was read

The vocabulary is `harvest-seeds`': `open` / `restricted` / `unknown`, decided by
`classifyResale()` — a **prohibition wins over a grant**, no sentence at all is `unknown`, and
`unknown` is a complete answer. "Public" is not a status word in this manifest. A row is
described as publicly redistributable *only* when its `resale.sentence`, `resale.sourceUrl` and
`resale.readAt` are all present and non-empty, and the guard fails any row that says "public"
without them. A licence **title** counts as a grant sentence only when it is the source's own
stated licence (e.g. "License Creative Commons Attribution 4.0 International" printed on the CKAN
dataset page); a licence code remembered from metadata does not.

Three shapes are recorded as obstacles rather than worked around: a key-gated API
(`no access route`), a contract that forbids on-sale (`restricted`), and a register of
identifiable individuals (`personal data`, excluded — as the Italian tribunals were). The last
is checked by title/description terms (electoral roll, register of members, licence holders,
beneficiaries, "names and addresses") and those rows are excluded from the top ten regardless of
score.

## Deliverables

- `docs/state/alpha-manifest.json` — 150 rows, all fields above, plus population provenance,
  the rubric, and a summary that counts probed/unprobed and each status.
- `docs/research/r685-alpha-manifest.md` — the top ten: what the source is, the derived record,
  resale status, effort, and why an agent would pay for that specific record.
- `bin/alpha-manifest.mjs` — the scanner (`--refresh` fetches, `--check` is offline).
- `scripts/lib/alpha-sources.mjs` — the curated candidate list and the two new axes, imported by
  the scanner, the guard and the tests.
- `scripts/alpha-manifest.test.mjs` — fixtures for the axes, the combination bound, resale and
  the personal-data exclusion; wired into `ci-local`.
- `scripts/check-alpha-manifest.mjs` — the offline guard: 150 rows, every row carrying
  access/resale/history/effort, no `open`/public claim without sentence + URL + date, no
  personal-data row in the top ten.

## Rules of the run

- Work only in `/work/wt-685` on `lane-685`. **Never push.** `/work/paystage` and `/work/ops`
  are read-only.
- Step zero (this file) is committed before any code; commit every ≤ 20 minutes.
- `npm ci` before the gate; the gate is `node scripts/ci-local.mjs` from a full install.
- Two-hour probing target. Rows not reached are `unprobed` with empty fields — never a guessed
  field, never a name without a list behind it.
- No paid API, no login, no captcha, no register of identifiable individuals.

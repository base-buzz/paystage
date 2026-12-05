# #693 — Oklahoma unclaimed property: 1,000-row sample against the live search

Read date **2026-12-05**. Sample: [`data/r693/ok-sample.json`](../../data/r693/ok-sample.json).
Sampler: [`scripts/r693-ok-sample.mjs`](../../scripts/r693-ok-sample.mjs).
Lookup driver: `scripts/r693-ok-lookup.mjs` (WIP).

Status: **in progress — source and sample recorded; live lookups running.** The match rate and the
parser-plan answer are added below only when the 1,000 lookups have finished.

## 1. The source (exact, as fetched)

Oklahoma's free owner-level CSV is served from the state's current unclaimed-property portal
`yourmoney.ok.gov` (an Angular SPA behind CloudFront), not from the legacy `treasurer.ok.gov` host.

| fact | value |
|---|---|
| URL | `https://yourmoney.ok.gov/upd-property-records/RegularFinderFile_20261029.csv` |
| HTTP status | `200`, `content-type: binary/octet-stream` |
| Bytes | **472,620,888** (same size the row records at 2026-12-02 — unchanged) |
| `Last-Modified` | `Thu, 29 Oct 2026 14:15:18 GMT` |
| Fetched | **2026-12-05T02:45Z** |
| SHA-256 of the file | `e1657ff0594ed50b607676cfbb05a7e972681d14cbbd28ccc70eb26f8b340c54` |
| Served by | `AmazonS3` object through CloudFront, `accept-ranges: bytes` |

Notes:

- `https://www.ok.gov/`, `https://treasurer.ok.gov/` and the old IPs answer **no HTTP response at all**
  from this container (connect timeout after 25 s), so "the URL has changed" is not an inference from a
  404 — the old host is unreachable and the portal moved to `yourmoney.ok.gov`.
- `yourmoney.ok.gov` and the CSV are reachable and unauthenticated. The file is 20 fields wide and
  carries `PropertyID, OwnerName, OwnerCity, OwnerState, RemainingCash, HolderName, ReportYear` among
  others (exact column list is stored with the sample).
- The published file advertises its own vintage in the name (`20261029`); the bytes fetched on
  2026-12-05 are that 2026-10-29 build, not a later regeneration.

## 2. The sample: 1,000 rows, deterministic from the seed

The source has **2,000,784 data rows** (header excluded). The sample is defined by a hash ranking, not
by a random draw whose state has to be remembered:

```
score(row) = SHA-256("<seed>:<PropertyID>")            seed = r693-ok-2026-12-05
sample     = the 1,000 rows with the smallest score    ties: CSV row order ascending
```

Reproduce with:

```
curl -o /tmp/r693/RegularFinderFile_20261029.csv \
  https://yourmoney.ok.gov/upd-property-records/RegularFinderFile_20261029.csv
node scripts/r693-ok-sample.mjs --csv /tmp/r693/RegularFinderFile_20261029.csv \
  --seed r693-ok-2026-12-05 --n 1000 --out data/r693/ok-sample.json
```

The same file and the same seed produce exactly the same 1,000 `PropertyID`s; a changed source is
detectable by the recorded SHA-256. No `shuf`, no unrecorded RNG.

## 3. The live search (method, as executed)

- Portal: `https://yourmoney.ok.gov/app/claim-search`, form fields **Last or Business Name**
  (required), First Name, City, Zip Code, Property ID.
- Lookups use **name + city**; the search form has **no amount field**, so the row's "amount range" is
  checked against the amount returned by the lookup, not submitted as a query filter. This is recorded
  as a deviation, not silently substituted.
- The search endpoint is `POST /SWS/properties` with header `X-SWS-Turnstile-Token`; it answers `403`
  with a Turnstile failure body when the token is absent. The driver uses the site's own Turnstile
  widget in a real Chromium over CDP (one human-verification click per challenge), then reads the
  search result. Per-lookup state: `answered` / `no match` / `error` with route and status.
- Match criterion: the live result contains the sampled `PropertyID` with `RemainingCash` equal to the
  CSV amount. That is stricter than name-only matching and makes "stale file" claims field-level.

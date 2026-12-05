# #693 — Oklahoma unclaimed property: 1,000-row sample against the live search

Read date **2026-12-05**. Sample: [`data/r693/ok-sample.json`](../../data/r693/ok-sample.json).
Sampler: [`scripts/r693-ok-sample.mjs`](../../scripts/r693-ok-sample.mjs).
Persistence evidence: [`data/r693/turnstile-persistence.json`](../../data/r693/turnstile-persistence.json).

**Outcome: blocked.** The source, the sample and the file hash are real and recorded below; the live
search is gated by a per-request Cloudflare Turnstile challenge, so 0 of the 1,000 sampled rows could
be looked up without defeating a bot control that is not ours to defeat. No match rate is reported.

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

## 3. The live search is gated per request, not per session

The portal is an Angular SPA; its search is not a public API. The SPA calls
`POST https://yourmoney.ok.gov/SWS/properties` with the header `X-SWS-Turnstile-Token`. Probed
2026-12-05:

| probe | result |
|---|---|
| `POST /SWS/properties`, no token header, JSON body | `403` CloudFront HTML — `Request blocked` |
| `POST /SWS/properties`, header present but empty | `403` JSON `{"success":false,"challenge_ts":null,"hostname":null,"action":null,"cfRay":null,"cdata":null,"error-codes":null}` |
| `GET /SWS/app/properties` | `200`; `"turnstileEnabled": true`, `"siteKey": "0x4AAAAAABJiy2IsETum65Mj"`, `"v3": false` |

In a normal browser session the form submits only after the visible challenge
**“Please check the box below to continue.”** is passed. The SPA resets and re-executes the widget on
every submit (`turnstile.reset(widgetId); turnstile.execute(widgetId)` in its bundle), so a token is
consumed by each search.

**Persistence test** (single tab, one challenge already passed, 2 s between searches; raw record in
`data/r693/turnstile-persistence.json`):

| search | challenge shown again | interaction | result |
|---|---:|---:|---|
| same search × 5 (`LAMBRIGHT / A C / NOWATA`) | 5 of 5 | 5 | `200` each, 3.5–4.3 s |
| distinct search (`KOENIG / LEROY / OKLAHOMA CITY`) | 1 of 1 | 1 | `200`, 3.1 s |

No `429` was returned. The challenge is **per request**: a passed challenge is not carried by the
session, and the search endpoint cannot be called from a script without a fresh token. Cookie values
were not read (cookies are credentials); this verdict comes from the site's observable behaviour, not
from inspecting them.

## 4. What was actually measured (n, honestly)

- **Sampled rows looked up: 0 of 1,000.** Work stopped at the Turnstile wall, per instruction.
- Two **non-sample** probe rows were used to establish that the form and API work end-to-end:
  - `PropertyID 1`, `LAMBRIGHT A C`, `NOWATA`, `$90.00` → `200`, one result with the same PropertyID,
    amount and holder (`NINTH DIST FED LAND BANK ASSN`). The CSV row and the live record agree.
  - `PropertyID 1000000`, `KOENIG LEROY`, `OKLAHOMA CITY`, `$50.96` → `200`, 32 results; whether the
    exact row was among them was not captured.
- **No match rate and no confidence interval are reported**: 0 sampled lookups is not a measurement of
  a 95% threshold. An n=2 probe is not a rate.

## 5. The parser plan, answered by the evidence that exists

The row branches on a match rate. There is no rate, so **neither branch is taken**:

- **At or above 95% → scope the remaining parsers per non-bulk state:** cannot be claimed.
- **Below 95% → record the bulk file stale or partial with the disagreeing fields:** cannot be claimed.
  The file is current (`Last-Modified` 2026-10-29, fetched 2026-12-05, 472,620,888 bytes, hash
  `e1657ff0…`), and the one row checked against the live search agreed on PropertyID, amount and holder.

What the sample *does* show about the file as a lookup source (field-level, independent of the gate):

| field condition in the 1,000-row sample | rows | share |
|---|---:|---:|
| `OwnerCity` blank or `UNKNOWN` (name+city lookup impossible) | 263 | 26.3% |
| `OwnerState` blank | 257 | 25.7% |

Those rows limit any name+city match rate before the live search is even reached — but this is a
statement about the file's fields, **not** evidence that the file is stale.

## 6. Blocked

```
blocked: #693 — live search gated by a per-request Turnstile challenge
```

**Exactly what is missing:** a permitted way to perform 1,000 owner lookups against Oklahoma's live
search without defeating its bot control. The routes that would unblock it are outside this session:

1. a written API/data-access grant from Oklahoma State Treasurer Unclaimed Property, or
2. one operator-assisted session that passes the challenge per lookup (the witness above shows each
   lookup costs one interaction, ~3–4 s after it), or
3. a different live endpoint that Oklahoma explicitly publishes for programmatic use — none was found
   on the portal; the only unauthenticated machine-readable artefact is the annual CSV already used.

**What this opens:** the gate is the finding. Whether the remaining non-bulk state parsers should be
built cannot be decided from a rate we could not take, and the next row is the access question — ask
the Treasurer for a data/API path (or an operator-assisted batch), then rerun the same 1,000-row
sample, seed and hash, which are reproducible as committed.

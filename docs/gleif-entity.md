# GLEIF name → legal entity (`GET /v1/gleif/entity`)

One company legal name in; one dated entity record out: LEI, legal name, jurisdiction, registration
status, ultimate parent, and the Golden Copy publish date of the index it came from.

- **Upstream:** GLEIF's Global LEI Index, `https://api.gleif.org/api/v1/lei-records`.
- **Keyless and CC0.** No key, no login, no paid tier.
- **Price:** $0.05 per **resolved** entity ($0.050000 USDC, 50,000 atomic). A name that does not
  resolve to exactly one entity is answered before payment and costs nothing.

## What it returns

A single resolved entity:

```json
{
  "query": "GitHub, Inc.",
  "lei": "6354003LMZZAKOPXLX69",
  "legalName": "GITHUB INC",
  "jurisdiction": "US-DE",
  "registrationStatus": "ISSUED",
  "ultimateParent": { "lei": "INR2EJN1ERAN0W5ZP974", "legalName": "MICROSOFT CORPORATION", "jurisdiction": "US-WA" },
  "ultimateParentStatus": "resolved",
  "goldenCopyPublishDate": "2026-12-05T00:00:00Z",
  "source": { "…": "licence, licence sentence, rate-limit sentence, URLs and readAt" },
  "fetchedAt": "2026-12-05T13:00:00.000Z",
  "cached": false,
  "provenance": {
    "source": "https://api.gleif.org/api/v1/lei-records",
    "version": "2026-12-05T00:00:00Z",
    "readAt": "2026-12-05T13:00:00.000Z"
  },
  "match": { "method": "exact_normalised_legal_name" },
  "limits": ["…"],
  "access": { "paid": true, "price_atomic": "50000", "network": "eip155:8453" }
}
```

`provenance` is the three-field check: `source` is the GLEIF index URL, `version` is GLEIF's own
Golden Copy publish date for the snapshot the record came from (`null` if GLEIF supplied none, never
a composed string), and `readAt` is when this host read the record — the resolution's `fetchedAt`,
which for a cached answer is the original read time, never the time the response was generated.

`ultimateParent` is only ever a GLEIF record. When GLEIF records a reporting exception the field is
`null`, `ultimateParentStatus` is `reporting_exception`, and the exception URL is returned —
a reporting exception is not the same as "no parent", and the response says which one it is.

## Failure modes (none of them charged)

| Case | HTTP | Body |
|---|---|---|
| Name not in the index | `404` | `error: "not_found"`, the query echoed, `source`, `fetchedAt`, and `provenance` with `version: null` |
| Search matched but no single legal name | `409` | `error: "ambiguous"`, up to 5 candidates, `candidate_count`, `more_candidates` |
| GLEIF slow, 429, 5xx or unreachable | `503` | `error: "upstream_unavailable"`, `is_retriable: true`, `retry_after_seconds: 30` |
| Missing or invalid `name` | `400` | `error: "gleif_name_required"` / `"gleif_invalid_name"` |

**No silent pick.** `found` requires exactly one returned record whose legal name equals the query
after case, punctuation and whitespace normalisation (`Apple Inc.` = `APPLE INC`; `Apple` ≠
`Apple Inc.`). Zero exact matches with near matches is `ambiguous`, not a best guess. Legal-form
suffixes are **not** rewritten (`Ltd` is not silently treated as `Limited`), because that is a guess
about the register. GLEIF's own caveat is carried in `source.fuzzyMatchingCaveat`.

## Cache and timeout

- Every upstream call runs inside one 4,000 ms deadline for the whole resolution (search +
  ultimate-parent read). `GLEIF_TIMEOUT_MS` overrides it. There is no request path that waits on
  GLEIF without a deadline.
- Results are cached per isolate: **found 24 h** (Golden Copy is published daily), **not_found /
  ambiguous 6 h**, **upstream_unavailable 30 s**. Concurrent identical lookups share one in-flight
  request. A fresh paid call against a miss reads no upstream bytes, and the response says
  `cached: true`.
- A 429 is treated as `upstream_unavailable`, not retried in a loop.

## Quoted from GLEIF

All three sentences were read on **2026-12-05** and are constants in
`apps/hosted/src/gleif/client.ts`:

- Licence (CC0 1.0): *"The data on GLEIF's website is provided under a Creative Commons (CC0)
  license."* — <https://www.gleif.org/en/about/open-data>
- Rate limit: *"Rate limiting is currently set at 60 requests, per minute, per user, for all users."*
  — <https://api.gleif.org/docs>
- Fuzzy matching: *"Fuzzy matching of any given data field is based on statistical similarity and
  does not guarantee that the LEI belongs to the legal entity you are searching for."* —
  <https://api.gleif.org/docs>

## What this route does not claim

It does not verify that the entity exists, is solvent, is active in any commercial sense, or is the
entity the caller meant. It does not score a match. It does not claim GLEIF's coverage is complete or
its data accurate beyond "this is what GLEIF published on the Golden Copy date shown". `fetchedAt`
is when this host read the record; `goldenCopyPublishDate` is GLEIF's. CC0 requires no attribution,
but the source object carries it anyway so a reader can re-check every field.

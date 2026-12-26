# OFAC watchlist dataset handler (#2091)

The OFAC SDN list is a 5.87 MB public-domain CSV with no query API. It cannot be served by a `fetch:<url>` handler
(the reply cap is 64 KB and the file is ~90× that) and a `snapshot:` registration is refused today. The watchlist
shape is therefore a **data-resident dataset handler**:

```
handler: dataset:ofac-watchlist
call:    GET /api/hosted/<slug>?name=<person or entity name>
```

`POST /api/hosted` accepts `dataset:ofac-watchlist` (unknown dataset ids are refused with a 400). Serving a call
loads the committed snapshot `apps/console/data/ofac-watchlist.json` and matches server-side; it never fetches
`SDN.CSV` per call. `scripts/build-ofac-watchlist.mjs` builds the snapshot from the publisher's bytes.

## Source and stored fields

Source URL: `https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV`
(USA Government work, public domain; no licence fee or attribution requirement — non-endorsement applies).
The snapshot records the source URL, SHA-256, byte size, publisher date, list version
(`ofac-sdn@<date>+<sha256[0..12]>`) and build timestamp.

Each record carries:

| field | source |
|---|---|
| `record_id` | SDN `ENT_NUM` (`ofac-sdn:<n>`) |
| `name` | SDN `SDN_Name` |
| `aliases` | `a.k.a.` / `f.k.a.` / `n.k.a.` entries quoted in SDN `Remarks` |
| `programs` | SDN `Program`, split on `] [` into codes (`[]` when the publisher gives `-0-`) |
| `kind` | SDN `SDN_Type` mapped to `individual`/`entity`/`vessel`/`aircraft`, else `unknown` |
| `list`, `list_version`, `source_url`, `source_sha256`, `source_date`, `dataset_built_at` | snapshot metadata |

## Match contract

- **Normalisation:** NFKD, strip combining diacritics, lowercase, remove apostrophes (`'`, `’`, `` ` ``), replace
  non-alphanumeric runs with a space, trim and collapse whitespace.
- **Exact band:** normalised full-string equality against the primary `name` or any alias. When any exact match
  exists, only exact matches are returned.
- **Fuzzy band:** only when there are zero exact matches. Token containment: both sides need at least two distinct
  tokens, one token set must contain the other, and Sørensen–Dice over distinct tokens must be `>= 0.8`. A one-word
  query cannot trigger a fuzzy hit.
- **Every hit states** `matched_on` (`name` or `alias`), the original `matched_value`, `band`, `score`, the record's
  aliases/programs/kind, and all source fields. Exact matches sort before fuzzy; results cap at 10 with `truncated`.
- **No-match** returns `verdict: "no-match"` together with `versions_checked`, `dataset_built_at` and the contract.
- **False positives:** a name match is a screening signal, not identity proof. Common names and shared aliases
  produce false positives; check the record id, program and source record before acting. This is not legal advice
  and not a substitute for a compliance provider's screening.

The response includes `match_contract` with these rules verbatim on every answer; `describeHandler` carries the
one-line version on the `/operators` listing.

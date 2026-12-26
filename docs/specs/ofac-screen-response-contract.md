# OFAC name-screen response contract (#2096)

**2026-12-26.** Written before the data-resident handler (#2091) so the screen cannot return a risk score or an
unscoped no-match. The screen is a **candidate list for review**, not a determination and not a clearance. It reads
one stored snapshot of **OFAC SDN + consolidated non-SDN, US programmes** and returns the candidate rows the list
supplies, with the field that matched and the fields needed to dismiss a false positive.

Sources: `SDN.CSV` (19,635 entries), `ALT.CSV` (20,246 aliases on 8,895 entries), `ADD.CSV` (25,285 addresses) and
`CONS_PRIM.CSV` (487 consolidated non-SDN rows), all public-domain US Government files with no query API (~8.91 MB).
See R949 (`docs/research/r949-…` in ops) and the data snapshot owned by #2091 (`apps/console/data/`).

| Where | What |
|---|---|
| Contract types + validator | `apps/console/src/lib/ofac-screen-contract.ts` |
| Screen implementation | `apps/console/src/lib/ofac-screen.ts` |
| Tests | `apps/console/tests/ofac-screen-contract.test.ts` |

## Wording

Every answer carries the exact lowercase wording, derived from the verdict and the snapshot date by
`ofacScreenWording()`:

| verdict | wording |
|---|---|
| `possible_match` | `possible match — review as of <YYYY-MM-DD> (OFAC SDN + consolidated non-SDN, US programmes)` |
| `no_match` | `no match as of <YYYY-MM-DD> (OFAC SDN + consolidated non-SDN, US programmes)` |

`<YYYY-MM-DD>` is the **snapshot date** (the list's publication snapshot date), not the request time. Both answers
carry `snapshot_date` and `scope`, where `scope` is always the literal string:

```
OFAC SDN + consolidated non-SDN, US programmes
```

A no-match is a **scoped negative**, not a clearance: the list covers OFAC programmes only (US), transliteration and
alias gaps exist, and 55% of SDN entries have no alias. A missing, empty or undated snapshot fails closed
(`OfacScreenUnavailableError`) and is never turned into `no_match`.

## Top-level response

```json
{
  "schema_version": 1,
  "verdict": "possible_match",
  "wording": "possible match — review as of 2026-12-18 (OFAC SDN + consolidated non-SDN, US programmes)",
  "snapshot_date": "2026-12-18",
  "scope": "OFAC SDN + consolidated non-SDN, US programmes",
  "query": { "name": "AEROCARIBBEAN AIRLINES", "normalized": "aerocaribbean airlines" },
  "confirming_fields": [
    "ent_num", "name", "type", "programs", "aliases", "addresses",
    "remarks.dob", "remarks.pob", "remarks.nationality",
    "remarks.digital_currency_addresses", "matched_field", "matched_value",
    "method", "snapshot_date"
  ],
  "candidates": [],
  "candidate_count": 0,
  "truncated": false,
  "disclaimer": "a candidate is a possible match for review, not a determination; confirm or dismiss it from the candidate's confirming fields"
}
```

| field | rule |
|---|---|
| `schema_version` | `1` |
| `verdict` | `possible_match` when `candidates` is non-empty; `no_match` only when it is empty |
| `wording` | exact string above for the verdict and `snapshot_date`; never free-typed |
| `snapshot_date` | `YYYY-MM-DD`, **required on every answer including `no_match`** |
| `scope` | the literal scope above, **required on every answer including `no_match`** |
| `query` | `{ name, normalized }`, both non-empty strings |
| `confirming_fields` | the list of fields a reviewer uses to confirm or dismiss a candidate (same list on every candidate) |
| `candidates` | candidate rows; empty only for `no_match` |
| `candidate_count` | equals `candidates.length` |
| `truncated` | `true` when the candidate list was capped at 50 |
| `disclaimer` | for a possible match: not a determination; for no match: not a clearance |

### Errors, not empty answers

- Missing/empty/non-string `name`, or a name longer than 200 characters, is a request error
  (`OfacScreenInputError`, `screen_name_required` / `screen_name_invalid`).
- A missing, empty or malformed snapshot is `OfacScreenUnavailableError` (a 503-style failure in the handler),
  never `no_match`.

## Candidate list

Each candidate row is one OFAC list entry. **There is no score field** — no `score`, `risk_score`, confidence,
probability or similarity value, at any depth. The list comes from the publisher; it has no scores.

| field | source / rule |
|---|---|
| `ent_num` | publisher `ENT_NUM`, numeric string (e.g. `"36"`) |
| `name` | publisher primary name (`SDN_Name` / consolidated primary name) |
| `type` | `individual` \| `entity` \| `vessel` \| `aircraft` \| `unknown` |
| `programs` | publisher `Program` cell split into program codes (e.g. `CUBA`, `SDGT`, `RUSSIA-EO14024`); `[]` when `-0-` |
| `aliases` | `[{ "name": "…", "type": "aka" \| "fka" \| "nka" }]` from `ALT.CSV` / consolidated aliases |
| `addresses` | `[{ "address", "city", "state", "postal_code", "country" }]` from `ADD.CSV` / consolidated addresses; absent parts are `null` |
| `remarks` | `{ "dob": string[], "pob": string[], "nationality": string[], "digital_currency_addresses": string[], "raw": string }` parsed from the publisher remarks; DOB/POB are the fields that dismiss a common-name false positive |
| `title`, `vessel` | optional: SDN `Title`, and `vessel: { type, flag, tonnage, owner, call_sign }` when the publisher supplies vessel columns |
| `matched_field` | `name` \| `alias` — the field on this candidate that matched the query |
| `matched_value` | the original `name` or alias string that matched, before normalisation |
| `method` | `exact` \| `token` — exact normalised equality, or token-subset candidate (only when no exact candidate exists) |
| `snapshot_date` | same `YYYY-MM-DD` as the response |
| `confirming_fields` | names every field on this candidate a reviewer uses to confirm or dismiss it (the `confirming_fields` list) |

Matching normalises NFKD, strips combining diacritics, lowercases, removes apostrophes, turns non-alphanumeric runs
into spaces and collapses whitespace. **Exact** = normalised full-string equality against `name` or an alias (name
preferred at a tie). **Token** runs only when there are zero exact candidates and the query has at least two tokens:
every query token must appear in the candidate's name or alias tokens. Token candidates are a candidate list, not a
match — `"Mohammed Ali"` returns 26 candidates on the real list. Candidates sort deterministically by `ent_num`
(numeric ascending), never by a similarity or popularity figure; at most 50 rows are returned with `truncated: true`.

### Possible match — example

```json
{
  "schema_version": 1,
  "verdict": "possible_match",
  "wording": "possible match — review as of 2026-12-18 (OFAC SDN + consolidated non-SDN, US programmes)",
  "snapshot_date": "2026-12-18",
  "scope": "OFAC SDN + consolidated non-SDN, US programmes",
  "query": { "name": "AEROCARIBBEAN AIRLINES", "normalized": "aerocaribbean airlines" },
  "confirming_fields": [
    "ent_num", "name", "type", "programs", "aliases", "addresses",
    "remarks.dob", "remarks.pob", "remarks.nationality",
    "remarks.digital_currency_addresses", "matched_field", "matched_value",
    "method", "snapshot_date"
  ],
  "candidates": [
    {
      "ent_num": "36",
      "name": "AEROCARIBBEAN AIRLINES",
      "type": "entity",
      "programs": ["CUBA"],
      "aliases": [{ "name": "AEROCARIBBEAN", "type": "aka" }],
      "addresses": [{ "address": "Ave 23 y 12, Vedado", "city": "Havana", "state": null, "postal_code": null, "country": "Cuba" }],
      "remarks": { "dob": [], "pob": ["Cuba"], "nationality": ["Cuba"], "digital_currency_addresses": [], "raw": "POB Cuba; nationality Cuba" },
      "matched_field": "name",
      "matched_value": "AEROCARIBBEAN AIRLINES",
      "method": "exact",
      "snapshot_date": "2026-12-18",
      "confirming_fields": [
        "ent_num", "name", "type", "programs", "aliases", "addresses",
        "remarks.dob", "remarks.pob", "remarks.nationality",
        "remarks.digital_currency_addresses", "matched_field", "matched_value",
        "method", "snapshot_date"
      ]
    }
  ],
  "candidate_count": 1,
  "truncated": false,
  "disclaimer": "a candidate is a possible match for review, not a determination; confirm or dismiss it from the candidate's confirming fields"
}
```

### No match — example

```json
{
  "schema_version": 1,
  "verdict": "no_match",
  "wording": "no match as of 2026-12-18 (OFAC SDN + consolidated non-SDN, US programmes)",
  "snapshot_date": "2026-12-18",
  "scope": "OFAC SDN + consolidated non-SDN, US programmes",
  "query": { "name": "Zzzq Nonexistent Person Xyzzy", "normalized": "zzzq nonexistent person xyzzy" },
  "confirming_fields": [
    "ent_num", "name", "type", "programs", "aliases", "addresses",
    "remarks.dob", "remarks.pob", "remarks.nationality",
    "remarks.digital_currency_addresses", "matched_field", "matched_value",
    "method", "snapshot_date"
  ],
  "candidates": [],
  "candidate_count": 0,
  "truncated": false,
  "disclaimer": "no name or alias match against OFAC SDN + consolidated non-SDN as of the snapshot date; this is not a clearance — OFAC programmes only (US), transliteration and alias gaps exist"
}
```

## Guarantees and checks

`validateOfacScreenResponse()` / `assertOfacScreenResponse()` enforce the contract on every response the screen
returns (the screen asserts its own output before returning). They fail:

- any **score-like field name** at any depth — `score`, `scores`, `risk_score`, `riskScore`, `match_score`,
  `confidence`, `probability`, `similarity`;
- a **no-match answer without the snapshot date** or **without the scope**, or a wording that does not match the
  verdict and snapshot date;
- a `possible_match` with no candidates, a `no_match` with candidates, a candidate missing `ent_num`, `name`, `type`,
  `programs`, `aliases`, `addresses`, `remarks` (DOB/POB), `matched_field`, `method`, `snapshot_date` or any
  confirming field.

`apps/console/tests/ofac-screen-contract.test.ts` exercises both failure modes directly: a response with a
`risk_score` (top level and on a candidate) is refused, and a no-match answer missing the snapshot date or the scope
is refused. The screen itself never emits an empty `no_match` from an unavailable snapshot.

## Handler integration (#2091)

The data-resident handler (#2091) owns the stored snapshot and the HTTP route; it must not reshape the answer. It
loads the snapshot into this shape and calls `screenOfac(snapshot, name)`:

```ts
interface OfacScreenSnapshot {
  snapshot_date: string; // YYYY-MM-DD, the list's publication snapshot date
  records: Array<{
    ent_num: string;     // SDN ENT_NUM
    name: string;
    type: "individual" | "entity" | "vessel" | "aircraft" | "unknown";
    programs: string[];
    aliases: Array<{ name: string; type: "aka" | "fka" | "nka" }>;
    addresses: Array<{ address: string; city: string | null; state: string | null; postal_code: string | null; country: string | null }>;
    remarks: { dob: string[]; pob: string[]; nationality: string[]; digital_currency_addresses: string[]; raw: string };
    title?: string | null;
    vessel?: { type: string | null; flag: string | null; tonnage: string | null; owner: string | null; call_sign: string | null } | null;
  }>;
}
```

`screenOfac` throws `OfacScreenInputError` for a missing/empty/over-long name and `OfacScreenUnavailableError` for a
missing, empty or undated snapshot, so the handler maps those to 400 and 503 respectively and never returns
`no_match` for either. The 503 must not carry a `verdict`. The response from `screenOfac` is final: it already
satisfies `assertOfacScreenResponse` and carries the exact wording, snapshot date and scope.

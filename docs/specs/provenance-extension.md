# `paystage.provenance` — PayStage's extension for derived x402 data

**Status: PayStage's own convention, not an x402 standard.** R780 measured the x402 specification at
`coinbase/x402` main `26119fd9` on **2026-12-21**: v2 `ResourceInfo` carries `url`, `description`,
`mimeType`, `serviceName`, `tags` and `iconUrl`, and all nine published extension specs (`bazaar`,
`builder_code`, `eip2612_gas_sponsoring`, `erc20_gas_sponsoring`, `extension-auth-hints`,
`extension-offer-and-receipt`, `http-message-signatures`, `payment_identifier`, `sign-in-with-x`) carry
**no dataset source, version or as-of field**. v1's Bazaar `lastUpdated` was a catalog write time and is
gone from v2; the freshness-shaped fields that do exist — the signed offer's `validUntil` and the
receipt's `issuedAt` — date the offer and the payment, not the data. R780 also found the JSON Schema URL
cited by the earlier draft (`https://paystage.xyz/specs/paystage-provenance-1.schema.json`) returning
404. `#669`'s `snapshot_id`/source/date contract is our own convention. This document defines how we
expose it on an x402 challenge. If x402 publishes a standard provenance extension, adopt that and record
its spec version — we do not claim this is one.

**Why the readable sentence is also required (R501, 2026-12-17):** the x402 Bazaar catalog carries custom
extension keys (`builder-code`, `agentkit`, `price_usd`, `xrp_quote`, `x4o2-free-key`), so the structured
`paystage.provenance` object is carried to agents that read the Bazaar discovery API. x402scan's v2 response schema
currently allows only `bazaar` and strips the rest, and vAPI Call's listing model has no `extensions` field. The
discovery-index question is therefore an open test, not an assumption: **the structured object goes in the
Bazaar-carried `paystage.provenance` extension, and the same provenance is written as a human-readable sentence in
the resource `description`** for x402scan and vAPI Call. The x402scan passthrough PR is `#1527`; if maintainers
decline it, the `description` sentence remains the public fallback.

## Where it travels

On a v2 `402 Payment Required` challenge (`PAYMENT-REQUIRED` header, or the body when no header is present):

```json
{
  "x402Version": 2,
  "resource": { "url": "https://api.paystage.xyz/v1/intel402/seller", "description": "..." },
  "accepts": [ ... ],
  "extensions": {
    "bazaar": { "...": "unchanged x402 Bazaar discovery extension" },
    "payment-identifier": { "...": "unchanged" },
    "paystage.provenance": {
      "source": "apps/hosted/src/intel402-snapshot.generated.json",
      "datasetVersion": "intel402-seller-snapshot/v2",
      "as_of": "2026-12-01",
      "snapshotId": "intel402-seller-snapshot@2026-12-01#sha256:4af8349e2eb3c0c6afcf15543f46e6626d6b14d44e6fefd14fb132bb37b8147f"
    }
  }
}
```

The runtime value is the four-field object directly under `extensions["paystage.provenance"]` — **not** wrapped
in `{ info, schema }` — so a discoverer that preserves unknown extension keys can forward it without unwrapping.
The JSON Schema below is the contract; it is not embedded in every challenge header because the 402 header has a
byte ceiling (`scripts/check-provenance-extension.mjs` and the hosted header-size tests keep it bounded).

- **Carriers:** the 402 challenge's `extensions` map (the protocol slot), and the Bazaar discovery item's
  `extensions` object when the challenge is catalogued (R501 measured that carrier).
- **Human-readable track:** the resource `description` carries the same source, `datasetVersion` and `as_of` in a
  sentence, plus the words `paystage.provenance`, for directories that show only `description`.

## JSON Schema

Served at its canonical `$id`, **https://paystage.xyz/specs/paystage-provenance-1.schema.json**
(`apps/console/src/app/specs/paystage-provenance-1.schema.json/route.ts`), and on the API host at
**https://api.paystage.xyz/schema/paystage-provenance-1** (`apps/hosted/src/routes/well-known.ts`). Both
serve the same committed document, `paystage-provenance-1.schema.json`, checked against this block by
`scripts/check-provenance-extension.mjs`.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://paystage.xyz/specs/paystage-provenance-1.schema.json",
  "title": "paystage.provenance",
  "description": "PayStage's own extension naming the dataset a derived x402 answer came from. Not an x402 standard.",
  "type": "object",
  "additionalProperties": false,
  "required": ["source", "datasetVersion", "as_of", "snapshotId"],
  "properties": {
    "source": {
      "type": "string",
      "minLength": 1,
      "description": "The upstream source the answer derives from: a URL, a repo-relative artefact path, or a stable dataset name."
    },
    "datasetVersion": {
      "type": "string",
      "minLength": 1,
      "description": "The version or schema of the dataset/snapshot the answer was derived from, e.g. intel402-seller-snapshot/v2."
    },
    "as_of": {
      "type": "string",
      "pattern": "^\\d{4}-\\d{2}-\\d{2}(?:T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2}))?$",
      "description": "The one date: the date the data is true for, as an ISO-8601 date in UTC (YYYY-MM-DD). A full ISO-8601 datetime (e.g. 2026-11-20T00:00:00.000Z or an offset such as +13:00) is accepted on input and truncated to its UTC date by the reader. The published value is always YYYY-MM-DD. Non-dates such as rolling_probes or 2024 are rejected. This is the snapshot's own date, never the request, fetch or generation time; fetched_at/generated_at are optional metadata and never substitute for as_of."
    },
    "snapshotId": {
      "type": "string",
      "pattern": "^[a-z0-9][a-z0-9-]*@\\d{4}-\\d{2}-\\d{2}#sha256:[0-9a-f]{64}$",
      "description": "Content-addressed snapshot id in the #669 pattern: <slug>@<YYYY-MM-DD>#sha256:<64 hex>."
    }
  }
}
```

## Rules for the value

1. **The four fields are the whole object.** No extra keys; `additionalProperties: false`.
2. **`source` names the data, not the buyer.** For a committed artefact it is the repo-relative path (for the
   intel402 routes, `apps/hosted/src/intel402-snapshot.generated.json`).
3. **`datasetVersion` is the source's own version.** For intel402 it is the snapshot's `schema` field
   (`intel402-seller-snapshot/v2`), not a hand-typed release number.
4. **`as_of` is the one date we ask for and publish: the date the data is true for.** It is the snapshot's own date/time, never the request time. For intel402 it is the snapshot's
   `verifiedOn` (`2026-12-01`); the snapshot was generated `2026-11-30T22:00:37.633Z`.
   **`generated_at` / `fetched_at` are optional metadata beside `as_of`, never its value** (R850, #1863): a payload
   that carries only `fetched_at` or `generated_at` has no date we can publish as the date the data is true for.
   `scripts/check-provenance-extension.mjs` rejects a provenance value whose date is a metadata key, and
   `scripts/check-as-of-convention.mjs` holds the `fetched_at`-only fixture. The same rule is implemented once in
   `@paystage/ask` (`as-of.ts`) for the ask object.

### The one `as_of` format (#2022, R855)

- **The published format is an ISO-8601 date in UTC, `YYYY-MM-DD`** — the calendar date the data is true for.
  The publication rule is implemented by `normaliseAsOf()` in `apps/hosted/src/provenance-extension.ts`
  and mirrored by `normaliseAsOf()` / `parseAsOf()` in `packages/ask/src/as-of.ts` (and the
  import-free browser copy in `packages/ask/src/browser.ts`), held in step by the two checks below.
- **A datetime is accepted on input and truncated to its UTC date.** `2026-11-20T00:00:00.000Z` becomes
  `2026-11-20`; `2026-12-01T23:59:59Z` becomes `2026-12-01`; an offset datetime is converted to its UTC
  instant first (`2026-12-01T00:30:00+13:00` becomes `2026-11-30`, `2026-12-01T23:30:00-05:00` becomes
  `2026-12-02`). A datetime is never published as `as_of`.
- **The JSON Schema accepts a date or a datetime**, so a producer may send either; a reader truncates to the
  UTC date before publishing. A consumer of a published `paystage.provenance` sees only `YYYY-MM-DD`.
- **A normalised value names the raw shape it came from.** `normaliseAsOf()` returns
  `{ value, rawShape, raw }` with `rawShape` one of `date`, `iso-datetime-utc` or `iso-datetime-offset`.
  A value truncated from a datetime therefore never loses the fact that it was one.
- **Non-dates are rejected**, never coerced: `rolling_probes`, `2024` (a year), Unix seconds, prose and empty
  values are all invalid. `scripts/check-provenance-extension.mjs` fails when a published `as_of` is not
  `YYYY-MM-DD` (or is not a real calendar date), and fails when a normalised value does not name its raw shape.
- **The measured market (R855, 2026-12-25)** across the **66 as-of hosts**: **58 usable dates**, of which
  **32 datetimes** and **20 dates** written as `YYYY-MM-DD` (the other usable values were 2 offset datetimes
  and 2 Unix seconds); 2 hosts returned non-dates (`rolling_probes`, `2024`), 2 declared only a schema and 6
  returned no value on that call. R850 said 67 hosts; the R799 evidence has 66. So one ISO date is adoptable:
  20 hosts already emit it and 32 datetimes truncate to it.
5. **`snapshotId` is derived from the committed bytes and the date.** `#669` defines
   `<slug>@<YYYY-MM-DD>#sha256:<64 hex>`; the intel402 value hashes
   `apps/hosted/src/intel402-snapshot.generated.json` and uses the schema slug
   `intel402-seller-snapshot` with `verifiedOn`. The hosted Worker cannot hash its imported JSON at request
   time, so the digest is a constant in `apps/hosted/src/provenance-extension.ts`; the check recomputes it from
   the file and fails if the snapshot changes without the constant.
6. **The `description` sentence says the same thing.** The derived-data routes prefix the readable provenance
   sentence: *"Derived from PayStage intel402 snapshot (datasetVersion …, as_of …); exact id in paystage.provenance."*

## Compatibility and version (#1863)

- **`asOf` is renamed to `as_of` with no reader-side alias** in this extension. The rule is clean: one
  name on the wire, one date. This is our own convention, not an x402 standard, it has one producer (the
  three intel402 routes), and it was published five days before this rename; keeping a second key would
  publish two dates for one fact and let a consumer pick the wrong one. A payload that still sends
  `asOf` fails the schema (`additionalProperties: false`), and a payload that sends only
  `fetched_at`/`generated_at` fails as undated.
- **`title` and `$id` stay `paystage.provenance` / `…-1.schema.json`.** The four-field shape and the
  schema version do not change; only the date key's spelling does, and a second schema URL would put two
  paths in front of one four-field object. If a third party ships a consumer before the convention is
  stable, the next change to the field set ships `paystage-provenance-2` and this document records the
  old URL as superseded.
- **The ask object (`@paystage/ask`) keeps `presentedAt` as a reader-side legacy alias** because the
  published package accepts asks from existing callers; `parseAsk` normalises it into `as_of`, emits
  only `as_of`, and `fetchedAt`/`generatedAt` are never read as a date. The ask schema marks
  `presentedAt` deprecated. The ask/publish name is `as_of` only.

## Which challenges carry it

The three derived-data paid routes on `api.paystage.xyz`:

- `POST /v1/intel402/seller`
- `POST /v1/intel402/category`
- `POST /v1/intel402/cost`

Each must have `extensions["paystage.provenance"]` matching the schema above, and
`scripts/check-provenance-extension.mjs` fails the build when a derived-data challenge lacks it, carries a
malformed value, or drifts from the snapshot bytes/date. Non-derived routes (the evaluator and GLEIF resolver)
do not claim a dataset provenance.

## Not claimed

- **Not an x402 standard** and not x402-compliant provenance; it is a custom extension in the protocol's open
  `extensions` map.
- **Not a discovery guarantee.** The Bazaar carries custom keys (R501, measured on its raw discovery API), but
  x402scan and vAPI Call currently strip or omit them; the readable `description` sentence is the fallback, and
  `#1527` is the upstream passthrough PR. The Bazaar's ability to carry our specific key is observed for vendor
  keys, not yet tested for `paystage.provenance` (R507).
- **Not a delivery, freshness or accuracy claim.** It says which snapshot the answer was derived from and when
  that snapshot was verified; it does not promise the seller is reachable, solvent or correct.
- **Not a substitute for the body's own limits.** The intel402 answers keep their `notes` naming what the
  snapshot could not support.

## Drop condition

If x402 publishes a standard provenance extension, use that and record the spec version; this document becomes
history and the `description` sentence can stay.

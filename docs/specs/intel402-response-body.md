# The 2¢ answer: the response body intel402 must actually return

2026-12-01. The mockup shows the *fields*; this is the **body**. It is the one part of the redesign that is a product decision,
not a pixel decision — an agent buys a response shape, and the page must show the shape it will get.

## The endpoint

```
POST /v1/intel402/seller?host=ax1-new.vercel.app
402 → PAYMENT-REQUIRED (20000 atomic USDC, eip155:8453)
     → sign → retry with PAYMENT-SIGNATURE
200 → the body below + PAYMENT-RESPONSE (settlement receipt)
```

## The body

The snapshot is rebuilt from the current census (5,705 host listings, captured 2026-12-01) joined to the tools atlas
(2,350 origins, 399,638 routes, dated 2026-11-29) and the checked-sellers probe (30 hosts, verified 2026-11-27). A host in
the census but not called by the probe is **in the census, not probed** — it has no `live` key and no payability claim.

```json
{
  "host": "x402helper.xyz",
  "question": "what is this seller",
  "answer": {
    "probed": false,
    "liveness": "in the census, not probed",
    "in_census": true,
    "snapshot_date": "2026-12-01",
    "verified_by": "tools-atlas",
    "last_verified": "2026-11-29",
    "price_usd": { "min": 0.0005, "unit": "per call" },
    "price_band": { "min": 0.0005, "p50": 0.013, "p90": 0.1496, "max": 1.166, "unit": "per call", "currency": "USD", "priced_routes": 36084, "flagged_routes": 922 },
    "route_count": 36105,
    "route_count_as_of": "2026-11-29",
    "top_routes": [{ "method": "GET", "path": "/1d5cba/api/intel-pack", "price": 1.166, "description": "…" }],
    "census": { "name": "x402helper.xyz", "listed": true, "settled": true, "provenance": ["observatory", "atlas"], "captured_on": "2026-12-01" },
    "category": { "slug": "other", "sellers": 387, "countPopulation": "distinct host listings (seller hosts) in the current census snapshot", "captureDate": "2026-12-01" },
    "notes": ["liveness: in the census, not probed — …", "snapshot date 2026-12-01: …"]
  },
  "price_paid": { "amount_atomic": "20000", "network": "eip155:8453", "asset": "USDC" },
  "snapshot": { "date": "2026-12-01", "census": { "date": "2026-12-01", "hosts": 5705 }, "atlas": { "date": "2026-11-29", "origins": 2350, "routes": 399638 }, "probe": { "date": "2026-11-27", "hosts": 30 } },
  "receipt": { "tx": "0x…", "settled_at": "2026-12-01T04:21:07Z" }
}
```

## Rules the body must obey

1. **`question` is echoed.** The buyer asked about this seller; the answer says so, which makes the body self-describing in a log.
2. **`price_paid` is always present**, even though the buyer knows what it paid — a receipt that states its own price is auditable.
3. **`receipt` carries the settlement**, so the answer is provably paid for. Same shape as `PAYMENT-RESPONSE`.
4. **`notes` are comparisons, not adjectives.** *"5.0x the category median"* is checkable; *"expensive"* is an opinion and we do
   not sell opinions (the page says so in "What this is not").
5. **`settlement_7d` keeps its definitions in the docs**, not in the body: transfers are USDC transfers to payout addresses, not
   x402 calls, and income excludes shared addresses (R13, R16).
6. **No field is null.** If a value is unknown, the key is absent and a note says `"unknown: no settlement observed"` — an absent
   field is honest, a `null` reads as zero in most clients.
7. **`last_verified` and `uptime_pct_72h` are dates and numbers with a window**, never "live" alone.
8. **The snapshot date and its three source dates travel in the response.** `snapshot.as_of` is the one date (the date the data
   is true for) and `snapshot.date` carries the same census capture date; the atlas date (`2026-11-29`) travels with
   `route_count` and `price_band`; the probe date (`2026-11-27`) travels with `live`. `as_of` is an ISO-8601 date in
   UTC (`YYYY-MM-DD`); a datetime is accepted on input and truncated to its UTC date, and non-dates such as
   `rolling_probes` or `2024` are rejected (#2022, R855). R855 measured 66 as-of hosts: 58 usable dates, 32 datetimes
   and 20 date-only values. `generated_at` / `fetched_at` are metadata beside `as_of` and never substitute for it
   (#1863, R850).
9. **`live` is present only for a host the checked-sellers probe called.** A census host we did not call says
   `liveness: "in the census, not probed"` and carries no `live` or `payable` key. `not_in_snapshot` is reserved for a host
   absent from the current census.
10. **`route_count` and `price_band` are the host's published routes in the tools atlas, not settlements.** `price_band` is the
    positive finite advertised prices; `max` excludes routes above 100× the host median or a malformed price, and
    `flagged_routes` counts what was excluded. `top_routes` is up to five routes, highest advertised price first.

## The other two routes, same shape

| route | `question` | answer block |
|---|---|---|
| `/v1/intel402/category?c=agent-console` | *"what does this category cost"* | `sellers`, `price_p50_usd`, `price_p90_usd`, `share_answering`, `top_sellers` (3) |
| `/v1/intel402/cost?host=…&calls=100` | *"what will 100 calls cost"* | `total_usd`, `per_call_usd`, `category_median_usd`, `difference_pct` |

## Where it renders

Inside the certificate block, directly under the specimen: **left column the curl, right column the body** — the same JSON an
agent receives, syntax-quoted, no truncation. Caption: *"The answer, for $0.02 — the body an agent receives, real fields from the
live dataset, dated."*

## The wallet-observation route (#1277) — $0.02

The same x402 shape, over the stored payee categories for one EVM address at one pinned Base block height:

```json
{
  "schema": "paystage.wallet-observation.v1",
  "address": "0x209693bc6afc0c5328b36faf03c514ef312287c",
  "question": "what was observed about this wallet",
  "blockNumber": 31000000,
  "chain": "eip155:8453",
  "snapshot": {
    "observed_at": "2026-12-15T00:00:00.000Z",
    "date": "2026-12-15",
    "blockNumber": 31000000,
    "source": "payee_observations"
  },
  "answer": {
    "labels": [
      {
        "field": "kind",
        "value": "eoa",
        "provenance": [{ "source": "base-rpc eth_getCode", "observed_at": "2026-12-15T00:00:00.000Z" }]
      }
    ],
    "observations": [
      { "source": "base-rpc eth_getCode", "observed_at": "2026-12-15T00:00:00.000Z", "field": "code", "value": false }
    ],
    "disagreements": [],
    "unknown": [
      {
        "source": "GoPlus address_security",
        "fields": ["goplus"],
        "status": "unknown",
        "reason": "no observation row exists for this source at Base height 31000000"
      }
    ],
    "notes": ["observations are stored per-source rows pinned to Base height 31000000; this is not a request-time chain read"]
  },
  "price_paid": { "amount_atomic": "20000", "network": "eip155:8453", "asset": "USDC" },
  "receipt": { "tx": "0x…", "settled_at": "2026-12-15T00:00:01Z" }
}
```

The rules that separate this route from a risk feed:

1. **No score, no risk level and no combined verdict.** The answer is the classifier's `labels`,
   `observations` and `disagreements`; provenance is beside every label, and no field adds them up.
2. **Pinned to one block height.** `blockNumber` and `snapshot` identify the newest pinned height in the
   stored snapshot; rows from earlier or unpinned heights are excluded and the exclusion is named in `notes`.
   There is no request-time chain read.
3. **Absence is `unknown`, never `false`.** Every expected collector source with no row at the pinned height
   appears in `answer.unknown` with `status: "unknown"`. The answer never synthesises a negative observation.
4. **The snapshot date is stated.** `snapshot.date` is the newest observation read date in the pinned snapshot.
5. **No empty sale.** An address with no stored observations answers `404 not_observed`, and a snapshot whose
   rows carry no pinned height answers `503 observation_not_pinned`; neither settles a payment.
6. **`@paystage/preflight` stays local and keyless.** The chain and store reads belong to the hosted route;
   the evaluator is untouched and makes no network call.

## Acceptance

- [ ] `POST /v1/intel402/seller?host=ax1-new.vercel.app` returns **402** with a valid challenge, and a paid retry returns the body
- [ ] the body validates against the JSON above (schema check in CI)
- [ ] the page's rendered body is **generated from the same fixture** the test uses, so the page cannot show a shape the API
      does not return
- [ ] `notes` contains at least one comparison when the seller's price differs >2× from its category median, and is `[]` otherwise
- [ ] no `null` anywhere in a live response

## Status: what is proven, and what is not (2026-11-30)

The routes exist and are live (`/v1/intel402/{seller,category,cost}` on `api.paystage.xyz`, §594). The checklist above is answered as follows:

- [x] **402 with a valid challenge** — verified against the deployed host, not a local build: `x402Version: 2`, `eip155:8453`, `amount 20000`
      (2¢ for `seller`), USDC, facilitator fields in `extra`.
- [x] **the body validates against a schema in CI** — `apps/hosted/tests/intel402.test.ts` asserts `price_paid` (amount, network, asset), the
      `receipt`, the echoed question and every answer field, using the same fixture the routes build from.
- [ ] **the page's rendered body is generated from that fixture** — *not implemented*: the page shows a hand-written specimen with the same
      shape. Recorded here rather than claimed, because a specimen can drift from the fixture while both look right.
- [x] **`notes` carries a comparison when the price is >2× the category median, `[]` otherwise** — asserted in the same suite.
- [x] **no `null` in a response** — absent fields are omitted and named in `notes`; the suite fails on a `null`.

**What is not proven:** a *live* paid 200. The paid path is exercised against a mocked facilitator, because a real settlement needs a funded payer key and
that is an operator decision, not a build step. The claim this document can make is therefore: **the challenge, the price and the host are verified on the
wire; the paid body is verified against a schema, not against a settlement.** Anything that says "the paid route works end to end" is unsupported until
one real payment happens.

**Snapshot rebuild (#1292, 2026-12-15):** the seller answer now reads the census + atlas + probe snapshot
(`scripts/gen-intel402-snapshot.mjs` → `apps/hosted/src/intel402-snapshot.generated.json`): every one of the
5,705 census host listings resolves, `x402helper.xyz` returns `route_count: 36105` at `2026-11-29` with its
price band and top-routes sample, the snapshot date is in the envelope and the answer, and `not_in_snapshot` is
only for a host absent from the current census. A census host the probe did not call is `in the census, not probed`.

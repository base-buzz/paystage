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

```json
{
  "host": "ax1-new.vercel.app",
  "name": "AX1 Console",
  "question": "what is this seller",
  "answer": {
    "live": true,
    "verified_by": "x402 v2 terms",
    "last_verified": "2026-12-01T04:20:00Z",
    "uptime_pct_72h": 100,
    "response_ms": 618,
    "price_usd": { "min": 0.02, "unit": "per call" },
    "settlement_7d": { "transfers": 1314138, "payers": 3202, "income_usd": 24831.12 },
    "category": { "slug": "agent-console", "sellers": 41, "price_p50_usd": 0.004 },
    "notes": ["price is 5.0x the category median", "payout address not shared"]
  },
  "price_paid": { "amount_atomic": "20000", "network": "eip155:8453", "asset": "USDC" },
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

## The other two routes, same shape

| route | `question` | answer block |
|---|---|---|
| `/v1/intel402/category?c=agent-console` | *"what does this category cost"* | `sellers`, `price_p50_usd`, `price_p90_usd`, `share_answering`, `top_sellers` (3) |
| `/v1/intel402/cost?host=…&calls=100` | *"what will 100 calls cost"* | `total_usd`, `per_call_usd`, `category_median_usd`, `difference_pct` |

## Where it renders

Inside the certificate block, directly under the specimen: **left column the curl, right column the body** — the same JSON an
agent receives, syntax-quoted, no truncation. Caption: *"The answer, for $0.02 — the body an agent receives, real fields from the
live dataset, dated."*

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

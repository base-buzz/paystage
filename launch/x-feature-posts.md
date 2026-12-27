# X feature posts — three features, one number and source each

**Ready for the Master to publish: Feature 1 — Certify this seller.** Only the Master pushes or publishes (rule 14); this row posts nothing.

Each post is plain text (280 characters or fewer) with the number it quotes and the committed source for that number. The check is `scripts/check-x-feature-posts.mjs`; `--live` also compares the committed numbers with 402board's live `/directory.json` and `/lists.json`.

## Feature 1 — Certify this seller

Ready: yes — the Master may publish this post as written.

```
402board now has a Certify button on every seller and payee page. $0.02 for a seller certificate: does it answer, what it charges, is the price normal. 2,936 payee pages, same record at the same price.
```

Numbers: $0.02; 2,936 distinct payees (from 4,723 hosts swept)
Source: apps/console/src/lib/payee-sweep.generated.json — summary.distinctPayees = 2,936; summary.hostsSwept = population.swept = 4,723
Source: apps/console/src/lib/board-site.ts — INTEL402_SELLER_PRICE = "$0.02" (CERTIFY_SELLER_LABEL uses it)
Source: apps/hosted/src/x402.ts — "POST /v1/intel402/seller" accepts paymentOptions(cfg, "$0.02")

## Feature 2 — the key

Ready: no — held for a later slot.

```
One click on any PayStage property mints an API key — no signup, no session; the key is the account. The keyed data ask is free: POST /v1/intel402/ask with a bearer key. The evaluation free tier is 1,000 calls/day per Worker instance.
```

Numbers: 1,000 evaluations a day per Worker instance (free tier); the keyed ask POST /v1/intel402/ask is free with a bearer key
Source: apps/hosted/src/free-tier.ts — consumeFreeTierCall default `cfg.dailyLimit ?? 1000` ("1000 evaluations a day", "counted per isolate"); X402_ASK_FREE_DAILY_LIMIT = 1000; X402_ASK_FREE_PATH = "/v1/intel402/ask"
Source: apps/console/src/app/llms.txt/route.ts — "1,000 calls/day per Worker instance"
Source: apps/hosted/src/routes/intel402-ask.ts — routes.post("/v1/intel402/ask"); free, no x402 challenge; requires "Authorization: Bearer psk_…"
Source: apps/console/src/app/developers/page.tsx — "+ Create Key" creates an anonymous key in one click; "No session is required: the key is the account"

## Feature 3 — the keyed feed

Ready: no — held for a later slot.

```
The directory we build is keyed: /directory.json (96 routes on 30 hosts) and /lists (230 addresses: OFAC, Circle USDC blacklist, drainers, non-receivable sinks), with ETag, a change feed and per-key usage.
```

Numbers: 96 routes on 30 hosts; 230 addresses (OFAC SDN 124 · Circle USDC blacklist 84 · drainers 24 · non-receivable 2)
Source: apps/console/src/lib/directory.generated.json — counts.resources = 96; counts.hosts = 30
Source: apps/console/src/lib/lists.generated.ts — coverage.numerator = 230; coverage.perList counts: ofac = 124, circleBlacklist = 84, drainers = 24, nonReceivable = 2
Source: apps/console/src/lib/lists-api.ts — /lists serves LISTS.counts (the coverage above) and the deduplicated enforced addresses
Source: apps/console/src/lib/board-feed.ts — a strong ETag on every JSON response with If-None-Match (304); the change feed /api/board/changes with a cursor over both resource ETags; one developer_usage row per keyed call (per-key usage)

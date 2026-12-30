# Recordseal US cost model — source set, per-call tiers, expected cost and break-even

**Dated:** 2026-12-30 NZDT (2026-12-30 UTC); key pricing pages re-fetched 2026-12-30 19:02 NZDT. **Status:** planning model for the US free-first source set; no purchase, account, deploy or price change is made by this file. **Property:** recordseal.app. **Basis:** the Recordseal pivot plan (`docs/plan/vouchguard-pivot-plan-2026-12-27.md` in the ops tree) §5.5, §5.7, §8, §9; the US staging manifest at `/srv/warehouse/datasets/recordseal/manifest.md` (written 2026-12-30 09:05 NZDT); the US profile at `/srv/warehouse/datasets/us-profile-2026-12-29/` (2026-12-28/29).

**The one-line answer:** the staged and profiled free US sources cost **$0 per call** to access; the cash cost of a call is **the Stripe fee on the prepaid top-up plus, above 1M calls/month, a few millionths of a dollar of Workers KV writes**. At the target tiers ($0.01 / $0.05 / $0.25) expected cost is **$0.000281–$0.000431 / $0.001405–$0.002135 / $0.007027–$0.010655 per call**, and the **$5/month Workers Paid minimum breaks even at ~515–523 Tier-1 calls/month (~17/day), ~103–105 Tier-2 calls/month, or ~21 Tier-3 calls/month** (at a $50 top-up; the range is $10–$100 top-ups). Paid PACER access ($0.10/page, capped $3/document; $0.12/page from 2027-01-01) does **not** fit any target tier without a pass-through price.

## 1. Source set and each source's access cost

The priced source set is the **3 staged US free datasets** plus the **free US federal sources already profiled in `/srv/warehouse/datasets/us-profile-2026-12-29/`**, with **PACER** as the first paid candidate. Paid state/county registries and commercial aggregators are **not in the priced set**: the plan's staging limits allow no purchase or paid account, and the 28 Dec panel prices for them were unverified estimates (plan §9). FMCSA is listed separately because its official pages returned 403/429 from this host and its API returned `Must provide Webkey`; its cost is **unverified**, not assumed $0.

All quotes below were fetched or read on **2026-12-30 NZDT (2026-12-29 UTC)** unless a saved snapshot is named. A saved snapshot is a page fetched by the staging/profile run and read again today; where today's live fetch was blocked that is stated.

| # | source | access path | access cost | fetched quote (URL, read date) | licence / flag |
|---|---|---|---|---|---|
| 1 | **NY Property Assessment Data** (`ny-property-assessment-rolls`) | Socrata SODA API `data.ny.gov/resource/7vem-aaz7`, no key; app token raises throttle (no fee stated on the fetched page) | **$0** | OPEN-NY Terms: "So long as you are not doing anything malicious with NYS data, you may use it as you wish, subject to no other requirements." — https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52 (PDF fetched 200 today; saved text read today). Socrata: "Currently we do not throttle API requests that are using an application token, unless those requests are determined to be abusive or malicious." — https://dev.socrata.com/docs/app-tokens.html (fetched 200 today) | OPEN-NY Terms; **automated-access clause flag**: "You must not create accounts with OPEN-NY or access the site through unauthorized means, including but not limited to, by using an automated device, script, bot, spider, crawler or scraper." Case-by-case review before production use |
| 2 | **Chicago Traffic Crashes** (`chicago-traffic-crashes`) | Socrata SODA API `data.cityofchicago.org/resource/85ca-t3if`, no key; app token raises throttle (no fee stated on the fetched page) | **$0** | "The City makes this data available on an “as is” basis and explicitly disclaims any representations and warranties, including, without limitation, the implied warranties of merchantability and fitness for a particular purpose." — https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html (fetched 200 today) | City of Chicago Data Terms of Use; **disclaimer obligation** on any app using the data; no automated-access or commercial-reuse ban found |
| 3 | **CourtListener dockets bulk** (`courtlistener-dockets-2026-09-30`) | Free Law Project S3 bulk snapshot, no key | **$0** | "Our bulk data files are free of known copyright restrictions." — https://wiki.free.law/c/courtlistener/help/api/bulk-data/bulk-legal-data (fetched 200 today) | Public Domain Mark 1.0; no restriction found |
| 4 | **OFAC SDN / consolidated lists** | OFAC Sanctions List Service download, no key | **$0** | "OFAC's Sanctions List Service (SLS) provides users with easy access to the most up-to-date Sanctions Lists and Sanctions list data ready for immediate download." — https://ofac.treasury.gov/sanctions-list-service (fetched 200 today) | public-domain sanctions list per repo label; no fee or account in the fetched page |
| 5 | **SEC EDGAR** (company tickers, full-index, filings) | `data.sec.gov` APIs and `sec.gov` bulk files, no key | **$0** | Saved snapshot (fetched 2026-12-28, read today): "We allow scripted access to sec.gov content and have some resources for developers"; "Note that our current maximum access rate is 10 requests per second. This is carefully monitored to preserve equitable access for all users." — https://www.sec.gov/os/webmaster-faq. Live re-fetch of `sec.gov/os/accessing-edgar-data` today returned **HTTP 403** (Request Rate Threshold Exceeded); `https://data.sec.gov/` returned 200: "This site (https://data.sec.gov) provides public access to the U.S. Securities and Exchange Commission's EDGAR data via Application Programming Interfaces (API)." | public federal data; rate limit 10 req/s; no fee found |
| 6 | **openFDA** (drug and food enforcement) | `api.fda.gov`, no key or free key | **$0** | "With no API key: 240 requests per minute, per IP address. 1,000 requests per day, per IP address." / "With an API key: 240 requests per minute, per key. 120,000 requests per day, per key." — https://open.fda.gov/apis/authentication/ (fetched 200 today). Terms: "Unless otherwise noted, the content, data, documentation, code, and related materials on openFDA is public domain and made available with a Creative Commons CC0 1.0 Universal dedication." — https://open.fda.gov/terms/ (fetched 200 today) | CC0 1.0; free key |
| 7 | **ClinicalTrials.gov** | `clinicaltrials.gov/api/v2/studies`, no key | **$0** | `https://clinicaltrials.gov/api/v2/studies?format=json&pageSize=1` returned **HTTP 200** with a `studies` array and no auth/payment challenge (fetched today). The terms page `https://clinicaltrials.gov/about-site/terms-conditions` returned 200 but is JS-rendered and yielded no readable terms sentence to this fetcher | terms not extracted; licence row still required before sale |
| 8 | **USPTO** (Open Data Portal / patent data) | `data.uspto.gov` ODP and `developer.uspto.gov` (ODP page says free; API key/account terms not fetched) | **$0** | "The Open Data Portal (ODP) is USPTO's data platform that empowers you to discover and easily extract USPTO data in one place for free." — https://data.uspto.gov/ (fetched 200 today). "most government-produced materials appearing on this website are not subject to copyright restrictions within the United States and are therefore in the public domain. Public domain information may be freely distributed and copied, but it is requested that in any subsequent use the United States Patent and Trademark Office (USPTO) be given appropriate acknowledgement" — https://www.uspto.gov/terms-use-uspto-websites (fetched 200 today) | public domain, attribution requested |
| 9 | **BLS** (QCEW county sample) | `data.bls.gov/cew/data/api/...` CSV and BLS public API, no key for v1/v2 basic | **$0** | Saved snapshot (fetched 2026-12-28, read today): "The Bureau of Labor Statistics (BLS) is a Federal government agency and everything that we publish, both in hard copy and electronically, is in the public domain, except for previously copyrighted photographs and illustrations. You are free to use our public domain material without specific permission, although we do ask that you cite the Bureau of Labor Statistics as the source." — https://www.bls.gov/bls/linksite.htm. Live `https://www.bls.gov/developers/home.htm` returned **HTTP 403** today; `https://data.bls.gov/cew/data/api/2023/1/area/01001.csv` returned 200 (141,857 bytes) and a v2 API POST returned `REQUEST_SUCCEEDED` without a key | public domain; cite BLS |
| 10 | **PACER** (paid candidate; existing archive dumps are not licensed by being on disk) | PACER Case Locator / court CM/ECF | **$0.10/page, capped $3/document**; **$0.12/page and $40/quarter exemption from 2027-01-01** | "$0.10 per page: ... You won't be charged more than $3 per document." / "Users are billed on a quarterly basis if they accrue more than $30 in the previous quarter." / "On Jan. 1, 2027, the fee for electronic access to court records will increase from $0.10 to $0.12 per page, and the automatic exemption for PACER fees will be raised from $30 to $40 per quarter." — https://pacer.uscourts.gov/pacer-pricing-how-fees-work (fetched 200 today) | paid; archive-dump licences not read; **not in the target tiers** |
| 11 | **FMCSA / DOT carrier data** | SAFER public search; QCMobile API requires a Webkey | **unverified** (no fee quoted) | "The FMCSA Safety and Fitness Electronic Records (SAFER) System offers company safety data and related services to industry and the public over the Internet." — https://safer.fmcsa.dot.gov/ (fetched 200 today); `https://mobile.fmcsa.dot.gov/qc/services/carriers/000000000` returned `{"content":"Must provide Webkey"}` (fetched today). `www.fmcsa.dot.gov` returned **HTTP 403** to this host; the profile run recorded FMCSA API **HTTP 429** | **not priced**; fetch the Webkey terms before relying on it |

**Inventory candidates already on disk** (OH parcels, Cook assessor, EBRP tax roll, NYC 311, NYC traffic counts, Seattle traffic counts, PACER archive dumps, federal-court-dockets) are **not priced per call** here: their access is the same public-portal/bulk path ($0 where open) but their licence status is unread, unknown or conflicting (see `/srv/warehouse/datasets/recordseal/manifest.md`). A source with an unread or conflicting licence cannot contribute to a paid answer under the plan's blocking rule, so it has no per-call cost in this model yet.

## 2. Per-call tier targets

The tier names and credit counts come from the NZ practice spec/plan (`recordseal.answer.v1` planned `credits.used` 1/5/25 and `credits.tier` `cached_entity_lookup`, `custom_schema_synthesis`, `live_swarm_bounty`, `watchdogs`, in the ops tree's `docs/specs/recordseal-nz-practice.md`) and the pitch-pack targets recorded in the property register. The **built** API at this commit is narrower: `apps/recordseal/api/src/keys.js` sets `QUERY_COST = 1` and the schema carries `credits_used` / `credits_remaining` with no tier field; the trial endpoint note says "1 credit = $0.01 is the planned price; top-up billing is not implemented yet." **These are targets, not current offers**; no Stripe checkout or paid route is live.

| tier | schema tier name | credits | target price | what it is meant to cover | source access cost in this tier |
|---|---|---:|---:|---|---|
| **Tier 1** | `cached_entity_lookup` | 1 | **$0.01** | precomputed/cached entity lookup, signed receipt | $0 (staged/free set) |
| **Tier 2** | `custom_schema_synthesis` | 5 | **$0.05** | custom-schema synthesis over the same records | $0 (staged/free set) |
| **Tier 3** | `live_swarm_bounty` (pitch pack: live swarm enrichment) | 25 | **$0.25** | live swarm enrichment / bounty | $0 (staged/free set); **not** PACER |
| **Combined answer launch band** | plan §5.5 | — | **$0.05–$0.10** | combined answer across free sources; free existence lookup | $0 (staged/free set) |
| **Watchdogs** | `watchdogs` | daily (not priced) | **no target set** | monitoring | not modelled |

The plan's §5.5 band ($0.05–$0.10 for a combined answer) overlaps Tier 2; it is shown separately because it is the plan's launch pricing proposal, while $0.01/$0.05/$0.25 are the pitch-pack tier targets. No tier is a current offer.

## 3. Cost inputs fetched today

| input | fetched value | source quote / URL | read date |
|---|---|---|---|
| Cloudflare Workers Paid | **$5.00/month minimum**; 10M requests/month included, then **$0.30/M**; 30M CPU-ms/month included, then **$0.02/M CPU-ms**; no egress charge | "The Workers Paid plan includes Workers, Pages Functions, Workers KV, Hyperdrive, and Durable Objects usage for a minimum charge of $5 USD per month for an account." / "10 million included per month +$0.30 per additional million" / "30 million CPU milliseconds included per month +$0.02 per additional million CPU milliseconds" / "There are no additional charges for data transfer (egress) or throughput (bandwidth)." — https://developers.cloudflare.com/workers/platform/pricing/ | 2026-12-30 NZDT |
| Workers KV (included in Paid) | 10M key reads/month included, then **$0.50/M**; 1M key writes/month included, then **$5.00/M**; 1 GB stored included, then **$0.50/GB-month** | "Workers KV is included in both the Free and Paid Workers plans." / table: "Keys read 100,000 / day 10 million/month, + $0.50/million" / "Keys written 1,000 / day 1 million/month, + $5.00/million" / "Stored data 1 GB 1 GB, + $0.50/ GB-month" — https://developers.cloudflare.com/kv/platform/pricing/ | 2026-12-30 NZDT |
| Stripe (NZ pricing served to this host) | **2.65% + NZ$0.30** per domestic card charge; **3.5% + NZ$0.30** international | "2.65% + NZ$0.30 for domestic cards" / "3.5% + NZ$0.30 for international cards" — https://stripe.com/pricing (fetched 200; page served NZ localisation) | 2026-12-30 NZDT |
| NZD→USD | **1 NZD = 0.53664 USD** (2026-12-29) | `https://api.frankfurter.app/latest?from=NZD&to=USD` → `{"amount":1.0,"base":"NZD","date":"2026-12-29","rates":{"USD":0.53664}}` | 2026-12-30 NZDT |
| Stripe fixed fee in USD | NZ$0.30 × 0.53664 = **$0.160992** | arithmetic on the two fetched values above | 2026-12-30 NZDT |
| Storage | `/srv/warehouse` existing local disk; staging tree 1.4 MB; no cloud storage line in this model | `/srv/warehouse/datasets/recordseal/manifest.md` (2026-12-30 09:05 NZDT): "`/srv/warehouse` free: 1,283,534,757,888 bytes (1.2 TB, 32% used)"; "This staging tree: 1,486,581 bytes (1.4 MB)" | 2026-12-30 NZDT |

**Stripe top-up fee arithmetic** (fee = 2.65% × T + $0.160992; effective fee = fee/T; assumes the customer buys T dollars of credit at par and consumes all of it):

| top-up T | Stripe fee | net credit | effective fee |
|---:|---:|---:|---:|
| $10 | $0.425992 | $9.574008 | **4.2599%** |
| $50 | $1.485992 | $48.514008 | **2.9720%** |
| $100 | $2.810992 | $97.189008 | **2.8110%** |

## 4. Expected cost per call

Cash cost to serve one call = **source access cost + Stripe fee allocated to the credit consumed + marginal infrastructure**. Source access is $0 for every priced source in §1. At the break-even volumes below, Workers requests (10M/month), CPU (30M ms/month) and KV writes (1M/month) are all inside the $5 plan, so marginal infrastructure is **$0**; at 10M calls/month, KV write overage is 9M × $5/M = $45/month plus $5 base = $50/month, i.e. **$0.000005/call**. A 1 ms CPU estimate per call is far inside the 30M ms inclusion at 10M calls (10M ms).

| tier | target price | Stripe fee per call ($10–$100 top-up) | marginal infra at break-even | **expected cost per call** | expected cost at 10M calls/mo |
|---|---:|---:|---:|---:|---:|
| Tier 1 `cached_entity_lookup` | $0.01 | $0.000426 – $0.000281 | $0 | **$0.000281 – $0.000426** | $0.000286 – $0.000431 |
| Tier 2 `custom_schema_synthesis` | $0.05 | $0.002130 – $0.001405 | $0 | **$0.001405 – $0.002130** | $0.001410 – $0.002135 |
| Tier 3 `live_swarm_bounty` | $0.25 | $0.010650 – $0.007027 | $0 | **$0.007027 – $0.010650** | $0.007032 – $0.010655 |
| Combined answer band | $0.05–$0.10 | $0.002130 – $0.001405 (at $0.05); $0.004260 – $0.002811 (at $0.10) | $0 | **$0.001405 – $0.004260** | +$0.000005 |

**What is deliberately not in expected cost:** GPU/synthesis compute for Tier 2/3 (no NVIDIA NIM or RAPIDS price was fetched; the synthesis layer is not built and staging forbids accounts), paid source licences (none purchased), Supabase paid tier (the plan assumes the Free 500 MB tier; current pricing was not re-fetched), domain renewal, and the operator's existing Z440 hardware/power. Any of those adds to expected cost and raises the break-even numerator. Tier 2/3 margin is therefore an **upper bound** until synthesis compute is priced.

## 5. Break-even

**Fixed monthly cost in this model: $5.00** (Cloudflare Workers Paid minimum). Break-even calls/month = $5.00 ÷ (target price − Stripe fee per call); at these volumes marginal infra is $0. Calls/day is calls/month ÷ 30.

| tier | target price | break-even at $10 top-up | break-even at $50 top-up | break-even at $100 top-up |
|---|---:|---:|---:|---:|
| Tier 1 | $0.01 | **523 calls/mo** (17.4/day) | **516 calls/mo** (17.2/day) | **515 calls/mo** (17.2/day) |
| Tier 2 | $0.05 | **105 calls/mo** (3.5/day) | **104 calls/mo** (3.4/day) | **103 calls/mo** (3.4/day) |
| Tier 3 | $0.25 | **21 calls/mo** (0.7/day) | **21 calls/mo** (0.7/day) | **21 calls/mo** (0.7/day) |
| Combined $0.05 | $0.05 | 105 calls/mo | 104 calls/mo | 103 calls/mo |
| Combined $0.10 | $0.10 | 53 calls/mo | 52 calls/mo | 52 calls/mo |

**Reading the break-even:** the $5/month plan is covered by **~516 Tier-1 calls/month at a $50 top-up** (the middle case), or **~104 Tier-2 calls/month**, or **~21 Tier-3 calls/month**. The $10 top-up raises Tier-1 break-even to 523 calls/month because the fixed NZ$0.30 Stripe component is spread over less credit; the $100 top-up lowers it to 515. At 1M Tier-1 calls/month at $0.01, revenue is $10,000, Stripe fee $297.20 (at the $50 effective rate), Cloudflare $5.00 (KV writes 1M included), total cost $302.20, margin 96.98%; at 10M calls/month revenue $100,000, Stripe $2,971.98, Cloudflare $50.00 (9M KV write overage), total $3,021.98, margin 96.98%. The model is payment-fee-dominated, not compute-dominated, at every tier.

## 6. Paid source sensitivity — PACER does not fit the tiers

PACER is the one priced source in the set. At the fetched 2026 rate of **$0.10/page, capped $3/document**, and the 2027-01-01 rate of **$0.12/page** (exemption raised from $30 to $40/quarter):

- One page at $0.10 needs a price of at least **$0.1031** just to cover access plus the $50-top-up Stripe fee; at $0.12 it needs **$0.1237**.
- A capped document at $3.00 needs **$3.0919** to break even on access plus payment.
- At the $0.25 Tier-3 target, a 2-page document costs $0.20 access + $0.0074 fee = $0.2074 (fits narrowly); a 3-page document costs $0.30 + fee > $0.25 (loses money). At the $0.01 Tier-1 target, even one page is 10× the price.
- Therefore **no PACER-derived answer goes behind the $0.01/$0.05/$0.25 tiers** without a pass-through/repricing decision. The free-first source set is the only content that fits the target tiers as written. The existing PACER archive dumps on `/srv/warehouse` are not licensed by being on disk (manifest: licence not read) and are not in this model.

## 7. What remains unverified / not in this model

- **FMCSA** access cost is unverified: `www.fmcsa.dot.gov` returned 403, the profile run recorded 429, and QCMobile returned `Must provide Webkey`. Fetch the Webkey terms before putting FMCSA in a priced tier.
- **SEC EDGAR and BLS** live pages returned HTTP 403 to this host today; their quotes are from the saved snapshots fetched 2026-12-28 and read today, and the live `data.sec.gov` / `data.bls.gov` / `api.bls.gov` endpoints returned 200 at first read; a re-fetch on 2026-12-30 19:02 NZDT returned HTTP 403 for `data.sec.gov`, `www.bls.gov/developers/home.htm` and `www.sec.gov/os/accessing-edgar-data` from this host, while `data.bls.gov/cew/data/api/2023/1/area/01001.csv` returned 200. Re-fetch the rate-limit pages from a permitted host before relying on the exact rate limits in production.
- **ClinicalTrials.gov** terms text was not extractable from the JS-rendered terms page; the API returned data without auth, but the licence row is still required before sale.
- **Stripe account jurisdiction** is not recorded. The fetched page served NZ rates (2.65% + NZ$0.30 domestic). If the Stripe account is US, re-fetch the US rate and recompute; the model's fee is not a lower bound for a US account.
- **Tier 2/3 synthesis compute** (NVIDIA NIM/RAPIDS) is unpriced; expected cost and margin above exclude it.
- **Paid state/county registries and commercial aggregators** are not priced; the plan's 28 Dec panel estimates were unverified and no purchase/account is allowed under the staging limits.
- **Supabase paid tier, domain renewal, R2** are excluded; R2 is only after cost approval (plan §3.2/§6). If any becomes a recurring charge, add it to the $5 fixed numerator and re-run the break-even.

## 8. Re-verify

Re-fetch the URLs in §1 and §3 and check the quoted sentences still appear; the numbers above are only valid for the quoted pages as read on 2026-12-30 NZDT. Re-verified 2026-12-30 19:02 NZDT: Cloudflare Workers/KV, PACER, Stripe, openFDA, Socrata, Frankfurter (NZD→USD 0.53664, date 2026-12-29), CourtListener, OFAC, USPTO, Chicago, BLS QCEW CSV, ClinicalTrials API and SAFER all returned 200 with the quoted sentences present; SEC `data.sec.gov` and BLS/EDGAR rate-limit pages returned 403 to this host. Recompute the arithmetic with the formulas in §3–§5 (fee = 2.65% × T + 0.30 × 0.53664; break-even = 5 / (price − price × fee/T)). The staging manifest and US profile are at `/srv/warehouse/datasets/recordseal/manifest.md` and `/srv/warehouse/datasets/us-profile-2026-12-29/provenance/raw-manifest.json`.

# RecordSeal Master Plan

**Single source of truth for RecordSeal.** Last updated **31 December 2026** (NZDT).
Owner: RecordSeal project team. Status: live landing and white paper; API live on the
pre-redeploy build; NVIDIA Inception push in progress.

This document is the canonical plan for RecordSeal. It carries the five sections
(a)-(e) requested by gb's 31 December 2026 brief, the confirmed decisions of the day,
and the four blueprint corrections. The RecordSeal_Master_Project_Blueprint_v2 PDF
was received on 31 December 2026; its remaining sections are folded in below with
those four corrections applied.

---

## (a) Executive summary and current live state

RecordSeal is a data-service product for autonomous agents: it resolves entities
across fragmented public records and returns each answer with a signed provenance
receipt that names its licence checks. The company is **Record Seal Limited**,
incorporating **4 January 2027**.

| Surface | State on 31 December 2026 | Evidence |
|---|---|---|
| `recordseal.app` | **Live** (HTTP 200), light theme default | recordseal/recordseal main `9c1e83a8b`; Pages deploy `74bbc678` |
| White paper | **Live** at `https://recordseal.app/whitepaper` (HTTP 200), published 31 December 2026 | recordseal/recordseal main `5c9fb28d9`, `4ef183b7f`; linked from the landing nav and Technology section |
| `api.recordseal.app` | **Live** `/health` HTTP 200, **version 0.1.0**, `receipt.alg: HMAC-SHA256` (`kid: hmac-v1`), `receipt.configured: true`, `storage.configured: true` | This is the pre-#2158/#2160 build. `/.well-known/recordseal-receipt-key.json` returns 404. Current main is redeploy-ready with Ed25519 JWS + JWKS, fail-closed licence gate and the three staged US slices (2,000 records) but is **not deployed yet** (row #193) |
| `@recordseal/mcp-server` | **0.1.2 on npm** (latest; 0.1.0 published 30 Dec 03:28Z, 0.1.1 09:28Z, 0.1.2 09:38Z) | npm registry; MCP Registry `server.json` prepared at 0.1.2 (held for review) |
| Staged US data | Three free slices, **2,000 raw records**: NY property assessment (1,000), Chicago traffic crashes (500), CourtListener dockets (500) | `/srv/warehouse/datasets/recordseal/manifest.jsonl`; hashes, saved terms and licence rows recorded (row #2159) |
| Measured CPU baseline | Entity resolution: **95.0% strict / 99.0% confirmed** merge precision on the 200-entity hand-checked sample; CPU pandas join/dedupe: 0.457 s / 6.738 s / 58.346 s at scale 1 / 100 / 500 | White paper §4.1-§4.2; rows #2166, #2198 |
| NVIDIA acceleration | **Planned, not measured**: NIM embeddings (live hosted embedding blocked by account function access) and RAPIDS cuDF (free-T4 Colab benchmark package sent to gb 31 Dec, not run yet) | White paper §4.2, §7; rows #2197, #2198 |

**In one sentence:** the product surface, white paper, npm package and staged US data
are live; the API redeploy with real ingested data, the Colab T4 cuDF benchmark and
the 4 January incorporation are the active path to the NVIDIA Inception application
and then AWS Activate.

---

## (b) Strategy, architecture, NVIDIA stack, beachhead and licensing

### Strategy

- **Product:** RecordSeal answers entity questions over public records and returns a
  signed receipt naming the licence check behind every contributing source. It reports
  what was found and which sources were checked; `answer.conclusion` is always `null`
  and no safety, lien-free or eligibility verdict is computed.
- **Positioning:** autonomous data synthesis, entity resolution and the signed receipt,
  with Stripe credit for billing. The payment-rail tie-back is parked until the NVIDIA
  Inception application is granted.
- **Coverage:** launch with every free dataset first, then buy as much paid coverage as
  funding allows, as soon as it allows. Purchases still need the operator's approval
  each time.
- **Beachhead vertical:** **CRE and title pre-screening** — parcel/tax lookup, then an
  entity-linked lien and docket sweep, then offline receipt verification, with
  LangGraph/MCP starter snippets (row #2311). The top-5 open-data metro priority is
  NYC ACRIS, Cook County IL, King County WA, Travis County TX and Wake County NC
  (row #2309), ahead of the per-county source modules.

### Architecture

```
public sources (property / court / traffic / sanctions / registry)
        |
        v
[1] ingest + licence gate  -> raw records with source_id, licence_record_id,
        |                      exact CSV-line SHA-256 and terms SHA-256
        v
[2] normalise + exact-identifier graph
        |  exact joins first; ambiguous identifiers never merge
        v
[3] candidate blocking + scoring
        |  deterministic lexical baseline (today)
        |  NVIDIA NIM embeddings + LSH blocking + cosine scoring (PoC, #2197)
        v
[4] join / dedupe at scale
        |  CPU pandas baseline (today, measured)
        |  NVIDIA RAPIDS cuDF / cudf.pandas (benchmark planned, #2198)
        v
[5] answer synthesis + Ed25519 JWS provenance receipt
        |  NIM chat synthesis with source_id enforcement (code, #2172)
        |  RAPIDS reranking service with deterministic fallback (code, #2172)
        v
REST API (Cloudflare Worker) + MCP server -> answer + recordseal.receipt.v1
```

- **Answer contract:** `recordseal.answer.v1` carries `query`, `answer` (`status`:
  `found` / `not-found-in-checked-sources` / `incomplete-coverage`; `facts`;
  `conclusion: null`; `coverage`), `sources[]` with a compact `licence_check`,
  `_provenance`, `credits` and the signed `receipt` envelope.
- **Provenance field:** the landing and answer shape use **`_provenance`**, not
  `_receipt`. `_provenance` carries `source_url`, `synced_at`,
  `entity_match_confidence` and `sha256_attestation`.
- **Receipt:** `recordseal.receipt.v1`, Ed25519 compact JWS (`alg: EdDSA`), issuer
  `recordseal.app`, public JWKS at `/.well-known/recordseal-receipt-key.json`.
- **Licence gate:** fail-closed. Every contributing source must have an approved,
  unexpired, in-review licence row whose terms hash matches the compact
  `licence_check`; a missing, unclear, unapproved or terms-changed row blocks with
  `503 licence_check_failed` and spends no credit. No licence rows are approved yet,
  so no source contributes facts on the live build.
- **Billing:** 50-credit trial keys with no card; atomic per-key credit ledger in a
  Durable Object; Stripe prepaid checkout and signed webhook tested offline only (no
  live Stripe key, no real payment taken).

### NVIDIA stack: measured CPU baseline vs planned NIM + RAPIDS cuDF

**Measured CPU baseline (Z440, 2026-12-30).** Entity resolution on the 200-entity
hand-checked sample: merge precision **95.0% strict** (95/100) and **99.0% confirmed**
(95/96); strict entity recall 95.5% (191/200), confirmed 96.0% (192/200); pairwise
precision 98.93% strict / 99.17% confirmed; 2 known false merges across all 210 merged
entities (0.95%). CPU pandas join/dedupe pipeline on the Z440 (Intel Xeon E5-2695 v4,
36 vCPU, 60.7 GiB RAM, no GPU): scale 1 (2,000 rows) 0.457 s, scale 100 (240,000 rows)
6.738 s, scale 500 (1,200,000 rows) 58.346 s; scale 1 reproduces the reference counts
exactly (4,569 entities). These are the real CPU baseline numbers; the blueprint's
older figures are corrected to these.

**Planned NVIDIA acceleration (no accuracy or speed-up claim yet).**
- **NVIDIA NIM:** hosted embedding matcher for candidate blocking and cosine scoring
  (PoC #2197; code, SQLite cache, LSH blocking, retry/backoff and offline tests
  complete). Live hosted embeddings are blocked by account function access: HTTP 400
  `DEGRADED` for `nvidia/nemotron-3.5-embed-1b` and `-8b`, HTTP 404 for other catalogue
  ids (re-probed 30 Dec 11:35 UTC). No NIM accuracy or latency claim is made.
- **NVIDIA RAPIDS cuDF:** the same join/dedupe pipeline in CPU pandas and
  `cudf.pandas` on the same data, with an equivalence check on output digests. The
  free-T4 Colab notebook and bundled slices were sent to gb on 31 December; the GPU
  run has not executed, so no cuDF speed-up is claimed. Results will be added in place
  to the white paper when they land.
- **Production path:** NIM embeddings for candidate scoring, RAPIDS cuDF for joins and
  reranking, with deterministic fallbacks; neither is in production.

### Data and licensing model

- **Public pages allowed.** RecordSeal may crawl and swarm publicly accessible
  government and municipal portals in addition to bulk downloads.
- **No access-control bypass.** No logins, paywalls, CAPTCHA bypassing or other access
  controls. Back off on 429 and 403 responses and spread load across the swarm.
- **No robots.txt rule.** The earlier robots.txt and identifiable-user-agent
  requirements were dropped by the operator's 29 December correction; the plan carries
  **no robots.txt line**.
- **Record per-source terms for receipts.** Save each source's terms and terms hash;
  every receipt carries the compact `licence_check` for each contributing source.
  Flag sources whose terms forbid automated access or commercial reuse for
  case-by-case decision.
- **Licence registry:** one row per source/dataset/licence version with terms URL,
  terms snapshot, terms SHA-256, permitted uses, attribution, review and expiry dates,
  and PII/sealed-record stripping checks (row #2310). The row is the authority; a
  terms change reopens review.
- **Practice vs commercial:** the NZ practice lock is MBIE NZBN API and MBIE bulk
  Companies Register, both **practice-only, no sale approval**; PPSR is excluded by the
  operator's decision; `business.govt.nz` and `tradingstandards.govt.nz` are CC BY-NC
  4.0 and excluded from the paid product. US coverage starts with free datasets; paid
  coverage is bought only with approval.

### The four blueprint corrections

1. **Live API is 0.1.0, not v1.4.** `api.recordseal.app/health` reports
   `version: "0.1.0"`.
2. **`_provenance`, not `_receipt`.** The answer and landing shape use `_provenance`.
3. **No robots.txt line.** The plan states no robots.txt requirement.
4. **Real CPU baseline: 95.0% strict / 99.0% confirmed.** These replace any older
   blueprint figures.

### Blueprint v2 fold (RecordSeal_Master_Project_Blueprint_v2, 31 December 2026)

The operator's blueprint v2 PDF (6 pages) was received 31 December 2026. Its remaining
sections are folded in here with the four corrections above applied; where the
blueprint and this plan differ, this plan's measured numbers and live state win.

**Competitive landscape.** RecordSeal competes with legacy US public-record and
entity-data brokers (Regrid, ATTOM, BatchData, UniCourt, CourtListener/RECAP,
OpenCorporates, Sayari) and adopts the agent-native distribution mechanics of AI
search leaders (Exa, Parallel, Firecrawl, Tavily): self-serve trial key, MCP server,
signed receipts, per-call pricing. Blueprint pricing figures are targets, not live
prices.

**Economics (blueprint targets, not live):** Tier 3 unindexed-county bounty
$0.25/call with "no charge on miss"; weighted-average blended COGS $0.073/call
(70.8% first-call margin, 74.3% blended); 12-month base case 4.83M calls, $307,800
gross revenue, 79.6% blended margin; conservative case 2.90M calls, $168,000 revenue,
70.5% blended margin. These are projections, not measured results.

**NVIDIA Inception technical targets (planned, not measured):** candidate blocking
with NVIDIA NIM embeddings (<15 ms top-25 retrieval), pairwise adjudication with
`nvidia/nemotron-3.5-decision-8b` via NIM `/v1/decisions`, county-scale graph and
spatial joins with RAPIDS cuDF + cuGraph. Blueprint targets: batch entity join
(5M parcels x 2M LLCs) <90 s on L40S/A100 (>25x), adjudication >97.5% precision /
>94% recall, cost <$1.10 per 1M joins. The measured CPU baseline in this plan
(95.0% strict / 99.0% confirmed merge precision; CPU pandas 0.457 s / 6.738 s /
58.346 s at scale 1/100/500) replaces the blueprint's older ~84% and ~42-minute
figures; GPU/NIM speed-ups stay labelled planned/targets until measured.

**Beachhead GTM (Days 1-90):** CRE and title pre-screening agents; canonical queries
parcel & tax baseline, entity-linked lien & litigation sweep, zoning & traffic
exposure brief, out-of-index county expansion, escrow/underwriting monitor. The
`/v1/synthesize`, `/v1/bounty` and `/v1/watchdogs` endpoints are blueprint roadmap
items and are NOT implemented; the live API has `/v1/keys/trial` and
`/v1/query/entity`. Discovery: MCP Registry, Smithery, Glama, Cursor Directory and
Claude Code plugin directories; LangGraph/CrewAI CRE starter templates; 50-credit
trial conversion trigger; design-partner outreach (10 proptech/CRE AI founders).

**30-day execution checklist (blueprint, with live state):** Days 1-3 (4-6 Jan 2027)
incorporate Record Seal Limited and open banking; Days 4-7 (7-10 Jan) update the
site footer with the NZBN, export the deck, submit NVIDIA Inception; Days 8-18
(11-21 Jan) top-5 open-portal ingestion (NYC ACRIS, Cook County IL, King County WA,
Travis County TX, Wake County NC) and Ed25519 receipts + public JWKS; Days 19-30
(22 Jan-2 Feb) Stripe HTTP 402 top-up links, MCP listings, first 10 design partners,
AWS Activate claim. Live state on 31 Dec 2026: Ed25519 receipts + JWKS are already
implemented on main (#2160, pending redeploy); the top-5 metro priority is row #2309;
the CRE examples are row #2311.

---

## (c) Active critical path

**4-day NVIDIA Inception push** (31 December 2026 to 4 January 2027):

1. **API redeploy with real ingested data (row #193).** Current main is redeploy-ready:
   Ed25519 JWS receipts + public JWKS, fail-closed licence gate, and the three staged
   US slices (2,000 records) bundled so `/v1/query/entity` returns `status: "found"`
   with real facts. The operator runs the deploy checklist
   (`docs/plan/recordseal-deploy-checklist.md`): set
   `RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8`, `npx wrangler deploy`, then
   `npm run smoke -- --url https://api.recordseal.app`. Lanes never deploy.
2. **Colab T4 cuDF benchmark (row #2198).** Run the bundled notebook on a free T4,
   return the results archive, and add the measured CPU-vs-GPU comparison (or the
   negative result) to the white paper §4.2 and §7.
3. **4 January 2027 incorporation.** Record Seal Limited incorporates.
4. **Then AWS Activate.** Apply after incorporation with the measured baseline and the
   live product.

Supporting work on the same path: NIM embedding access unblock (#2197), signed
per-match provenance (#2199), licence-register rows (#2310), CRE beachhead examples
(#2311), and the top-5 metro priority (#2309). The loop fixes (#190, #189, #191,
#194) and the master-plan freshness cron (#196) are tracked by the loop store. **Dated
claim (source: `public.backlog_rows` / `loop.items`, read 2027-01-02T04:20Z; checked by
`node bin/check-plan-claims.mjs` in paystage-ops):** on 2027-01-01 loop work was what
delayed the Inception path — the earlier sentence "loop work does not delay the Inception
path" is withdrawn; #189, #190, #191, #194 and #196 are `done` at this reading.
<!-- plan-claim: {"id":"loop-work-inception-path","source":"public.backlog_rows","date":"2027-01-02T04:20Z","rows":{"189":"done","190":"done","191":"done","194":"done","196":"done"}} -->

---

## (d) Dated milestones and completion log

| Date (2026 unless noted) | Milestone | Evidence / live URL |
|---|---|---|
| 29 Dec | `recordseal.app` registered and Cloudflare zone active; data service named Recordseal; plan revised | recordseal/recordseal; plan revision |
| 30 Dec 08:38 NZDT | Operator go-ahead for API MVP and US staging; NZ practice source list and answer/receipt schema locked | `docs/specs/recordseal-nz-practice.md` |
| 30 Dec | API MVP, trial keys (50 credits, no card), signed receipt + licence gate, MCP server, US staging rows filed and closed (#2157-#2161) | project main; rows #2157-#2161 |
| 30 Dec | `@recordseal/mcp-server` 0.1.0 published (03:28Z), 0.1.1 (09:28Z), 0.1.2 (09:38Z) | npm registry |
| 30 Dec | `recordseal/recordseal` (private) and `recordseal/mcp-server` (public) repos created and pushed; history scrubbed of banned terms; `scripts/scan-terms.mjs` added | recordseal repos |
| 30 Dec | Three free US slices staged and hash-verified (2,000 records); terms/licence manifest recorded | `/srv/warehouse/datasets/recordseal/manifest.jsonl`; #2159 |
| 30 Dec | Entity-resolution benchmark measured: 95.0% strict / 99.0% confirmed merge precision on 200-entity sample | White paper §4.1; #2166 |
| 30 Dec | CPU pandas baseline measured at scale 1/100/500 (0.457 s / 6.738 s / 58.346 s) | White paper §4.2; #2198 |
| 30 Dec | NIM hosted embedding access probed and blocked (HTTP 400 DEGRADED / 404); RAPIDS cuDF T4 notebook and slices packaged | #2197, #2198; white paper §4.2 |
| 30 Dec | API redeploy-ready on current main (Ed25519 + JWKS + fail-closed gate + 2,000 staged records); live Worker still pre-#2160 | `docs/plan/recordseal-deploy-checklist.md`; #193 |
| 30 Dec | Landing and white paper moved to light theme; white paper updated for Ed25519 receipts and licence gate | recordseal/recordseal main `9c1e83a8b`, `4ef183b7f` |
| 31 Dec | **White paper published live** at `https://recordseal.app/whitepaper` (HTTP 200), linked from the landing nav and Technology section | recordseal/recordseal main `5c9fb28d9`, `4ef183b7f` |
| 31 Dec | Master plan (#195) written as the single source of truth; freshness cron (#196) queued behind the Inception path | this file |
| 31 Dec | Blueprint v2 PDF received and folded in with the four corrections (API 0.1.0, `_provenance`, no robots.txt line, 95.0%/99.0% CPU baseline) | this file |
| 31 Dec | `sitemap.xml` + `robots.txt` added to recordseal.app for Search Console | recordseal/recordseal `503ca45f9`; Pages deploy `e8afe933` |
| 31 Dec | Light theme made the default on recordseal.app and the white paper | recordseal/recordseal `9c1e83a8b`; Pages deploy `74bbc678` |
| 31 Dec | Colab T4 cuDF notebook + PoC zip sent to gb (self-contained data, auto-unzip, results zip) | email 13:03 NZDT; row #2198, commit `a35f1c694` |
| 31 Dec | Confirmed decisions recorded: white paper published 31 Dec; RunComputer 30-day plan (#191) takes overflow; no account-3 top-up; OpenGateway off; OPEN_ROUTER triage-only | this file |
| 4 Jan 2027 | Record Seal Limited incorporation (scheduled) | pending |

---

## (e) Open blockers and decisions waiting on the operator

### Blockers

1. **API redeploy (row #193).** Live `api.recordseal.app` is still the pre-#2158/#2160
   HMAC build (version 0.1.0, JWKS 404). Current main is redeploy-ready. The operator
   holds the Cloudflare wrangler/DNS/Durable Object credentials and the Ed25519
   signing key on the Z440; the exact checklist is
   `docs/plan/recordseal-deploy-checklist.md`. This is the top Inception blocker.
2. **NVIDIA NIM embedding access (#2197).** Hosted embeddings return HTTP 400
   `DEGRADED` for the two embed models and 404 for other ids. Needs NVIDIA account /
   Inception function access. No NIM accuracy or latency claim until then.
3. **RAPIDS cuDF GPU benchmark (#2198).** No free-T4 runtime on the Z440; the Colab
   notebook and slices were sent to gb on 31 Dec. Needs a T4 run and the results
   archive returned. No GPU speed-up claim until then.
4. **Licence approvals.** No source has an approved licence row yet; the fail-closed
   gate therefore serves no facts. NZ practice rows are practice-only. US slices need
   licence rows approved and reviewed before they can contribute to a saleable answer.
5. **Live Stripe billing.** No live Stripe key is configured; prepaid checkout and
   webhook are tested offline only. Enable after rate limiting and abuse controls.
6. **MCP Registry listing.** `server.json` is prepared at 0.1.2 and held for review;
   npm publication is already live at 0.1.2.
7. **Loop work (not a RecordSeal product blocker).** #190 merge push refusal, #194
   holiday cooldown re-arm and #189/#191 router wiring are `done` at the 2027-01-02
   store reading (source: `public.backlog_rows` / `loop.items`; checked by
   `node bin/check-plan-claims.mjs`); account-2 and account-3 remain 402 and the holiday
   route is the only lane route. The earlier "queued behind the Inception path and do not
   delay it" sentence was stale on 2027-01-01 and is withdrawn.

### Decisions waiting on the operator

- Run the API redeploy checklist (Cloudflare credentials + signing key held by the
  operator).
- Run the Colab T4 cuDF benchmark and return the results archive.
- Approve licence rows for the staged US sources (and any paid coverage purchase).
- Confirm when to enable live Stripe billing and the MCP Registry listing.

### Confirmed decisions (31 December 2026)

- **White paper published 31 Dec 2026** at `https://recordseal.app/whitepaper`.
- **RunComputer 30-day plan (#191) takes overflow:** route order holiday ->
  `plan.runcomputer.id/v1` (`runcomputer/plan`, `qwen4-35b-a3b-uncensored-plan`) ->
  NVIDIA overflow (#189) -> account-3 -> OPEN_ROUTER triage-only; 429 cooldown on
  every route.
- **No account-3 top-up:** account-3 stays off; account-2 and account-3 remain 402.
- **OpenGateway off.**
- **OPEN_ROUTER triage-only:** used only when all routes above are blocked.

# Verifiable entity resolution for AI agents on NVIDIA NIM and RAPIDS

**RecordSeal white paper — draft for review, updated 2026-12-30 after #2160 (row #2201). Not published.**
Reviewer: gb. This draft separates what has been measured from what is implemented in
code from what is planned; the status table in §7 is the claim boundary for publication.

## 1. Problem

AI agents are increasingly asked to act on real-world entities: a parcel, a company, an
address, a court docket, a traffic incident. The records that describe those entities are
spread across county assessment rolls, municipal open-data feeds and federal court
dockets. They use different identifiers, different name conventions and different update
cycles. An agent that answers from a single source misses liens, crashes or ownership
changes; an agent that answers from a language model alone invents them.

The failure is not only accuracy. A downstream operator needs to know *which* source
record produced an answer, *which* licence permitted its use, *which* model or matcher
resolved the entity, and *when* the answer was computed. Without that chain a plausible
answer is indistinguishable from a fabricated one, and an agent cannot be audited after
it acts.

RecordSeal is a product API and MCP server for agents that resolves entities across
public records and returns each answer with a signed provenance receipt. This paper
describes the architecture, the resolution method, the benchmark results measured so
far, the provenance model, and the roadmap for the NVIDIA NIM and RAPIDS components.

## 2. Architecture

The pipeline has five stages. Stages 1–2 and the CPU resolution path are implemented and
tested; the NIM embedding matcher, the RAPIDS cuDF benchmark and the GPU production path
are PoC/planned and labelled as such below.

```
  public sources (property / court / traffic)
        │
        ▼
  [1] ingest + licence gate ──► raw records with source_id, licence_record_id,
        │                        exact CSV-line SHA-256 and terms SHA-256
        ▼
  [2] normalise + exact-identifier graph
        │   exact joins first; ambiguous identifiers never merge
        ▼
  [3] candidate blocking + scoring
        │   deterministic lexical baseline (today)
        │   NVIDIA NIM embeddings + LSH blocking + cosine scoring (PoC, #2197)
        ▼
  [4] GPU join / dedupe at scale
        │   CPU pandas baseline (today)
        │   NVIDIA RAPIDS cuDF / cudf.pandas (benchmark planned, #2198)
        ▼
  [5] answer synthesis + Ed25519 JWS provenance receipt
        │   NIM chat synthesis with source_id enforcement (code, #2172)
        │   RAPIDS reranking service with deterministic fallback (code, #2172)
        ▼
  REST API (Cloudflare Worker) + MCP server ──► answer + recordseal.receipt.v1
```

**Staged data.** Three free US slices are staged and hash-verified: New York property
assessment rolls (1,000 rows), Chicago traffic crashes (500 rows) and CourtListener
dockets (500 rows) — 2,000 raw records. The manifest records each slice's SHA-256,
saved terms page and licence row.

**Licence gate.** The graph layer requires every raw record to name a
`licence_record_id`; graph construction refuses a record whose licence row is missing,
belongs to a different source, or has no valid `terms_sha256` (#2165). The Worker code
on main additionally enforces a fail-closed gate before spending a credit or signing a
receipt (#2160): every contributing source carries a compact `licence_check`, and its
authoritative row (optional `RECORDSEAL_LICENCES` KV, key `licence:<licence_id>`) must
be approved, unexpired, inside its review date, permit commercial use and
redistribution, and match the compact terms hash and permits. A missing, unclear,
unapproved or terms-changed row blocks with `503 licence_check_failed`; a terms-hash
change reopens review. No licence rows exist yet, so no source can contribute facts.

**API surface.** Current main's Worker code exposes `GET /health`,
`GET /.well-known/recordseal-receipt-key.json`, `POST /v1/keys/trial`,
`GET /v1/credits/balance`, `POST /v1/credits/checkout`, `POST /v1/credits/webhook` and
`POST /v1/query/entity`; the MCP server exposes the same query as a tool. The live
`api.recordseal.app` Worker responds (HTTP 200) and reports `receipt.configured: true`
and `storage.configured: true`, but runs a pre-#2160 build with HMAC-SHA256 receipts;
current main's Ed25519/JWS receipts, public JWKS and fail-closed licence gate are not
deployed yet. Trial spend and idempotent purchase credit run atomically on a per-key
ledger in a Durable Object; Stripe prepaid checkout and its signed webhook are tested
offline in test mode, with no live Stripe key and no real payment taken. The answer
contract (`recordseal.answer.v1`) carries `status`, `facts`, `conclusion` (always
`null`), `coverage` and an Ed25519 JWS `_provenance`.
`/v1/synthesize`, `/v1/bounty` and `/v1/watchdogs` are not implemented and `/health`
names them as such.

## 3. Method

### 3.1 Exact identifiers first

Resolution starts with exact identifier joins. One `(scheme, value, jurisdiction)` maps
to at most one entity. The staged adapters use NY property keys and addresses, Chicago
crash and IDOT control numbers, and CourtListener docket IDs, court-prefixed docket
numbers, core docket numbers, PACER case IDs and court codes.

An identifier that appears on conflicting records is never merged. The exact mapping is
removed, the entities stay separate, and a candidate edge records the conflict
(`match_method: "ambiguous_identifier"`). The staged slice contains cross-court
`pacer_case_id` collisions, so this rule is exercised by real data rather than a
synthetic fixture.

### 3.2 Aliases, edges and unresolved candidates

Spelling and filing variants are stored as aliases with `source_id`, `raw_record_id` and
confidence. Edges carry `match_method`, `match_confidence`, a mandatory `raw_record_id`
and any coverage limitation. Unresolved candidates are returned in a separate array and
never have a target entity. Every edge, alias and candidate traces to a raw record and
its licence row; `validateGraphTraceability` fails the build if that chain breaks.

### 3.3 Candidate blocking and NIM embedding scoring

The deterministic baseline uses name/address blocking keys and lexical similarity. The
NVIDIA NIM PoC (row #2197) embeds company and owner names and addresses with a hosted
NIM embedding model (`nvidia/nemotron-3.5-embed-1b`), blocks candidate pairs with
deterministic sign-bit LSH over mean-centred embedding coordinates (16 bands × 16 bits)
and scores candidates by cosine similarity (0.65 × name + 0.35 × address when both
fields exist, match threshold 0.82). Embeddings are cached in SQLite keyed by model,
input type and text hash; retries honour `Retry-After`; result files are deterministic
and contain no timestamps or credentials. The script runs offline against a mock NIM
server for tests, and `--dry-run` validates the three staged slices (1,000 NY records,
743 CourtListener party mentions, 500 Chicago addresses) against the manifest hashes.

### 3.4 RAPIDS cuDF benchmark

Row #2198 runs the same join/dedupe pipeline in CPU pandas and RAPIDS `cudf.pandas` on
the same data, recording dataset sizes, hardware, runtimes and speed-up. The CPU pandas
baseline is measured on the Z440 host and reproduces the reference resolver's counts at
scale 1; the free-T4 `cudf.pandas` run has not produced a result, so no cuDF speed-up
number is claimed here. Results and limitations are in §4.2.

### 3.5 Answer synthesis with source enforcement

The synthesis layer (row #2172) calls NVIDIA NIM through an OpenAI-compatible chat
endpoint when `RECORDSEAL_NIM_API_KEY` and `RECORDSEAL_NIM_MODEL` are configured. Every
claim must copy a `source_id` from a contributing retrieved record; a NIM claim whose
`source_id` is not a contributing record is dropped. Without NIM, claims are extracted
deterministically from the records' own facts and the limitation is recorded.

Retrieved records are reranked through a configured RAPIDS microservice
(`RECORDSEAL_RAPIDS_URL`) when present; otherwise a deterministic local
lexical/confidence score orders them and the limitation is recorded. If any requested
source class was not checked, `answer.status` is `incomplete-coverage` even when other
sources returned facts.

### 3.6 Evaluation method

The measured benchmark (row #2166) evaluates the CPU entity-resolution graph on the
three staged slices: 2,000 raw records → 4,569 resolved entities, of which 210 merge two
or more records and 4,359 are singletons (1,132 NY owner singletons, 3,227 other
singletons).

A deterministic stratified sample of 200 entities was drawn with seed
`recordseal-2166-sample-2026-12-30`: 100 merged entities, 50 NY owner singletons and 50
other singletons. Each sampled entity was hand-checked against its raw records and
blocking candidates and given one verdict: `correct_merge`, `false_merge`,
`unverified_merge`, `correct_singleton` or `missed_merge`. An `unverified_merge` is a
same-normalised-name merge with conflicting mailing addresses and no shared co-owner; it
counts against strict precision and is not counted as a known false merge. Confidence
intervals are 95% Wilson intervals. The hand-check is a single-reviewer adjudication
with the rationale recorded per row; there is no independent second reviewer.

## 4. Benchmark results

### 4.1 Entity resolution precision and recall (measured 2026-12-30)

| Metric | Count | Rate | 95% Wilson |
|---|---:|---:|---|
| Merge precision, strict | 95 / 100 | **95.0%** | 88.8%–97.8% |
| Merge precision, confirmed | 95 / 96 | **99.0%** | 94.3%–99.8% |
| Known false-merge rate, per merged entity | 1 / 100 | **1.0%** | 0.2%–5.4% |
| Pairwise false-merge rate, strict | 18 / 1,681 | **1.07%** | — |
| Pairwise false-merge rate, confirmed | 14 / 1,681 | **0.83%** | — |
| Entity recall, confirmed | 192 / 200 | **96.0%** | 92.4%–98.0% |
| Entity recall, strict | 191 / 200 | **95.5%** | 91.7%–97.6% |
| Pairwise recall, confirmed | 1,663 / 1,675 | **99.28%** | 98.7%–99.6% |
| Pairwise recall, strict | 1,663 / 1,679 | **99.05%** | — |

Verdicts: 95 `correct_merge`, 1 `false_merge`, 4 `unverified_merge`, 99
`correct_singleton`, 1 `missed_merge`. Pairwise precision is 98.93% strict / 99.17%
confirmed.

A full-graph scan of all 210 merged entities finds 2 known false merges — entity #45
`HOMEOWNERS` and entity #38 `Associates` — a known false-merge rate of **2 / 210 =
0.95%** of merged entities. Both come from the same cause: the NY owner parser treats
each owner slot as a separate name, so a generic second-slot token becomes its own
entity and collides across unrelated organisations.

Exact identifiers were precise: addresses, courts and dockets produced no false merges
in the sample. The dominant residual errors are name-variant misses: `CTHoffman, L.P.`
vs `CT Hoffman L.P.`, `WILLIAM J CODY JR.` vs `William Cody`, a `(Trustee)` role suffix,
a middle-name expansion, and one line-wrapped owner name split across two slots. Four
same-name NY owner merges had conflicting mailing addresses and no shared co-owner and
are reported as unverified rather than confirmed.

**Limits.** The sample is 200 entities; the Wilson intervals are the honest range for
entity-level rates. Recall is measured against blocking candidates from the sampled
entities, so a missed merge sharing no blocking key is not counted. The hand-check has
one reviewer.

### 4.2 NIM and RAPIDS PoC benchmark status (2026-12-30)

**RAPIDS CPU pandas baseline (measured, #2198).** On the Z440 host (Intel Xeon
E5-2695 v4, 36 vCPU, 60.7 GiB RAM, no GPU; Python 3.14.4, pandas 3.1.2, numpy 2.6.0),
the #2198 join/dedupe pipeline measures:

| Scale | Rows | Parquet | CPU pandas median | Min–Max | Digest prefix |
|---:|---:|---:|---:|---:|---|
| 1 | 2,000 | 0.19 MB | 0.457 s | 0.436–0.477 s | `760bf620…` |
| 100 | 240,000 | 10.6 MB | 6.738 s | 6.292–6.777 s | `c2031ac2…` |
| 500 | 1,200,000 | 50.9 MB | 58.346 s | 38.495–61.906 s | `0d7f3b46…` |

One warm-up and three timed runs; median reported. At scale 1 the vectorised pipeline
reproduces the reference resolver exactly: 4,569 entities, 5,190 identifiers, 324
aliases, 3,348 edges and 36 candidates from 2,000 raw records. The scale-500 spread is
host load on the shared Z440, not a pipeline change. **The GPU run has since executed (2 January 2027, row #2384):** the same pipeline in
`cudf.pandas` on a free Tesla T4 reproduces the CPU output byte for byte and runs
2.33x faster at 240,000 rows and 2.43x at 1,200,000 rows (§4.3).

**NIM embedding matcher (blocked, #2197).** The script, SQLite cache, retry/backoff,
LSH blocking, cosine scoring and offline tests are complete, but live hosted embeddings
remain blocked by the NVIDIA account's function access. On 2026-12-30 11:35 UTC a
re-probe across every key alias and all 33 model ids from `GET /v1/models` (which
returned 200) returned HTTP 400 `DEGRADED function cannot be invoked` for
`nvidia/nemotron-3.5-embed-1b` and `nvidia/nemotron-3.5-embed-8b`, and HTTP 404
`Not found for account` for every other embedding model id. No live NIM matches file
exists; the pipeline is verified only against a local mock NIM server.

This draft therefore makes **no** NIM embedding accuracy/latency claim. The cuDF
speed-up is measured (§4.3) and is claimed only at the scale and hardware stated there. The measured benchmark results are the CPU entity-resolution
precision/recall in §4.1 and the CPU pandas baseline above. The NIM and RAPIDS GPU
numbers will be added, with hardware and dataset sizes, before this paper is published.

### 4.3 RAPIDS cuDF vs pandas, measured 2027-01-02 (row #2384)

The same join/dedupe pipeline runs twice over the same staged data — CPU pandas and RAPIDS
cuDF via `cudf.pandas` — and the two outputs must agree byte for byte (SHA-256 digest
comparison inside the run). Measured on Colab, Tesla T4 16 GB, cuDF 26.06, pandas 2.2.3,
2-vCPU Xeon @ 2.00 GHz; one warm-up plus three timed runs, median reported:

| Rows | CPU pandas | GPU cuDF | Speed-up | Output digest |
|---:|---:|---:|---:|---|
| 240,000 | 10.36 s | 4.44 s | 2.33x | identical |
| 1,200,000 | 51.15 s | 21.08 s | 2.43x | identical (`0d7f3b46…`) |

At 1,200,000 rows the corpus is 600,000 NY property assessment rolls, 300,000 Chicago
traffic crashes and 300,000 CourtListener dockets (50.9 MB of parquet). Per-stage speed-ups
at that scale:

| Stage | CPU | GPU | Speed-up |
|---|---:|---:|---:|
| `load_parquet` | 1.59 s | 0.14 s | **11.68x** |
| `identifier_conflicts` | 16.14 s | 1.65 s | **9.78x** |
| `summarise` | 4.77 s | 0.68 s | **7.06x** |
| `ny_resolve` | 18.93 s | 9.48 s | **2.00x** |
| `dockets_resolve` | 6.47 s | 5.93 s | **1.09x** |
| `chicago_resolve` | 3.30 s | 3.19 s | **1.03x** |

The Z440 CPU reference (Xeon E5-2695 v4, 36 threads, pandas) runs 1,200,000 rows in
58.35 s and 240,000 rows in 6.74 s, so the GPU column is faster than a 36-thread server CPU
on the same data.

**Limitations, stated plainly.** The scale is modest (1.2 M rows, not the warehouse); the GPU
is an entry-level T4, not a data-centre part; the pandas baseline runs on 2 vCPUs, which
flatters the ratio against a many-core host; and the entity-resolve stages are not yet
GPU-optimised, which is exactly where they show 1.03–1.09x. The 2.4x end-to-end figure is a
measurement at this scale on this hardware, not a projection.

## 5. Provenance model

Every answer carries `_provenance` with schema `recordseal.receipt.v1`. On current
main (#2160) the receipt contains:

- `rid` (receipt id), `iss: "recordseal.app"`, `iat` and `exp` (24-hour lifetime);
- `subject` (`entity`, `id`, `jurisdiction`);
- `answer_sha256` — the SHA-256 of the canonical JSON of the answer;
- `sources[]` — each contributing source with its `source_id`, source class and compact
  `licence_check` (licence id, version, `terms_sha256`, permits, attribution, expiry);
- `coverage` — checked sources, unchecked sources and limitations;
- `licence_check` — receipt-level status (`all-sources-approved` or
  `no-sources-checked`) and the per-source checks;
- `jws` and `signature` — an Ed25519 compact JWS (`alg: "EdDSA"`, default `kid:
  "recordseal-receipt-v1"`) over the canonical protected header and receipt payload.

**What the signature proves.** The holder of the Ed25519 issuer key signed this payload
for this `kid`, the answer digest matches, and the receipt has not expired. The public
JWKS is served at `GET /.well-known/recordseal-receipt-key.json`; `verifyReceipt` in
`api/src/receipt.js` checks the JWS and Ed25519 signature, that the JWS payload is the
canonical receipt payload, `iss`/`exp`, the answer digest and every compact
`licence_check`. **What it does not prove.** It does not prove the source data are true
or complete, and it does not compute a verdict: `answer.conclusion` is always `null`.
Coverage, retrieval time and match confidence are what a verifier reads next.

**Deployment status.** The live `api.recordseal.app` Worker has not been redeployed
since #2160 and still reports `receipt.alg: HMAC-SHA256`, `kid: hmac-v1` on `/health`.
A redeploy from current main ships the Ed25519/JWS receipt, JWKS and fail-closed
licence gate without changing the payload shape. Row #2199 adds per-match signed
provenance for resolved matches (source record hashes, NIM model id and version,
similarity and confidence scores, timestamp, verifier script); that work is not yet
merged.

**Licence provenance.** The licence gate runs on the graph and the Worker request path,
not as a post-hoc note. The receipt records per-source licence checks so a verifier can
see which terms permitted the use. Because the gate fails closed and no licence rows
exist yet, a query currently returns no facts and `licence_check.status:
"no-sources-checked"`.

## 6. Roadmap

**Now (implemented and tested in the repository).** Exact-identifier entity graph with
licence traceability; deterministic candidate blocking and lexical scoring; Ed25519 JWS
receipts with a public JWKS and verification, plus the fail-closed licence gate
(#2160); Cloudflare Worker API contract and MCP server; 50-credit trial issuance with
an atomic per-key credit ledger in a Durable Object and test-mode Stripe prepaid
checkout/webhook; the measured precision/recall sample and recompute script; the CPU
pandas RAPIDS baseline and equivalence check (#2198).

**Next (PoC and publication gates).**
1. Finish the NIM embedding benchmark (#2197, blocked on NVIDIA account function
   access) and the RAPIDS cuDF-vs-pandas GPU benchmark (#2198, blocked on a free T4
   runtime), record hardware and dataset sizes, and add both result sets to §4.
2. Merge the signed per-match provenance and verifier (#2199).
3. Publish the benchmark and architecture diagram on recordseal.app under Technology,
   labelled running now vs planned (#2200).
4. Redeploy the Worker from current main so the live receipt moves from HMAC-SHA256 to
   Ed25519/JWS with the public JWKS and fail-closed gate; enable live Stripe billing
   only after rate limiting and abuse controls are in place.
5. Add licence-register rows (the `RECORDSEAL_LICENCES` KV /
   `recordseal_license_checks` register) so source approvals are stored and reviewed,
   not implied.

**Later (scale and coverage).** Expand beyond the three staged slices with county source
modules (New York County, Kings, Queens — rows #2202–#2204) and the 28-row catalogue;
run the join/dedupe pipeline on GPU in production; implement `/v1/synthesize`,
`/v1/bounty` and `/v1/watchdogs`; expose a public receipt verifier UI/client.

## 7. Status of claims in this draft

| Claim | Status on 2026-12-30 |
|---|---|
| Exact-identifier graph, aliases, candidates | Implemented and tested (#2165) |
| Precision/recall numbers in §4.1 | Measured on 200-entity hand-checked sample (#2166) |
| NIM synthesis + RAPIDS reranking code path | Implemented and tested with mocks (#2172); not deployed |
| Trial keys, atomic per-key credit ledger, test-mode Stripe checkout/webhook | Implemented and tested offline (#2158); no live Stripe key or real payment |
| NIM embedding matcher | Implemented and offline-tested (#2197); live hosted embedding blocked by account access (re-probed 11:35 UTC: HTTP 400 DEGRADED / 404); no benchmark result yet |
| RAPIDS CPU pandas baseline | Measured on Z440 at scale 1/100/500 (#2198); reproduces reference counts at scale 1 |
| RAPIDS cuDF vs pandas GPU speed-up | **Measured 2027-01-02 (#2384)**: 2.33x at 240k rows, 2.43x at 1.2M rows, byte-identical output (§4.3) |
| Fail-closed licence gate (Worker) | Implemented and tested on main (#2160); reads optional `RECORDSEAL_LICENCES` KV; no licence rows exist yet, so no source contributes |
| Ed25519 JWS receipt, public JWKS and verifier | Implemented and tested on main (#2160); not deployed — live Worker still reports HMAC-SHA256/hmac-v1 |
| Live Worker health contract | `GET https://api.recordseal.app/health` returned HTTP 200 on 2026-12-30 with `receipt.alg: HMAC-SHA256`, `receipt.configured: true`, `storage.configured: true` (pre-#2160 build) |
| Per-match signed provenance + verifier | In progress (#2199) |
| GPU components in production | Not in production |

**Publication gate.** Nothing in this draft is published. It is sent to gb for review;
the NIM and RAPIDS benchmark numbers must be added and the status table re-checked
before any public release.

### 7.3 Planned NVIDIA work

The measurement in §4.3 is the first step: the same pipeline, identical output, 2.4x end to
end and up to 11.7x on individual stages. What follows is planned work, not measured, and no
number below is a claim about a result we have not run.

1. **Verifiable agent answers (headline).** A plain-English question goes to GPU retrieval
   (NeMo Retriever embeddings over the staged corpus), then to GPU entity resolution, and
   returns an answer with a signed receipt naming the rows it used. The differentiator is the
   receipt, not the prose: every claim in the answer is tied to a source row the reader can
   recompute.
2. **GPU entity resolution at warehouse scale.** Model the joined records as a graph and use
   cuGraph to find match clusters across hundreds of millions of rows, replacing the
   join-per-source approach that dominates the runtime today. §4.3 shows where the time is —
   `ny_resolve` at 2.00x and the other resolve stages at 1.03–1.09x — so this is the largest
   remaining gain.
3. **Small task models, not fact memorisation.** Fine-tune a small Nemotron-class model,
   served through NIM, to translate a question into the structured query the resolver runs: a
   query-writing task, not a knowledge store, so the model never becomes the source of a
   factual claim. The facts stay in the records and the receipt. Blocked today by NIM function
   access on the current account (§4.2).
4. **Reference agent.** Publish the `@recordseal/mcp-server` MCP server with a NIM-based agent
   that answers public-records questions with receipts, as a worked example a third party can
   run. The MCP server exists; the agent half does not.
5. **What the NVIDIA credits would fund.** Warehouse-scale benchmark runs on data-centre
   GPUs, the cuGraph and GPU fuzzy-matching work in (2), the small-model fine-tune and NIM
   serving in (3), and the reference-agent build in (4). They buy measurement and engineering
   time on hardware we do not hold here; they are not a production dependency, and nothing in
   §4.3 changes if they are not granted.

## 8. Evidence

- Staged slices and hashes: `data/recordseal/us-staging-2026-12-30/README.md`,
  `/srv/warehouse/datasets/recordseal/manifest.jsonl`.
- Resolution rules and traceability: `apps/recordseal/api/RESOLVE.md`,
  `apps/recordseal/api/src/resolve.js` (branch #2165).
- Precision/recall sample and metrics: `apps/recordseal/graph/precision-recall/`
  (branch #2166; `metrics.json`, `README.md`).
- Synthesis: `apps/recordseal/api/src/synthesis.js`, `api/README.md` (branch #2172).
- NIM matcher and live-access status: `apps/recordseal/poc/README.md`,
  `nim_match.py` (branch #2197).
- RAPIDS baseline, equivalence check and T4 notebook: `apps/recordseal/poc/README.md`,
  `results/cpu-z440-scale{1,100,500}.json` (branch #2198).
- Receipt contract, JWKS and licence gate: `apps/recordseal/api/src/receipt.js`,
  `jws.js`, `signing.js`, `licence.js`, `apps/recordseal/api/schema/answer.v1.schema.json`
  (main, #2160); deploy status in `docs/plan/recordseal-deploy-checklist.md`.
- Live contract probe: `GET https://api.recordseal.app/health` returned HTTP 200 on
  2026-12-30, reporting `receipt.alg: HMAC-SHA256`, `kid: hmac-v1`,
  `receipt.configured: true`, `storage.configured: true` — the live build predates
  #2160; current main's Ed25519 JWS + JWKS + fail-closed gate awaits redeploy.

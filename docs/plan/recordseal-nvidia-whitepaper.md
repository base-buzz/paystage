# Verifiable entity resolution for AI agents on NVIDIA NIM and RAPIDS

**RecordSeal white paper — draft for review, 2026-12-30 (row #2201). Not published.**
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
tested in the repository; the NIM embedding matcher, the RAPIDS cuDF benchmark and the
GPU production path are PoC/planned and are labelled as such below.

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
  [5] answer synthesis + provenance receipt
        │   NIM chat synthesis with source_id enforcement (code, #2172)
        │   RAPIDS reranking service with deterministic fallback (code, #2172)
        ▼
  REST API (Cloudflare Worker) + MCP server ──► answer + recordseal.receipt.v1
```

**Staged data.** Three free US slices are staged and hash-verified: New York property
assessment rolls (1,000 rows), Chicago traffic crashes (500 rows) and CourtListener
dockets (500 rows) — 2,000 raw records in total. The staging manifest records the
SHA-256 of each slice, the saved terms page and the licence row for every source.

**Licence gate.** Every raw record names a `licence_record_id`; graph construction
refuses a record whose licence row is missing, belongs to a different source, or has no
valid `terms_sha256`. A source whose terms forbid automated access or commercial reuse
stays flagged for case-by-case review and cannot contribute facts.

**API surface.** The live Worker exposes `GET /health`, `POST /v1/keys/trial`,
`GET /v1/credits/balance`, `POST /v1/credits/checkout`, `POST /v1/credits/webhook` and
`POST /v1/query/entity`; the MCP server exposes the same query as a tool. Trial credit
spend and idempotent purchase credit run atomically on a per-key ledger in a Durable
Object; Stripe prepaid checkout and its signed webhook are implemented and tested
offline in test mode, with no live Stripe key configured and no real payment taken.
The answer contract (`recordseal.answer.v1`) carries `status`, `facts`, `conclusion`
(always `null`), `coverage` and `_provenance`. `/v1/synthesize`, `/v1/bounty` and
`/v1/watchdogs` are not implemented and are named as such in `/health`.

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
the entity-level rates. Recall is measured against blocking candidates generated from
the sampled entities, so a missed merge sharing no blocking key is not counted. The
hand-check has one reviewer.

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
host load on the shared Z440, not a pipeline change. **No GPU speed-up is claimed:** the
RAPIDS `cudf.pandas` run on a free T4 has not run; row #2198 is blocked because the
headless lane has no GPU device, no browser/Colab/Kaggle session and no free-GPU
credential. The notebook, equivalence-checked benchmark script and CPU results are
committed on branch #2198.

**NIM embedding matcher (blocked, #2197).** The script, SQLite cache, retry/backoff,
LSH blocking, cosine scoring and offline tests are complete, but live hosted embeddings
remain blocked by the NVIDIA account's function access. On 2026-12-30 11:35 UTC a
re-probe across every key alias and all 33 model ids from `GET /v1/models` (which
returned 200) returned HTTP 400 `DEGRADED function cannot be invoked` for
`nvidia/nemotron-3.5-embed-1b` and `nvidia/nemotron-3.5-embed-8b`, and HTTP 404
`Not found for account` for every other embedding model id. No live NIM matches file
exists; the pipeline is verified only against a local mock NIM server.

This draft therefore makes **no** NIM embedding accuracy/latency claim and **no** cuDF
speed-up claim. The measured benchmark results are the CPU entity-resolution
precision/recall in §4.1 and the CPU pandas baseline above. The NIM and RAPIDS GPU
numbers will be added, with hardware and dataset sizes, before this paper is published.

## 5. Provenance model

Every answer carries `_provenance` with schema `recordseal.receipt.v1`. The receipt
contains:

- `rid` (receipt id), `iss: "recordseal.app"`, `iat` and `exp` (24-hour lifetime);
- `subject` (`entity`, `id`, `jurisdiction`);
- `answer_sha256` — the SHA-256 of the canonical JSON of the answer;
- `sources[]` — each contributing source with its `source_id`, source class and compact
  `licence_check`;
- `coverage` — checked sources, unchecked sources and limitations;
- `licence_check` — receipt-level status (`all-sources-approved` or
  `no-sources-checked`) and the per-source checks;
- `signature` — `{ alg: "HMAC-SHA256", kid: "hmac-v1", value }` over the canonical JSON
  of the receipt with `signature` removed.

**What the signature proves.** The holder of the receipt secret signed this payload, the
answer digest matches, and the receipt has not expired. **What it does not prove.** It
does not prove the source data are true or complete, and it does not compute a verdict:
`answer.conclusion` is always `null`. Coverage, retrieval time and match confidence are
what a verifier reads next. HMAC is symmetric, so today the verifier must hold the same
secret; this is an integrity and provenance receipt for an internal or operator-held
verifier, not a public-key attestation.

**Planned upgrade.** The plan's Ed25519/JWS signer with a public JWKS replaces HMAC
without changing the receipt payload shape. Row #2199 adds per-match signed provenance
for resolved matches: source record hashes, NIM model id and version, similarity and
confidence scores, and the timestamp, plus a verifier script. That work is not yet
merged; the current receipt is the HMAC contract above.

**Licence provenance.** The licence gate is part of the graph, not a post-hoc note: a
record without a valid licence row cannot enter the graph, and a source whose licence is
not approved cannot contribute facts or appear as checked. The receipt records the
per-source licence check so a verifier can see which terms permitted the use.

## 6. Roadmap

**Now (implemented and tested in the repository).** Exact-identifier entity graph with
licence traceability; deterministic candidate blocking and lexical scoring; HMAC-SHA256
receipts with canonical JSON and verification; Cloudflare Worker API contract and MCP
server; 50-credit trial issuance with an atomic per-key credit ledger in a Durable
Object and test-mode Stripe prepaid checkout/webhook; the measured precision/recall
sample and recompute script; the CPU pandas RAPIDS baseline and equivalence check
(#2198).

**Next (PoC and publication gates).**
1. Finish the NIM embedding benchmark (#2197, blocked on NVIDIA account function
   access) and the RAPIDS cuDF-vs-pandas GPU benchmark (#2198, blocked on a free T4
   runtime), record hardware and dataset sizes, and add both result sets to §4.
2. Merge the signed per-match provenance and verifier (#2199).
3. Publish the benchmark and architecture diagram on recordseal.app under Technology,
   labelled running now vs planned (#2200).
4. Replace HMAC with Ed25519/JWS and a public JWKS; enable live Stripe billing only
   after rate limiting and abuse controls are in place.
5. Add the licence-check register table so source approvals are stored, not implied.

**Later (scale and coverage).** Expand beyond the three staged slices with county source
modules (New York County, Kings, Queens — rows #2202–#2204) and the 28-row catalogue;
run the join/dedupe pipeline on GPU in production; implement `/v1/synthesize`,
`/v1/bounty` and `/v1/watchdogs`; expose a public receipt verifier.

## 7. Status of claims in this draft

| Claim | Status on 2026-12-30 |
|---|---|
| Exact-identifier graph, aliases, candidates, licence gate | Implemented and tested (#2165) |
| Precision/recall numbers in §4.1 | Measured on 200-entity hand-checked sample (#2166) |
| NIM synthesis + RAPIDS reranking code path | Implemented and tested with mocks (#2172); not deployed |
| Trial keys, atomic per-key credit ledger, test-mode Stripe checkout/webhook | Implemented and tested offline (#2158); no live Stripe key or real payment |
| NIM embedding matcher | Implemented and offline-tested (#2197); live hosted embedding blocked by account access (re-probed 11:35 UTC: HTTP 400 DEGRADED / 404); no benchmark result yet |
| RAPIDS CPU pandas baseline | Measured on Z440 at scale 1/100/500 (#2198); reproduces reference counts at scale 1 |
| RAPIDS cuDF vs pandas GPU speed-up | Not run (#2198 blocked: no free T4 runtime/GPU device); no speed-up claimed |
| HMAC-SHA256 receipt | Implemented and live in the Worker contract |
| Live Worker health contract | `GET https://api.recordseal.app/health` returned HTTP 200 on 2026-12-30 |
| Ed25519/JWS public verifier | Planned |
| Per-match signed provenance + verifier | In progress (#2199) |
| GPU components in production | Not in production |

**Publication gate.** Nothing in this draft is published. It is sent to gb for review;
the NIM and RAPIDS benchmark numbers must be added and the status table re-checked
before any public release.

## 8. Evidence

- Staged slices and hashes: `data/recordseal/us-staging-2026-12-30/README.md`,
  `/srv/warehouse/datasets/recordseal/manifest.jsonl`.
- Resolution rules and traceability: `apps/recordseal/api/RESOLVE.md`,
  `apps/recordseal/api/src/resolve.js` (branch #2165).
- Precision/recall sample, hand-check and metrics: `apps/recordseal/graph/precision-recall/`
  (branch #2166; `metrics.json`, `README.md`).
- Synthesis layer: `apps/recordseal/api/src/synthesis.js` and `apps/recordseal/api/README.md`
  (branch #2172).
- NIM embedding matcher and live-access status: `apps/recordseal/poc/README.md`,
  `apps/recordseal/poc/nim_match.py` (branch #2197).
- RAPIDS CPU baseline, equivalence check and T4 notebook: `apps/recordseal/poc/README.md`,
  `apps/recordseal/poc/results/cpu-z440-scale{1,100,500}.json` (branch #2198).
- Receipt contract: `apps/recordseal/api/src/receipt.js`,
  `apps/recordseal/api/schema/answer.v1.schema.json`.
- Live contract probe: `GET https://api.recordseal.app/health` returned HTTP 200 on
  2026-12-30, reporting `receipt.alg: HMAC-SHA256`, `receipt.configured: true`, and the
  not-implemented list quoted in §2.

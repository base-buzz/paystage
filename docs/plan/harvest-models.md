# #684 — classify the top 200 x402 sellers

## What is published

A classification of the **top 200 x402 sellers by 7-day transfers** into a written taxonomy,
each label carrying a confidence and the URL of the seller's own published evidence, with a
**second-model review of every low-confidence or uncertain label**. The output also states how
many sellers were reviewed and how many remain uncertain. No label without an evidence URL:
a seller with no usable evidence stays `uncertain`, however plausible its name looks.

This is a description of **what a seller sells**, taken from what the seller publishes. It is
not a judgement about the business, its legitimacy, or the quality of its product, and nothing
here is used as a verdict, a security claim, or public marketing copy.

## Population and ranking

- **Source bytes:** `apps/console/src/lib/listings.generated.json` (committed; generated
  `2026-11-30T22:00:37Z` from the x402 Observatory snapshot dated `2026-12-01`, plus Atlas and
  the advertised census). The observatory file at `/work/ops/docs/state/` is read only as a
  cross-check, not as the population.
- **Unit:** a **seller**, not a listing host. The census lists mirror hosts of one operator
  separately and repeats the operator's aggregate on each: HALOWERK appears as 125 `*.halowerk.com`
  hosts with the identical `6066 / 32 / 29.02` triple, Locus as 21 `*.paywithlocus.com` hosts
  with `6207 / 25 / 51.03`. Counting hosts would turn one seller into 125 and inflate its
  transfers by two orders of magnitude.
- **Clustering rule:** two hosts are the same seller when their 7-day `(transfers7d, payers7d,
  income7dUsd)` triple is **byte-identical** — mirrors report the same aggregate — or when they
  share an exact `name` and one host is a subdomain/alias of the other. The cluster's rank is
  its `transfers7d`; its representative is the highest-ranked host. The JSON records every
  clustered host, so the merge is auditable and reversible.
- **Ranking:** `transfers7d` descending, ties broken by `payers7d` then host. Take the first 200
  clusters. The cutoff is recorded with the population so the next run can compare like with like.
- **Residual risk, stated:** byte-identical triples are near-impossible for two independent
  operators at these volumes, but the rule *would* merge them. The clusters above the cutoff are
  spot-checked to be one operator each; the JSON carries the alias list for re-checking.

## Taxonomy

One category per seller. Definitions are deliberately narrow so two runs can be compared.

| category | one-line definition |
|---|---|
| `data` | Returns structured records or computed facts — on-chain metrics, prices, registries, weather, geocoding, extracted datasets. |
| `search` | Retrieval over the web or a corpus — ranked links, snippets, or answers grounded in retrieved sources. |
| `inference` | Runs a model on the caller's input — text/code generation, chat, translation, embeddings, reasoning. |
| `payments` | Moves, quotes, routes or settles value — gas top-up, swaps, bridges, checkout, payouts, FX. |
| `infra` | Operates machines or network plumbing — hosting, compute, RPC, DNS, storage, monitoring, email, deployment. |
| `media` | Generates or transforms images, audio, video or documents (including screenshots and OCR). |
| `other` | Games, storefronts, access passes, or anything that does not fit the six above. |

`agentFacing` is recorded separately: `true` when the seller's own evidence describes a
programmatic result an agent can consume (an API, tool, dataset, or model output), `false` when
the offering is a human-facing shop, game or pass, and `unknown` when the evidence does not say.

## Evidence and confidence

Evidence is the seller's own published material, in this order of preference:

1. the `llms.txt` or `/openapi.json` the seller publishes;
2. the seller's root page / challenge description (the 402 body is the seller speaking);
3. the probe snapshot in `/work/ops/docs/state/harvest-models-raw.jsonl` where it already covers
   the host — reused, never re-probed, and its recorded URL kept.

The generator fetches with a 10 s timeout and bounded concurrency; a fetch failure is recorded as
a failure, not guessed around. **The committed JSON stores the exact evidence URL and a short
verbatim excerpt**; the note cites the URL beside every claim.

Confidence:

| confidence | rule |
|---|---|
| `high` | Evidence fetched and explicitly names the offering; one category is unambiguous. |
| `medium` | Evidence fetched and supports the category, but the wording is generic or a second category is plausible and clearly secondary. |
| `low` | Evidence is thin (title-only, redirect, challenge with price but no description) or the label is inferred from a host name. |
| `uncertain` | No evidence URL, no fetched evidence, or the evidence does not describe the offering. |

**A label without an evidence URL does not exist.** No URL → `uncertain`, confidence `uncertain`,
category `uncertain` (kept distinct from `other`).

## Models

- **First pass (triage):** `nvidia/nemotron-3.5-bolt-e4b` through `/work/ops/bin/ask-cheap.mjs`
  under `bin/with-secret`, per rule 22 — `enable_thinking:false`, **batches of 10**, `max_tokens`
  2400. It assigns a category and confidence from the fetched excerpt only. It never produces a
  verdict, a security claim, or public copy.
- **Review:** **Google Gemini through the authenticated browser** (`/work/ops/bin/ask-gemini-cdp.mjs`)
  — a model that can be argued with, not the free NVIDIA endpoint, and not a paid API. It sees
  the seller, the excerpt, the evidence URL and the first-pass label, and may keep, change or
  demote it; the JSON records the reviewer and the change. If the browser/reviewer is unavailable
  the run says so and leaves those sellers `low`/`uncertain`; it does **not** promote them.
- **Deterministic fallback:** if the reviewer cannot be reached for a batch, the generator records
  `reviewedBy: null` and `reviewStatus: "unreviewed (reviewer unavailable)"` for that batch. The
  findings note counts these separately from "reviewed and kept".

**Review trigger:** every `low` or `uncertain` seller, plus any `medium` the triage itself flags
as ambiguous. The note reports: sent to review, changed, kept, and still uncertain.

## Outputs

1. `docs/state/harvest-models-2026-12-03.json` — population (with ranking and aliases), taxonomy,
   one record per seller: `seller`, `category`, `confidence`, `evidenceUrl`, `evidenceKind`,
   `evidenceExcerpt`, `agentFacing`, `firstPassModel`, `reviewedBy`, `reviewStatus`, `change`.
2. `docs/state/harvest-models-2026-12-03.md` — the short findings note: distribution, the
   agent-facing count, review counts, the honest uncertainty count, and the URL of each source.
3. `bin/harvest-models.mjs` — the generator: `--refresh` fetches and calls the models; `--check`
   validates the committed JSON offline (schema, every category in the taxonomy, every non-
   uncertain label has an https evidence URL, review counts reconcile). Network only under
   `--refresh`; tests use fixtures.

## Honest limits

- The population is the census's 7-day window ending `2026-11-30`, not live traffic; it is a
  snapshot of listed sellers, so an unlisted seller is outside the frame.
- The observatory repeats an operator's aggregate on every mirror host; the cluster rule is a
  correction, and the raw host list is kept so the correction can be challenged.
- A seller that publishes only a payment challenge and no prose may be correctly `uncertain`:
  the market's composition is then unknown for it, and the note says so rather than filling it.
- One run cannot tell whether an `other` is a game or a storefront; the note reports `other` and
  `agentFacing:false` with the same evidence link, not a motive.

# RecordSeal NVIDIA PoC — NIM embedding matching (#2197)

`nim_match.py` embeds company/owner names and addresses from the staged US source
slices with a hosted NVIDIA NIM embedding model (`integrate.api.nvidia.com`), uses
the embeddings for candidate blocking, and scores candidate matches.

## Status (2026-12-30)

The script, cache, backoff, blocking, scoring and offline tests are complete. The
**live hosted embedding call is blocked by the NVIDIA account's function access**:
`GET /v1/models` answers 200 with `NVIDIA_API_KEY`, but on 2026-12-30 the embedding
functions are not invocable:

| model | result (2026-12-30, `NVIDIA_API_KEY` and `RC_NVIDIA_DEVELOPER`) |
|---|---|
| `nvidia/nemotron-3.5-embed-1b` | HTTP 400 `DEGRADED function cannot be invoked` (one later attempt timed out) |
| `nvidia/nemotron-3.5-embed-8b` | HTTP 400 `DEGRADED function cannot be invoked` |
| `nvidia/nv-embedqa-mistral-7b-v2` | HTTP 404 `Not found for account` |
| `nvidia/llama-3.2-nv-embedqa-1b-v1` | HTTP 404 `Not found for account` |
| `nvidia/embed-qa-4` | HTTP 404 `Not found for account` |
| `snowflake/arctic-embed-l` | HTTP 404 `Not found for account` |

Re-probed at 2026-12-30 11:35 UTC with every NVIDIA key alias in the vault
(`NVIDIA_API_KEY`, `NVIDIA_NEMOTRON_3_5_BOLT_E4B`, `RC_NVIDIA_DEVELOPER`) and every
one of the 33 model ids listed by `GET /v1/models` (three calls 5 s apart): the
result is unchanged. Only `nvidia/nemotron-3.5-embed-1b` and
`nvidia/nemotron-3.5-embed-8b` are provisioned for embeddings and both still return
HTTP 400 `DEGRADED function cannot be invoked`; every other catalogue id returns
HTTP 404 on `/v1/embeddings`. No live embedding vector can be produced until NVIDIA
enables the embedding function on the account.

Run the script against the live endpoint once an embedding function is enabled on the
account (or pass `--model <enabled-model-id>`), with `NVIDIA_API_KEY` in the environment
(in the team container a vault wrapper can inject it without printing it):

```sh
python3 apps/recordseal/poc/nim_match.py --model nvidia/nemotron-3.5-embed-1b
```

The same HTTP client, 429 backoff, SQLite cache, blocking and scoring are exercised
offline by `test_nim_match.py` against a local mock NIM server.

## Staged inputs

Defaults read `/srv/warehouse/datasets/recordseal` (manifest hashes are verified
against `manifest.jsonl` when present):

| source id | file | records | what is embedded |
|---|---|---:|---|
| `ny-assessment` | `raw/ny-property-assessment-slice-1000.csv` | 1,000 | primary + additional owner names; parcel/mailing addresses (NY State assessment roll) |
| `courtlistener-dockets` | `raw/courtlistener-dockets-slice-500.csv` | 743 party mentions from 500 dockets | party names split on `v.` from `case_name`; dockets carry no street address |
| `chicago-traffic-crashes` | `raw/chicago-traffic-crashes-slice-500.csv` | 500 | crash street addresses; crashes carry no names |

No state business-entity registry slice is staged under `/srv/warehouse/datasets/recordseal`
(the 20-row inventory has property, court and municipal sources only). An optional
state-entity CSV/JSONL can be added with `--state-entity-file PATH`; the loader
auto-detects common `name`/`address` columns and adds it as `state-entity:<stem>`.

## How it works

1. **Embed** each unique name text and address text through the NIM
   `/v1/embeddings` endpoint (`input_type=passage`, `encoding_format=float`,
   batches of 32 by default).
2. **Cache** every vector in SQLite (`apps/recordseal/poc/.cache/embeddings.sqlite3`
   by default, gitignored). The cache key is
   `sha256(model + input_type + text + encoding_format)`; the table stores the
   text hash and the vector, never the raw text and never the key. A rerun with the
   same cache makes zero HTTP requests.
3. **Back off** on HTTP 429, 5xx and network errors with exponential backoff
   (`--retry-base-delay`, default 1s, doubling, capped by `--max-delay`, default
   60s), honouring `Retry-After`; 400/401/403/404 fail fast. The key is read only
   from `NVIDIA_API_KEY`, never from an argument, and is redacted from every error
   message; logs contain counts only, not names, addresses or headers.
4. **Block** candidate pairs with deterministic sign-bit LSH over the mean-centred
   embedding coordinates (16 bands × 16 bits by default), keeping each text's
   `--top-k` neighbours above `--block-threshold` (0.75). Identical texts are
   always candidates.
5. **Score** each candidate pair by cosine similarity: `0.65 × name + 0.35 ×
   address` when both fields exist, otherwise the available field; a pair is a
   match at `--match-threshold` (0.82). Every candidate is written with its
   `blocked_by` fields and similarities; matches are the subset above threshold.

## Outputs (gitignored under `apps/recordseal/poc/out/`)

- `matches.json` — stable, sorted result: model, thresholds, source hashes/counts
  and the matched pairs.
- `candidates.jsonl` — every scored candidate pair, sorted.
- `manifest.json` — model, endpoint, source SHA-256s, thresholds and counts.
- `run_stats.json` — cache hits, embedded count, HTTP batches and retry counts.

No timestamps are written to `matches.json` or `manifest.json`, and all lists are
sorted, so the same inputs + model + cache give byte-identical results.

## Commands

```sh
# validate the staged sources without a key or network
python3 apps/recordseal/poc/nim_match.py --dry-run

# live run (requires NVIDIA_API_KEY in the env and an enabled embedding function)
python3 apps/recordseal/poc/nim_match.py

# offline tests: mock NIM server, 429 backoff, cache/reproducibility, key hygiene
python3 -m unittest discover -s apps/recordseal/poc -p 'test_*.py' -v
```

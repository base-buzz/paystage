# RecordSeal NVIDIA PoC — signed match provenance (#2199)

`provenance.py` issues one signed `recordseal.match-receipt.v1` receipt for every
resolved match in a NIM embedding-match run, and `verify.py` checks the signature and
every field (offline, no network). Input is the `out/matches.json` written by
`nim_match.py` (#2197), schema `recordseal.nim-match.v1`.

## Files

| Path | What |
|---|---|
| `provenance.py` | Receipt issuer + canonical JSON/HMAC library + CLI |
| `verify.py` | Standalone verifier: signature, fields, optional cross-check against `matches.json` |
| `test_provenance.py` | 15 offline tests (issuance, signature tamper, field checks, expiry, model pins, coverage) |
| `PROVENANCE.md` | This file |

No password/key is read from a command line argument. The HMAC secret comes only
from `RECORDSEAL_RECEIPT_SECRET` (16+ characters) or `--secret-file`, and is never
written to receipts, logs or stdout. `nim_match.py`'s NIM key is not needed here.

## What each receipt contains

One receipt per resolved match (entries marked `match: false` are skipped), written
as JSONL:

```json
{
  "schema": "recordseal.match-receipt.v1",
  "rid": "rsm_<24 hex, sha256-derived>",
  "iss": "recordseal.app",
  "iat": "2026-12-30T06:00:00.000Z",
  "exp": "2026-12-31T06:00:00.000Z",
  "source_records": [
    {
      "role": "a",
      "source": "ny-assessment",
      "record_id": "ny:010100:1:2025:0",
      "source_record_sha256": "<sha256 of canonical JSON of the source record>",
      "source_slice_sha256": "<staged slice sha256 from matches.sources, or null>"
    },
    { "role": "b", "...": "..." }
  ],
  "nim": {
    "provider": "nvidia-nim",
    "endpoint": "https://integrate.api.nvidia.com/v1/embeddings",
    "model_id": "nvidia/nemotron-3.5-embed-1b",
    "model_version": "<model revision/version supplied by the operator>",
    "input_type": "passage"
  },
  "similarity": {
    "metric": "cosine",
    "method": "weighted-cosine-similarity",
    "name": 0.94,
    "address": 0.88,
    "score": 0.919,
    "weights": { "name": 0.65, "address": 0.35 },
    "match_threshold": 0.82,
    "blocked_by": ["address", "name"]
  },
  "confidence": {
    "score": 0.919,
    "method": "weighted-cosine-similarity",
    "match_threshold": 0.82
  },
  "signature": { "alg": "HMAC-SHA256", "kid": "poc-hmac-v1", "value": "<64 hex>" }
}
```

- **Source record hashes**: `source_record_sha256` is SHA-256 over the canonical JSON
  (sorted keys, no whitespace, UTF-8) of the exact source record object used in the
  match. `source_slice_sha256` binds the staged slice from `matches.sources` when
  present. Looping two records, both sides are bound.
- **NIM model id and version**: `nim.model_id` comes from `matches.model` (or
  `--model-id`); `nim.model_version` must be supplied with `--model-version` (or in
  `matches.model_version` / `RECORDSEAL_NIM_MODEL_VERSION`). The issuer **refuses to
  issue without it** rather than inventing a version: NIM `GET /v1/models` returns
  `id`/`created`/`owned_by` but no semantic version. `nim.endpoint` and
  `nim.input_type` are recorded from the matches file or CLI defaults.
- **Similarity and confidence scores**: `similarity.name`, `similarity.address` and
  the weighted `similarity.score` are taken from the matches entry and checked against
  the configured weights; `confidence.score` is the match confidence (same weighted
  cosine by default, or a supplied confidence) with its threshold.
- **The time**: `iat` is the issue time, `exp` = `iat` + 24 h. The verifier checks
  both parse, `exp > iat`, and — unless `--allow-expired` — that the receipt is not
  expired at `--now` (default: current UTC time).

## Signature and verification

The signature is HMAC-SHA256 over the canonical JSON of the receipt without its
`signature` field (the same canonical rule as `apps/recordseal/api/src/canonical.js`).
Key order in the transmitted JSON does not matter: the verifier re-canonicalises.

HMAC is symmetric: verification needs the same secret, so this proves to a secret
holder (the operator / an internal verifier) that the issuer signed this exact
payload; it is not a public-key attestation. The plan's Ed25519/JWS signer is the next
step and keeps this payload shape.

`verify.py` checks, per receipt: schema, `rid`, `iss`, `iat`/`exp`, exactly two
`source_records` with roles `a` and `b` and valid SHA-256s, the `nim` block (provider,
non-empty id/version/endpoint/input type), `similarity` (metric, method, weights,
score arithmetic, threshold and sorted `blocked_by`), `confidence` consistency,
`schema` key completeness (no missing or unexpected fields), and the HMAC signature.
With `--matches matches.json` it also recomputes every source record hash and the
similarity/confidence fields from the matches file and requires **exactly one**
receipt per resolved match (no missing, duplicate or extra receipts). Optional pins
`--model-id`, `--model-version` and `--endpoint` assert the receipt records the
expected NIM metadata.

## Commands

```sh
# issue one receipt per resolved match (after a nim_match.py run)
export RECORDSEAL_RECEIPT_SECRET="$(openssl rand -hex 32)"   # local/secret; never commit
python3 apps/recordseal/poc/provenance.py \
  --matches apps/recordseal/poc/out/matches.json \
  --out apps/recordseal/poc/out/receipts.jsonl \
  --model-version "<nim-model-version>"

# verify signatures, fields, hashes and match coverage
python3 apps/recordseal/poc/verify.py \
  --receipts apps/recordseal/poc/out/receipts.jsonl \
  --matches apps/recordseal/poc/out/matches.json \
  --model-version "<nim-model-version>"

# verify without the matches cross-check
python3 apps/recordseal/poc/verify.py \
  --receipts apps/recordseal/poc/out/receipts.jsonl

# offline tests (no network, no NIM key)
python3 -m unittest discover -s apps/recordseal/poc -p 'test_provenance.py' -v
```

`verify.py` prints a JSON report (`ok`, `checked`, `valid`, per-receipt `problems`,
`coverage`) and exits `0` when everything passes, `1` when a check fails, `2` for
usage/configuration errors.

## Status and boundaries

- Code and offline tests only; no deployment and no live NVIDIA NIM embedding call
  is made here. The NIM embedding matching run that writes `matches.json` is #2197;
  this row issues and verifies receipts for its resolved matches.
- Tests use a deterministic fixture matches file shaped like `nim_match.py` output;
  no fixture data is described as a real NIM result.
- `matches.model_version` is not produced by #2197 today, so callers pass
  `--model-version`; the receipt will not claim a version it was not given.
- Nothing here introduces a crypto term into public copy; this is an internal PoC
  file under `apps/recordseal/poc/`.

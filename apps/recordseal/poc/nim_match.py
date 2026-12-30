#!/usr/bin/env python3
"""RecordSeal NVIDIA PoC: NIM embedding matching for entity resolution.

Embeds company/owner names and addresses from the staged US source slices with a
hosted NVIDIA NIM embedding model (integrate.api.nvidia.com), uses the embeddings
for candidate blocking (sign-bit LSH) and scores candidate pairs by cosine
similarity.

Properties required by row #2197:
  * the key comes only from the environment (NVIDIA_API_KEY) and is never printed,
    logged, cached or written to a result file;
  * every embedding is cached in SQLite keyed by (model, input_type, text hash);
  * HTTP 429 / 5xx / network failures are retried with exponential backoff,
    honouring Retry-After; 4xx (other than 429) fail fast;
  * result files contain no timestamps and are sorted deterministically, so the
    same inputs + model + cache produce byte-identical output.

The staged sources live under /srv/warehouse/datasets/recordseal (see
data/recordseal/us-staging-2026-12-30/README.md). No "state entity" business
registry slice is staged; an optional extra state-entity CSV/JSONL can be supplied
with --state-entity-file. The NY assessment roll itself is the NY State owner and
address file.

Usage (export NVIDIA_API_KEY in the environment, or have a vault wrapper
inject it; the key is never passed on the command line):

    python3 apps/recordseal/poc/nim_match.py \\
      --out apps/recordseal/poc/out

Tests (offline, local mock NIM server):

    python3 -m unittest discover -s apps/recordseal/poc -p 'test_*.py' -v
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import random
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_ENDPOINT = "https://integrate.api.nvidia.com/v1/embeddings"
DEFAULT_MODEL = "nvidia/nemotron-3.5-embed-1b"
DEFAULT_STAGING = Path("/srv/warehouse/datasets/recordseal")
SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_CACHE = SCRIPT_DIR / ".cache" / "embeddings.sqlite3"
DEFAULT_OUT = SCRIPT_DIR / "out"

SCHEMA = "recordseal.nim-match.v1"

# Staged slice paths relative to the staging root, from manifest.jsonl.
NY_SLICE = "raw/ny-property-assessment-slice-1000.csv"
COURT_SLICE = "raw/courtlistener-dockets-slice-500.csv"
CHICAGO_SLICE = "raw/chicago-traffic-crashes-slice-500.csv"


class NimEmbeddingError(RuntimeError):
    """A hosted NIM embedding call failed (message is always redacted)."""


def clean_text(value: object) -> str:
    """Collapse whitespace and strip; empty/None becomes an empty string."""
    return re.sub(r"\s+", " ", str(value if value is not None else "")).strip()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def redact(text: object, secret: str | None = None) -> str:
    """Never let a credential reach a log line or an error message."""
    value = str(text if text is not None else "")
    if secret:
        value = value.replace(secret, "[REDACTED]")
    value = re.sub(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]+", "Bearer [REDACTED]", value)
    value = re.sub(r"\bnvapi-[A-Za-z0-9._~+/=-]+", "[REDACTED]", value)
    value = re.sub(r"\bsk-[A-Za-z0-9._~+/=-]{12,}", "[REDACTED]", value)
    value = re.sub(r"(?i)account\s+'[^']+'", "account '[REDACTED]'", value)
    return value[:500]


# ---------------------------------------------------------------------------
# Source loaders
# ---------------------------------------------------------------------------


def _ny_owner_name(row: dict[str, str]) -> str:
    names: list[str] = []
    primary = " ".join(
        part
        for part in (
            clean_text(row.get("primary_owner_first_name")),
            clean_text(row.get("primary_owner_mi")),
            clean_text(row.get("primary_owner_last_name")),
            clean_text(row.get("primary_owner_suffix")),
        )
        if part
    )
    if primary:
        names.append(primary)
    for index in (1, 2, 3):
        first = clean_text(row.get(f"additional_owner_{index}_first"))
        mi = clean_text(row.get(f"additional_owner_{index}_mi"))
        last = clean_text(row.get(f"additional_owner_{index}_last_name"))
        suffix = clean_text(row.get(f"additional_owner_{index}_suffix"))
        extra = " ".join(part for part in (first, mi, last, suffix) if part)
        if extra:
            names.append(extra)
    return " ; ".join(names)


def _ny_address(row: dict[str, str]) -> str:
    parcel = " ".join(
        part
        for part in (
            clean_text(row.get("parcel_address_number")),
            clean_text(row.get("parcel_address_street")),
            clean_text(row.get("parcel_address_suff")),
        )
        if part
    )
    if parcel:
        parts = [
            parcel,
            clean_text(row.get("municipality_name")),
            clean_text(row.get("county_name")),
            "NY",
        ]
        zip_code = clean_text(row.get("mailing_address_zip"))
        if zip_code:
            parts.append(zip_code)
        return clean_text(", ".join(part for part in parts if part))
    mailing = " ".join(
        part
        for part in (
            clean_text(row.get("mailing_address_number")),
            clean_text(row.get("mailing_address_street")),
            clean_text(row.get("mailing_address_suff")),
        )
        if part
    )
    parts = [
        mailing,
        clean_text(row.get("mailing_address_city")),
        clean_text(row.get("mailing_address_state")),
        clean_text(row.get("mailing_address_zip")),
    ]
    return clean_text(", ".join(part for part in parts if part))


def load_ny_assessment(path: Path, limit: int = 0) -> tuple[list[dict], int]:
    """Load owner names + parcel/mailing addresses from the NY assessment slice."""
    records: list[dict] = []
    with path.open("r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        for index, row in enumerate(reader):
            if limit and index >= limit:
                break
            name = _ny_owner_name(row)
            address = _ny_address(row)
            if not name and not address:
                continue
            swis = clean_text(row.get("swis_code"))
            print_key = clean_text(row.get("print_key_code"))
            roll_year = clean_text(row.get("roll_year"))
            record_id = f"ny:{swis}:{print_key}:{roll_year}:{index}"
            records.append(
                {
                    "record_id": record_id,
                    "source": "ny-assessment",
                    "name": name,
                    "address": address,
                    "detail": {
                        "roll_year": roll_year,
                        "county_name": clean_text(row.get("county_name")),
                        "municipality_name": clean_text(row.get("municipality_name")),
                        "swis_code": swis,
                        "print_key_code": print_key,
                        "property_class_description": clean_text(
                            row.get("property_class_description")
                        ),
                    },
                }
            )
    return records, len(records)


def _split_case_parties(case_name: str) -> list[str]:
    text = clean_text(case_name)
    if not text:
        return []
    parts = re.split(r"\s+(?:v\.?|vs\.?)\s+", text, maxsplit=1, flags=re.IGNORECASE)
    return [clean_text(part) for part in parts if clean_text(part)]


def load_courtlistener(path: Path, limit: int = 0) -> tuple[list[dict], int]:
    """Load party names from CourtListener dockets (one record per party mention)."""
    records: list[dict] = []
    with path.open("r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        for index, row in enumerate(reader):
            if limit and index >= limit:
                break
            case_name = (
                clean_text(row.get("case_name_full"))
                or clean_text(row.get("case_name"))
                or clean_text(row.get("case_name_short"))
            )
            parties = _split_case_parties(case_name)
            if not parties and case_name:
                parties = [case_name]
            docket_id = clean_text(row.get("id")) or str(index)
            for party_index, party in enumerate(parties):
                suffix = "" if len(parties) == 1 else f":p{party_index + 1}"
                records.append(
                    {
                        "record_id": f"court:{docket_id}{suffix}",
                        "source": "courtlistener-dockets",
                        "name": party,
                        # CourtListener dockets carry no street address.
                        "address": "",
                        "detail": {
                            "case_name": case_name,
                            "court_id": clean_text(row.get("court_id")),
                            "docket_number": clean_text(row.get("docket_number")),
                            "date_filed": clean_text(row.get("date_filed")),
                        },
                    }
                )
    return records, len(records)


def load_chicago(path: Path, limit: int = 0) -> tuple[list[dict], int]:
    """Load street addresses from the Chicago traffic crash slice (no names)."""
    records: list[dict] = []
    with path.open("r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        for index, row in enumerate(reader):
            if limit and index >= limit:
                break
            street = " ".join(
                part
                for part in (
                    clean_text(row.get("street_no")),
                    clean_text(row.get("street_direction")),
                    clean_text(row.get("street_name")),
                )
                if part
            )
            address = clean_text(", ".join(part for part in (street, "Chicago", "IL") if part))
            if not address or address == "Chicago, IL":
                continue
            crash_id = clean_text(row.get("crash_record_id")) or str(index)
            records.append(
                {
                    "record_id": f"chi:{crash_id}",
                    "source": "chicago-traffic-crashes",
                    "name": "",
                    "address": address,
                    "detail": {
                        "crash_date": clean_text(row.get("crash_date")),
                        "street_name": clean_text(row.get("street_name")),
                    },
                }
            )
    return records, len(records)


_STATE_NAME_FIELDS = (
    "name",
    "entity_name",
    "company_name",
    "business_name",
    "owner_name",
    "legal_name",
    "entity",
    "title",
)
_STATE_ADDRESS_FIELDS = (
    "address",
    "street_address",
    "address1",
    "mailing_address",
    "full_address",
    "principal_address",
)
_STATE_ID_FIELDS = ("id", "entity_id", "filing_id", "registration_id", "number")


def load_state_entities(path: Path, limit: int = 0) -> tuple[list[dict], int]:
    """Load an optional state business-entity CSV/JSONL with name/address fields."""
    source = f"state-entity:{path.stem}"
    rows: list[dict] = []
    if path.suffix.lower() == ".jsonl":
        with path.open("r", encoding="utf-8-sig") as handle:
            for line in handle:
                line = line.strip()
                if line:
                    rows.append(json.loads(line))
    else:
        with path.open("r", newline="", encoding="utf-8-sig") as handle:
            rows = list(csv.DictReader(handle))
    records: list[dict] = []
    for index, row in enumerate(rows):
        if limit and index >= limit:
            break
        name_key = next(
            (key for key in _STATE_NAME_FIELDS if clean_text(row.get(key))), None
        )
        address_key = next(
            (key for key in _STATE_ADDRESS_FIELDS if clean_text(row.get(key))), None
        )
        if not name_key and not address_key:
            continue
        external_id = ""
        for key in _STATE_ID_FIELDS:
            if clean_text(row.get(key)):
                external_id = clean_text(row.get(key))
                break
        records.append(
            {
                "record_id": f"{source}:{external_id or index}",
                "source": source,
                "name": clean_text(row.get(name_key)) if name_key else "",
                "address": clean_text(row.get(address_key)) if address_key else "",
                "detail": {"external_id": external_id},
            }
        )
    return records, len(records)


def verify_staged_hashes(staging: Path, paths: dict[str, Path]) -> dict[str, str]:
    """Verify the default staged slices against manifest.jsonl when it exists."""
    manifest_path = staging / "manifest.jsonl"
    expected: dict[str, str] = {}
    if manifest_path.is_file():
        with manifest_path.open("r", encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError:
                    continue
                slice_info = entry.get("slice") or {}
                rel = slice_info.get("path")
                digest = slice_info.get("sha256")
                if entry.get("id") and rel and digest:
                    expected[rel] = digest
    verified: dict[str, str] = {}
    for source_id, path in paths.items():
        try:
            rel = path.resolve().relative_to(staging.resolve()).as_posix()
        except ValueError:
            continue
        actual = sha256_file(path)
        want = expected.get(rel)
        if want and actual != want:
            raise SystemExit(
                f"nim_match: staged source {source_id} hash mismatch: "
                f"expected {want}, got {actual}"
            )
        verified[source_id] = actual
    return verified


# ---------------------------------------------------------------------------
# Embedding cache
# ---------------------------------------------------------------------------


def embedding_cache_key(model: str, input_type: str, text: str) -> str:
    payload = json.dumps(
        {
            "model": model,
            "input_type": input_type,
            "text": text,
            "encoding_format": "float",
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class EmbeddingCache:
    """SQLite embedding cache. Stores no raw text and no credentials."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(self.path))
        self.conn.execute(
            """
            CREATE TABLE IF NOT EXISTS embeddings (
                cache_key TEXT PRIMARY KEY,
                model TEXT NOT NULL,
                input_type TEXT NOT NULL,
                text_sha256 TEXT NOT NULL,
                dim INTEGER NOT NULL,
                vector TEXT NOT NULL
            )
            """
        )
        self.conn.commit()

    def get_many(self, keys: list[str]) -> dict[str, list[float]]:
        found: dict[str, list[float]] = {}
        for start in range(0, len(keys), 900):
            chunk = keys[start : start + 900]
            placeholders = ",".join("?" for _ in chunk)
            rows = self.conn.execute(
                f"SELECT cache_key, dim, vector FROM embeddings WHERE cache_key IN ({placeholders})",
                chunk,
            ).fetchall()
            for key, dim, vector_text in rows:
                try:
                    vector = json.loads(vector_text)
                except (TypeError, json.JSONDecodeError):
                    continue
                if (
                    isinstance(vector, list)
                    and len(vector) == dim
                    and all(isinstance(value, (int, float)) and math.isfinite(value) for value in vector)
                ):
                    found[key] = [float(value) for value in vector]
        return found

    def put_many(
        self,
        entries: list[tuple[str, str, str, str, list[float]]],
    ) -> None:
        """entries: (cache_key, model, input_type, text_sha256, vector)."""
        self.conn.executemany(
            """
            INSERT OR REPLACE INTO embeddings
              (cache_key, model, input_type, text_sha256, dim, vector)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            [
                (key, model, input_type, text_sha, len(vector), json.dumps(vector))
                for key, model, input_type, text_sha, vector in entries
            ],
        )
        self.conn.commit()

    def count(self) -> int:
        return int(self.conn.execute("SELECT count(*) FROM embeddings").fetchone()[0])

    def close(self) -> None:
        self.conn.close()


# ---------------------------------------------------------------------------
# NIM client
# ---------------------------------------------------------------------------


def _parse_retry_after(value: str | None) -> float | None:
    if not value:
        return None
    value = value.strip()
    try:
        seconds = float(value)
    except ValueError:
        return None
    if not math.isfinite(seconds) or seconds < 0:
        return None
    return seconds


class NimEmbedder:
    """Hosted NIM embeddings client with cache + backoff. Never logs the key."""

    def __init__(
        self,
        *,
        endpoint: str,
        model: str,
        api_key: str,
        cache: EmbeddingCache,
        input_type: str = "passage",
        batch_size: int = 32,
        max_retries: int = 6,
        retry_base_delay: float = 1.0,
        max_delay: float = 60.0,
        timeout: float = 120.0,
        sleep=time.sleep,
        log=None,
    ):
        if not api_key:
            raise NimEmbeddingError(
                "NVIDIA_API_KEY is not set (export it, or inject it with a vault wrapper)"
            )
        self.endpoint = endpoint
        self.model = model
        self._api_key = api_key
        self.cache = cache
        self.input_type = input_type
        self.batch_size = max(1, batch_size)
        self.max_retries = max(0, max_retries)
        self.retry_base_delay = max(0.0, retry_base_delay)
        self.max_delay = max(0.0, max_delay)
        self.timeout = timeout
        self.sleep = sleep
        self.log = log or (lambda message: print(message, file=sys.stderr))
        self.cache_hits = 0
        self.embedded = 0
        self.http_batches = 0
        self.retries_total = 0
        self.retries_429 = 0

    def _post_raw(
        self, batch: list[str]
    ) -> tuple[int | None, dict[str, str], bytes]:
        body = json.dumps(
            {
                "model": self.model,
                "input": batch,
                "input_type": self.input_type,
                "encoding_format": "float",
            }
        ).encode("utf-8")
        request = urllib.request.Request(
            self.endpoint,
            data=body,
            method="POST",
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                headers = {
                    str(key).lower(): str(value)
                    for key, value in response.headers.items()
                }
                return int(response.status), headers, response.read()
        except urllib.error.HTTPError as exc:
            headers = {
                str(key).lower(): str(value)
                for key, value in (exc.headers.items() if exc.headers else [])
            }
            return int(exc.code), headers, exc.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            return None, {}, str(exc).encode("utf-8", "replace")

    def _retry_delay(self, attempt: int, headers: dict[str, str]) -> float:
        retry_after = _parse_retry_after(headers.get("retry-after"))
        if retry_after is not None:
            return min(retry_after, self.max_delay)
        base = self.retry_base_delay * (2 ** attempt)
        jitter = random.Random(attempt).uniform(0.0, self.retry_base_delay * 0.1)
        return min(base + jitter, self.max_delay)

    def _request_batch(self, batch: list[str]) -> list[list[float]]:
        attempt = 0
        while True:
            status, headers, raw = self._post_raw(batch)
            if status == 200:
                return self._parse_response(raw, len(batch))
            retryable = status is None or status in (429, 500, 502, 503, 504)
            detail = redact(raw.decode("utf-8", "replace"), self._api_key)
            if not retryable or attempt >= self.max_retries:
                raise NimEmbeddingError(
                    f"NIM embeddings request failed "
                    f"(HTTP {status if status is not None else 'network'}): {detail}"
                )
            delay = self._retry_delay(attempt, headers)
            if status == 429:
                self.retries_429 += 1
            self.retries_total += 1
            self.log(
                f"nim_match: retrying embedding batch "
                f"({attempt + 1}/{self.max_retries}) after HTTP "
                f"{status if status is not None else 'network'} in {delay:.2f}s"
            )
            self.sleep(delay)
            attempt += 1

    def _parse_response(self, raw: bytes, expected: int) -> list[list[float]]:
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise NimEmbeddingError(
                f"NIM embeddings response was not JSON: {redact(exc, self._api_key)}"
            ) from None
        data = parsed.get("data") if isinstance(parsed, dict) else None
        if not isinstance(data, list) or len(data) != expected:
            raise NimEmbeddingError(
                "NIM embeddings response has an unexpected data count "
                f"(expected {expected})"
            )
        ordered: list[list[float] | None] = [None] * expected
        dimension: int | None = None
        for fallback_index, entry in enumerate(data):
            if not isinstance(entry, dict):
                raise NimEmbeddingError("NIM embeddings response entry is not an object")
            index = entry.get("index", fallback_index)
            if not isinstance(index, int) or index < 0 or index >= expected:
                raise NimEmbeddingError("NIM embeddings response has an invalid index")
            vector = entry.get("embedding")
            if not isinstance(vector, list) or not vector:
                raise NimEmbeddingError("NIM embeddings response entry has no vector")
            if not all(
                isinstance(value, (int, float)) and math.isfinite(value)
                for value in vector
            ):
                raise NimEmbeddingError("NIM embeddings response has a non-numeric value")
            if dimension is None:
                dimension = len(vector)
            elif len(vector) != dimension:
                raise NimEmbeddingError(
                    "NIM embeddings response has inconsistent dimensions"
                )
            ordered[index] = [float(value) for value in vector]
        if any(vector is None for vector in ordered):
            raise NimEmbeddingError("NIM embeddings response is missing an index")
        return [vector for vector in ordered if vector is not None]

    def embed_texts(self, texts: list[str]) -> dict[str, list[float]]:
        unique = sorted({clean_text(text) for text in texts if clean_text(text)})
        if not unique:
            return {}
        keys = {
            text: embedding_cache_key(self.model, self.input_type, text)
            for text in unique
        }
        cached = self.cache.get_many([keys[text] for text in unique])
        result: dict[str, list[float]] = {}
        missing: list[str] = []
        for text in unique:
            vector = cached.get(keys[text])
            if vector is not None:
                result[text] = vector
                self.cache_hits += 1
            else:
                missing.append(text)
        if missing:
            self.log(
                f"nim_match: embedding {len(missing)} text(s) with {self.model} "
                f"({self.cache_hits} cache hit(s))"
            )
        for start in range(0, len(missing), self.batch_size):
            batch = missing[start : start + self.batch_size]
            vectors = self._request_batch(batch)
            self.http_batches += 1
            entries = []
            for text, vector in zip(batch, vectors):
                result[text] = vector
                entries.append(
                    (
                        keys[text],
                        self.model,
                        self.input_type,
                        hashlib.sha256(text.encode("utf-8")).hexdigest(),
                        vector,
                    )
                )
            # Persist after every successful batch so a later failure keeps progress.
            self.cache.put_many(entries)
            self.embedded += len(batch)
        return result


# ---------------------------------------------------------------------------
# Candidate blocking and scoring
# ---------------------------------------------------------------------------


def _cosine(left: list[float], right: list[float], norm_left: float, norm_right: float) -> float:
    if len(left) != len(right):
        raise ValueError("embedding dimensions differ")
    if norm_left == 0.0 or norm_right == 0.0:
        return 0.0
    dot = 0.0
    for a, b in zip(left, right):
        dot += a * b
    return dot / (norm_left * norm_right)


def _vector_norm(vector: list[float]) -> float:
    return math.sqrt(sum(value * value for value in vector))


def _sign_bit_buckets(
    texts: list[str],
    vectors: list[list[float]],
    num_bands: int,
    band_width: int,
) -> dict[tuple, list[int]]:
    """Deterministic sign-bit LSH over mean-centred embedding coordinates."""
    if not vectors:
        return {}
    dimension = len(vectors[0])
    width = max(1, min(band_width, dimension // max(1, num_bands) or 1))
    if dimension // width < num_bands:
        width = max(1, dimension)
    bands = max(1, dimension // width)
    bands = min(num_bands, bands)
    total_dims = bands * width
    selected = [(i * dimension) // total_dims for i in range(total_dims)]
    mean = [
        sum(vector[dim] for vector in vectors) / len(vectors)
        for dim in range(dimension)
    ]
    buckets: dict[tuple, list[int]] = {}
    for item_index, vector in enumerate(vectors):
        bits = [
            1 if (vector[dim] - mean[dim]) >= 0.0 else 0
            for dim in selected
        ]
        for band in range(bands):
            key = (band, tuple(bits[band * width : (band + 1) * width]))
            buckets.setdefault(key, []).append(item_index)
    return buckets


def block_field(
    texts: list[str],
    embeddings: dict[str, list[float]],
    *,
    top_k: int,
    block_threshold: float,
    num_bands: int,
    band_width: int,
) -> dict[tuple[str, str], float]:
    """Return embedding-blocked neighbour text pairs with their cosine similarity."""
    ordered = sorted({clean_text(text) for text in texts if clean_text(text)})
    if len(ordered) < 2:
        return {}
    vectors = [embeddings[text] for text in ordered]
    norms = [_vector_norm(vector) for vector in vectors]
    buckets = _sign_bit_buckets(ordered, vectors, num_bands, band_width)

    candidate_indices: dict[int, set[int]] = {}
    for members in buckets.values():
        if len(members) < 2:
            continue
        for position, left in enumerate(members):
            bucket = candidate_indices.setdefault(left, set())
            for right in members[position + 1 :]:
                bucket.add(right)
                candidate_indices.setdefault(right, set()).add(left)

    neighbours: dict[tuple[str, str], float] = {}
    for left_index, right_indices in candidate_indices.items():
        scored: list[tuple[float, int]] = []
        for right_index in right_indices:
            similarity = _cosine(
                vectors[left_index],
                vectors[right_index],
                norms[left_index],
                norms[right_index],
            )
            if similarity >= block_threshold:
                scored.append((similarity, right_index))
        scored.sort(key=lambda item: (-item[0], item[1]))
        for similarity, right_index in scored[: max(1, top_k)]:
            left_text = ordered[left_index]
            right_text = ordered[right_index]
            pair = (
                (left_text, right_text)
                if left_text <= right_text
                else (right_text, left_text)
            )
            neighbours[pair] = max(similarity, neighbours.get(pair, -1.0))
    return neighbours


def score_pairs(
    records: list[dict],
    name_embeddings: dict[str, list[float]],
    address_embeddings: dict[str, list[float]],
    *,
    top_k: int,
    block_threshold: float,
    match_threshold: float,
    name_weight: float,
    address_weight: float,
    num_bands: int,
    band_width: int,
) -> dict:
    """Block candidate pairs from embeddings and score them."""
    name_texts = [record.get("name", "") for record in records]
    address_texts = [record.get("address", "") for record in records]

    name_neighbours = block_field(
        name_texts,
        name_embeddings,
        top_k=top_k,
        block_threshold=block_threshold,
        num_bands=num_bands,
        band_width=band_width,
    )
    address_neighbours = block_field(
        address_texts,
        address_embeddings,
        top_k=top_k,
        block_threshold=block_threshold,
        num_bands=num_bands,
        band_width=band_width,
    )

    text_to_records: dict[str, dict[str, list[int]]] = {"name": {}, "address": {}}
    for index, record in enumerate(records):
        name = clean_text(record.get("name", ""))
        if name:
            text_to_records["name"].setdefault(name, []).append(index)
        address = clean_text(record.get("address", ""))
        if address:
            text_to_records["address"].setdefault(address, []).append(index)

    candidates: dict[tuple[int, int], set[str]] = {}

    def add_pair(left: int, right: int, field: str) -> None:
        if left == right:
            return
        pair = (left, right) if left <= right else (right, left)
        candidates.setdefault(pair, set()).add(field)

    for field, neighbours in (("name", name_neighbours), ("address", address_neighbours)):
        same_text = text_to_records[field]
        for indices in same_text.values():
            for position, left in enumerate(indices):
                for right in indices[position + 1 :]:
                    add_pair(left, right, field)
        for (left_text, right_text) in neighbours:
            for left in same_text[left_text]:
                for right in same_text[right_text]:
                    add_pair(left, right, field)

    name_norms = {text: _vector_norm(vector) for text, vector in name_embeddings.items()}
    address_norms = {
        text: _vector_norm(vector) for text, vector in address_embeddings.items()
    }

    scored: list[dict] = []
    for left_index, right_index in candidates:
        left = records[left_index]
        right = records[right_index]
        similarities: dict[str, float] = {}
        left_name = clean_text(left.get("name", ""))
        right_name = clean_text(right.get("name", ""))
        if left_name and right_name:
            similarities["name"] = _cosine(
                name_embeddings[left_name],
                name_embeddings[right_name],
                name_norms[left_name],
                name_norms[right_name],
            )
        left_address = clean_text(left.get("address", ""))
        right_address = clean_text(right.get("address", ""))
        if left_address and right_address:
            similarities["address"] = _cosine(
                address_embeddings[left_address],
                address_embeddings[right_address],
                address_norms[left_address],
                address_norms[right_address],
            )
        if not similarities:
            continue
        numerator = 0.0
        denominator = 0.0
        if "name" in similarities:
            numerator += name_weight * similarities["name"]
            denominator += name_weight
        if "address" in similarities:
            numerator += address_weight * similarities["address"]
            denominator += address_weight
        score = numerator / denominator if denominator else 0.0
        blocked_by = sorted(candidates[(left_index, right_index)])
        scored.append(
            {
                "a": left,
                "b": right,
                "blocked_by": blocked_by,
                "similarity": {
                    "name": round(similarities.get("name"), 6)
                    if "name" in similarities
                    else None,
                    "address": round(similarities.get("address"), 6)
                    if "address" in similarities
                    else None,
                    "score": round(score, 6),
                },
                "match": bool(score >= match_threshold),
            }
        )
    scored.sort(
        key=lambda item: (
            -item["similarity"]["score"],
            item["a"]["record_id"],
            item["b"]["record_id"],
        )
    )
    matches = [item for item in scored if item["match"]]
    return {"candidates": scored, "matches": matches}


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Embed staged RecordSeal names/addresses with NVIDIA NIM and score matches."
    )
    parser.add_argument("--endpoint", default=DEFAULT_ENDPOINT)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument(
        "--input-type",
        default="passage",
        choices=["passage", "query"],
        help="NIM input_type for the embedded records",
    )
    parser.add_argument("--staging", type=Path, default=DEFAULT_STAGING)
    parser.add_argument("--ny-csv", type=Path, default=None)
    parser.add_argument("--court-csv", type=Path, default=None)
    parser.add_argument("--chicago-csv", type=Path, default=None)
    parser.add_argument(
        "--state-entity-file",
        type=Path,
        action="append",
        default=[],
        help="Optional state business-entity CSV/JSONL with name/address columns",
    )
    parser.add_argument("--limit-per-source", type=int, default=0)
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--max-retries", type=int, default=6)
    parser.add_argument("--retry-base-delay", type=float, default=1.0)
    parser.add_argument("--max-delay", type=float, default=60.0)
    parser.add_argument("--timeout", type=float, default=120.0)
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--block-threshold", type=float, default=0.75)
    parser.add_argument("--match-threshold", type=float, default=0.82)
    parser.add_argument("--name-weight", type=float, default=0.65)
    parser.add_argument("--address-weight", type=float, default=0.35)
    parser.add_argument("--lsh-bands", type=int, default=16)
    parser.add_argument("--lsh-band-width", type=int, default=16)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Load the sources and print counts without calling NIM",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    staging = args.staging
    ny_path = args.ny_csv or (staging / NY_SLICE)
    court_path = args.court_csv or (staging / COURT_SLICE)
    chicago_path = args.chicago_csv or (staging / CHICAGO_SLICE)

    records: list[dict] = []
    source_summary: list[dict] = []
    source_paths: list[tuple[str, Path]] = []

    def add_source(source_id: str, loader, path: Path) -> None:
        if not path.is_file():
            raise SystemExit(f"nim_match: source file missing: {path}")
        loaded, _ = loader(path, args.limit_per_source)
        records.extend(loaded)
        source_paths.append((source_id, path))
        source_summary.append(
            {
                "id": source_id,
                "path": str(path),
                "records": len(loaded),
            }
        )

    add_source("ny-assessment", load_ny_assessment, ny_path)
    add_source("courtlistener-dockets", load_courtlistener, court_path)
    add_source("chicago-traffic-crashes", load_chicago, chicago_path)
    for state_path in args.state_entity_file:
        add_source(f"state-entity:{state_path.stem}", load_state_entities, state_path)

    default_paths = {
        "ny-assessment": ny_path,
        "courtlistener-dockets": court_path,
        "chicago-traffic-crashes": chicago_path,
    }
    verified = verify_staged_hashes(staging, default_paths)
    for entry in source_summary:
        path = dict(source_paths)[entry["id"]]
        entry["sha256"] = sha256_file(path)
        entry["staged_manifest_verified"] = entry["id"] in verified

    names = sorted(
        {clean_text(record.get("name", "")) for record in records if clean_text(record.get("name", ""))}
    )
    addresses = sorted(
        {
            clean_text(record.get("address", ""))
            for record in records
            if clean_text(record.get("address", ""))
        }
    )
    if args.dry_run:
        print(
            json.dumps(
                {
                    "sources": source_summary,
                    "records": len(records),
                    "unique_names": len(names),
                    "unique_addresses": len(addresses),
                },
                indent=2,
                sort_keys=True,
            )
        )
        return 0

    api_key = os.environ.get("NVIDIA_API_KEY", "").strip()
    if not api_key:
        raise SystemExit(
            "nim_match: NVIDIA_API_KEY is not set (export it, or inject it with a vault wrapper)"
        )

    cache = EmbeddingCache(args.cache)
    try:
        embedder = NimEmbedder(
            endpoint=args.endpoint,
            model=args.model,
            api_key=api_key,
            cache=cache,
            input_type=args.input_type,
            batch_size=args.batch_size,
            max_retries=args.max_retries,
            retry_base_delay=args.retry_base_delay,
            max_delay=args.max_delay,
            timeout=args.timeout,
        )
        name_embeddings = embedder.embed_texts(names)
        address_embeddings = embedder.embed_texts(addresses)
        result = score_pairs(
            records,
            name_embeddings,
            address_embeddings,
            top_k=args.top_k,
            block_threshold=args.block_threshold,
            match_threshold=args.match_threshold,
            name_weight=args.name_weight,
            address_weight=args.address_weight,
            num_bands=args.lsh_bands,
            band_width=args.lsh_band_width,
        )
    except NimEmbeddingError as exc:
        print(f"nim_match: error: {redact(exc, api_key)}", file=sys.stderr)
        return 1
    finally:
        cache.close()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "schema": SCHEMA,
        "model": args.model,
        "endpoint": args.endpoint,
        "input_type": args.input_type,
        "sources": source_summary,
        "counts": {
            "records": len(records),
            "unique_names": len(names),
            "unique_addresses": len(addresses),
            "candidate_pairs": len(result["candidates"]),
            "matches": len(result["matches"]),
        },
        "blocking": {
            "method": "sign-bit-lsh",
            "bands": args.lsh_bands,
            "band_width": args.lsh_band_width,
            "top_k": args.top_k,
            "block_threshold": args.block_threshold,
        },
        "scoring": {
            "name_weight": args.name_weight,
            "address_weight": args.address_weight,
            "match_threshold": args.match_threshold,
        },
    }
    manifest_text = json.dumps(manifest, indent=2, sort_keys=True) + "\n"
    (out_dir / "manifest.json").write_text(manifest_text, encoding="utf-8")

    matches_text = (
        json.dumps(
            {
                "schema": SCHEMA,
                "model": args.model,
                "input_type": args.input_type,
                "counts": manifest["counts"],
                "blocking": manifest["blocking"],
                "scoring": manifest["scoring"],
                "sources": source_summary,
                "matches": result["matches"],
            },
            indent=2,
            sort_keys=True,
        )
        + "\n"
    )
    (out_dir / "matches.json").write_text(matches_text, encoding="utf-8")
    with (out_dir / "candidates.jsonl").open("w", encoding="utf-8") as handle:
        for item in result["candidates"]:
            handle.write(json.dumps(item, sort_keys=True) + "\n")

    stats = {
        "cache_path": str(args.cache),
        "cache_hits": embedder.cache_hits,
        "embedded": embedder.embedded,
        "http_batches": embedder.http_batches,
        "retries_total": embedder.retries_total,
        "retries_429": embedder.retries_429,
        "manifest_sha256": hashlib.sha256(manifest_text.encode("utf-8")).hexdigest(),
        "matches_sha256": hashlib.sha256(matches_text.encode("utf-8")).hexdigest(),
    }
    (out_dir / "run_stats.json").write_text(
        json.dumps(stats, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    print(
        f"nim_match: {len(records)} records, {len(names)} unique names, "
        f"{len(addresses)} unique addresses, {len(result['candidates'])} candidate "
        f"pairs, {len(result['matches'])} matches -> {out_dir}",
        file=sys.stderr,
    )
    print(
        f"nim_match: cache_hits={stats['cache_hits']} embedded={stats['embedded']} "
        f"http_batches={stats['http_batches']} retries={stats['retries_total']} "
        f"(429={stats['retries_429']})",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

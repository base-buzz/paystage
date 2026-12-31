#!/usr/bin/env python3
"""Issue signed RecordSeal provenance receipts for resolved NIM matches.

Row #2199. `nim_match.py` (#2197) writes `out/matches.json` with the resolved
matches from a hosted NVIDIA NIM embedding run. This module issues one
RecordSeal match receipt per resolved match and signs it, binding:

  * the two source records (source id, record id, canonical record SHA-256 and
    the staged source slice SHA-256 when the matches file names it);
  * the NIM model id and model version, endpoint and input type;
  * the similarity scores (name, address, weighted score) and the confidence
    score with its threshold;
  * the signing time (`iat`) and expiry (`exp`).

The receipt schema is `recordseal.match-receipt.v1`; the signature is
HMAC-SHA256 over the canonical JSON of the receipt without its `signature`
field, matching RecordSeal's existing receipt rule (`api/src/canonical.js`).
HMAC is symmetric: the verifier needs the same secret, so this is an integrity
and provenance receipt for a secret holder, not a public-key attestation. The
Ed25519/JWS signer remains the next step and keeps the payload shape.

The secret is read only from `RECORDSEAL_RECEIPT_SECRET` or a file named with
`--secret-file`, never from the command line, and is never printed or written
to the receipts.

Usage (model version is required: NIM `/v1/models` returns id/created/owned_by
but no semantic version, so the issuer refuses to invent one):

    export RECORDSEAL_RECEIPT_SECRET=...        # 16+ chars, never committed
    python3 apps/recordseal/poc/provenance.py \
      --matches apps/recordseal/poc/out/matches.json \
      --out apps/recordseal/poc/out/receipts.jsonl \
      --model-version <nim-model-version>

Offline tests:

    python3 -m unittest discover -s apps/recordseal/poc -p 'test_provenance.py' -v
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import math
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

MATCH_RECEIPT_SCHEMA = "recordseal.match-receipt.v1"
RECEIPT_ISSUER = "recordseal.app"
RECEIPT_ALG = "HMAC-SHA256"
RECEIPT_TTL_SECONDS = 24 * 60 * 60
DEFAULT_KID = "poc-hmac-v1"
DEFAULT_ENDPOINT = "https://integrate.api.nvidia.com/v1/embeddings"
DEFAULT_MODEL = "nvidia/nemotron-3.5-embed-1b"
DEFAULT_INPUT_TYPE = "passage"
DEFAULT_NAME_WEIGHT = 0.65
DEFAULT_ADDRESS_WEIGHT = 0.35
DEFAULT_MATCH_THRESHOLD = 0.82
MIN_SECRET_LENGTH = 16

HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
RID_RE = re.compile(r"^rsm_[0-9a-f]{24}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$")

TOP_FIELDS = [
    "schema",
    "rid",
    "iss",
    "iat",
    "exp",
    "source_records",
    "nim",
    "similarity",
    "confidence",
    "signature",
]
SOURCE_RECORD_FIELDS = [
    "role",
    "source",
    "record_id",
    "source_record_sha256",
    "source_slice_sha256",
]
NIM_FIELDS = ["provider", "endpoint", "model_id", "model_version", "input_type"]
SIMILARITY_FIELDS = [
    "metric",
    "method",
    "name",
    "address",
    "score",
    "weights",
    "match_threshold",
    "blocked_by",
]
CONFIDENCE_FIELDS = ["score", "method", "match_threshold"]
SIGNATURE_FIELDS = ["alg", "kid", "value"]


class ReceiptError(RuntimeError):
    """A receipt could not be issued or parsed (messages never carry a secret)."""


def redact(text: object, secret: str | None = None) -> str:
    """Never let a credential reach a log line or an error message."""
    value = str(text if text is not None else "")
    if secret:
        value = value.replace(secret, "[REDACTED]")
    value = re.sub(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]+", "Bearer [REDACTED]", value)
    value = re.sub(r"\bnvapi-[A-Za-z0-9._~+/=-]+", "[REDACTED]", value)
    value = re.sub(r"\bsk-[A-Za-z0-9._~+/=-]{12,}", "[REDACTED]", value)
    return value[:500]


# ---------------------------------------------------------------------------
# Canonical JSON and hashing
# ---------------------------------------------------------------------------


def canonicalize(value: object) -> str:
    """Canonical JSON: sorted keys, no whitespace, UTF-8, finite numbers only.

    Mirrors RecordSeal's canonical rule (api/src/canonical.js). Integral floats
    serialise without a trailing .0 so Python and JavaScript agree on `1`.
    """
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ReceiptError("canonicalize: non-finite number")
        if value == 0:
            return "0"
        if value.is_integer() and abs(value) < 1e21:
            return str(int(value))
        return json.dumps(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonicalize(item) for item in value) + "]"
    if isinstance(value, dict):
        parts = []
        for key in sorted(value):
            if not isinstance(key, str):
                raise ReceiptError("canonicalize: object key is not a string")
            parts.append(
                json.dumps(key, ensure_ascii=False) + ":" + canonicalize(value[key])
            )
        return "{" + ",".join(parts) + "}"
    raise ReceiptError(f"canonicalize: unsupported value of type {type(value).__name__}")


def canonical_bytes(value: object) -> bytes:
    return canonicalize(value).encode("utf-8")


def sha256_hex(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def canonical_sha256(value: object) -> str:
    return sha256_hex(canonical_bytes(value))


def source_record_sha256(record: object) -> str:
    """SHA-256 of the canonical JSON of a source record as used in the match."""
    return canonical_sha256(record)


# ---------------------------------------------------------------------------
# Time and secret helpers
# ---------------------------------------------------------------------------


def parse_time(value: str | datetime, where: str = "time") -> datetime:
    if isinstance(value, datetime):
        moment = value
    elif isinstance(value, str) and value.strip():
        text = value.strip()
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        try:
            moment = datetime.fromisoformat(text)
        except ValueError as exc:
            raise ReceiptError(f"{where}: not an ISO-8601 date-time: {value!r}") from exc
    else:
        raise ReceiptError(f"{where}: not an ISO-8601 date-time")
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc)


def iso_utc(moment: datetime) -> str:
    moment = moment.astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def load_secret(secret_file: str | None = None) -> str:
    if secret_file:
        try:
            value = Path(secret_file).read_text(encoding="utf-8").strip()
        except OSError as exc:
            raise ReceiptError(f"cannot read secret file: {exc}") from None
    else:
        value = os.environ.get("RECORDSEAL_RECEIPT_SECRET", "")
    if not isinstance(value, str) or len(value) < MIN_SECRET_LENGTH:
        raise ReceiptError(
            "RECORDSEAL_RECEIPT_SECRET is not configured (need at least 16 characters); "
            "export it or pass --secret-file"
        )
    return value


def sign_payload(payload: object, secret: str) -> str:
    if not isinstance(secret, str) or len(secret) < MIN_SECRET_LENGTH:
        raise ReceiptError(
            "receipt secret is not configured (need at least 16 characters)"
        )
    return hmac.new(
        secret.encode("utf-8"), canonical_bytes(payload), hashlib.sha256
    ).hexdigest()


def verify_signature(payload: object, signature_hex: object, secret: str) -> bool:
    if not isinstance(signature_hex, str) or not HEX64_RE.fullmatch(signature_hex):
        return False
    if not isinstance(secret, str) or len(secret) < MIN_SECRET_LENGTH:
        return False
    expected = sign_payload(payload, secret)
    return hmac.compare_digest(expected, signature_hex)


# ---------------------------------------------------------------------------
# Matches input helpers (recordseal.nim-match.v1 and compatible shapes)
# ---------------------------------------------------------------------------


def _is_plain_object(value: object) -> bool:
    return isinstance(value, dict)


def _require_string(value: object, where: str) -> str:
    if not isinstance(value, str) or value == "":
        raise ReceiptError(f"{where}: must be a non-empty string")
    return value


def _number(
    value: object,
    where: str,
    *,
    allow_none: bool = False,
    minimum: float | None = None,
    maximum: float | None = None,
) -> float | None:
    if value is None:
        if allow_none:
            return None
        raise ReceiptError(f"{where}: must be a number")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ReceiptError(f"{where}: must be a number")
    number = float(value)
    if not math.isfinite(number):
        raise ReceiptError(f"{where}: must be finite")
    if minimum is not None and number < minimum:
        raise ReceiptError(f"{where}: below {minimum}")
    if maximum is not None and number > maximum:
        raise ReceiptError(f"{where}: above {maximum}")
    return number


def _round(value: float) -> float:
    return round(float(value), 6)


def load_matches(path: str | Path) -> dict:
    try:
        raw = Path(path).read_text(encoding="utf-8")
    except OSError as exc:
        raise ReceiptError(f"cannot read matches file: {exc}") from None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ReceiptError(f"matches file is not JSON: {exc}") from None
    if isinstance(data, list):
        data = {"matches": data}
    if not isinstance(data, dict) or not isinstance(data.get("matches"), list):
        raise ReceiptError("matches file must have a 'matches' array")
    return data


def source_slice_hashes(matches_doc: dict) -> dict[str, str]:
    result: dict[str, str] = {}
    sources = matches_doc.get("sources") or []
    if not isinstance(sources, list):
        raise ReceiptError("matches.sources must be an array")
    for entry in sources:
        if not isinstance(entry, dict):
            continue
        source_id = entry.get("id") or entry.get("source") or entry.get("source_id")
        digest = entry.get("sha256") or entry.get("source_sha256")
        if isinstance(source_id, str) and isinstance(digest, str) and HEX64_RE.fullmatch(digest):
            result[source_id] = digest
    return result


def scoring_parameters(matches_doc: dict) -> tuple[float, float, float]:
    scoring = matches_doc.get("scoring") or {}
    if not isinstance(scoring, dict):
        raise ReceiptError("matches.scoring must be an object")
    name_weight = _number(
        scoring.get("name_weight", DEFAULT_NAME_WEIGHT),
        "scoring.name_weight",
        minimum=0.0,
    )
    address_weight = _number(
        scoring.get("address_weight", DEFAULT_ADDRESS_WEIGHT),
        "scoring.address_weight",
        minimum=0.0,
    )
    threshold = _number(
        scoring.get("match_threshold", DEFAULT_MATCH_THRESHOLD),
        "scoring.match_threshold",
        minimum=0.0,
        maximum=1.0,
    )
    if name_weight + address_weight <= 0:
        raise ReceiptError("scoring weights must sum to a positive number")
    return float(name_weight), float(address_weight), float(threshold)


def resolved_matches(matches_doc: dict) -> list[dict]:
    """Resolved matches only: entries explicitly marked `match: false` are skipped."""
    items = matches_doc.get("matches")
    if not isinstance(items, list):
        raise ReceiptError("matches file must have a 'matches' array")
    resolved: list[dict] = []
    for index, item in enumerate(items):
        if not isinstance(item, dict):
            raise ReceiptError(f"matches[{index}]: not an object")
        flag = item.get("match")
        if flag is False:
            continue
        if flag is not None and flag is not True:
            raise ReceiptError(f"matches[{index}].match: must be a boolean")
        resolved.append(item)
    return resolved


# ---------------------------------------------------------------------------
# Receipt field construction
# ---------------------------------------------------------------------------


def _match_payload_fields(
    match: dict,
    *,
    name_weight: float,
    address_weight: float,
    threshold: float,
    slice_hashes: dict[str, str],
    index: int = 0,
) -> dict:
    where = f"match[{index}]"
    a = match.get("a")
    b = match.get("b")
    if not _is_plain_object(a) or not _is_plain_object(b):
        raise ReceiptError(f"{where}: a and b must be source record objects")

    source_records = []
    for role, record in (("a", a), ("b", b)):
        source = _require_string(record.get("source"), f"{where}.{role}.source")
        record_id = _require_string(record.get("record_id"), f"{where}.{role}.record_id")
        source_records.append(
            {
                "role": role,
                "source": source,
                "record_id": record_id,
                "source_record_sha256": source_record_sha256(record),
                "source_slice_sha256": slice_hashes.get(source),
            }
        )

    similarities = match.get("similarity")
    if not _is_plain_object(similarities):
        raise ReceiptError(f"{where}.similarity: must be an object")
    name_similarity = _number(
        similarities.get("name"),
        f"{where}.similarity.name",
        allow_none=True,
        minimum=0.0,
        maximum=1.0,
    )
    address_similarity = _number(
        similarities.get("address"),
        f"{where}.similarity.address",
        allow_none=True,
        minimum=0.0,
        maximum=1.0,
    )
    score = _number(
        similarities.get("score"),
        f"{where}.similarity.score",
        minimum=0.0,
        maximum=1.0,
    )

    numerator = 0.0
    denominator = 0.0
    if name_similarity is not None:
        numerator += name_weight * name_similarity
        denominator += name_weight
    if address_similarity is not None:
        numerator += address_weight * address_similarity
        denominator += address_weight
    if denominator <= 0:
        raise ReceiptError(
            f"{where}.similarity: needs a name or address similarity with a positive weight"
        )
    expected_score = numerator / denominator
    if abs(score - expected_score) > 5e-5:
        raise ReceiptError(
            f"{where}.similarity.score {score} does not match the weighted name/address score {round(expected_score, 6)}"
        )
    if score + 1e-9 < threshold:
        raise ReceiptError(
            f"{where}: resolved match score {score} is below the match threshold {threshold}"
        )

    blocked_by = match.get("blocked_by", [])
    if not isinstance(blocked_by, list) or not all(
        isinstance(item, str) and item for item in blocked_by
    ):
        raise ReceiptError(f"{where}.blocked_by: must be an array of non-empty strings")
    blocked_by = sorted(set(blocked_by))

    similarity = {
        "metric": "cosine",
        "method": "weighted-cosine-similarity",
        "name": _round(name_similarity) if name_similarity is not None else None,
        "address": _round(address_similarity) if address_similarity is not None else None,
        "score": _round(score),
        "weights": {"name": name_weight, "address": address_weight},
        "match_threshold": threshold,
        "blocked_by": blocked_by,
    }

    raw_confidence = match.get("confidence")
    if isinstance(raw_confidence, dict):
        confidence_score = _number(
            raw_confidence.get("score", score),
            f"{where}.confidence.score",
            minimum=0.0,
            maximum=1.0,
        )
        confidence_method = _require_string(
            raw_confidence.get("method", "weighted-cosine-similarity"),
            f"{where}.confidence.method",
        )
    elif raw_confidence is not None:
        confidence_score = _number(
            raw_confidence,
            f"{where}.confidence",
            minimum=0.0,
            maximum=1.0,
        )
        confidence_method = "provided"
    else:
        confidence_score = score
        confidence_method = "weighted-cosine-similarity"
    if confidence_method == "weighted-cosine-similarity" and abs(confidence_score - score) > 1e-6:
        raise ReceiptError(
            f"{where}.confidence.score {confidence_score} does not match the weighted-cosine similarity {score}"
        )
    confidence = {
        "score": _round(confidence_score),
        "method": confidence_method,
        "match_threshold": threshold,
    }

    return {
        "source_records": source_records,
        "similarity": similarity,
        "confidence": confidence,
    }


def _nim_fields(
    *,
    endpoint: str,
    model_id: str,
    model_version: str,
    input_type: str,
) -> dict:
    return {
        "provider": "nvidia-nim",
        "endpoint": _require_string(endpoint, "nim.endpoint"),
        "model_id": _require_string(model_id, "nim.model_id"),
        "model_version": _require_string(model_version, "nim.model_version"),
        "input_type": _require_string(input_type, "nim.input_type"),
    }


def _issue_context(
    matches_doc: dict,
    *,
    model_id: str | None,
    model_version: str | None,
    endpoint: str | None,
    input_type: str | None,
) -> dict:
    doc_model = matches_doc.get("model")
    if model_id is None:
        model_id = doc_model if isinstance(doc_model, str) and doc_model else None
    if not isinstance(model_id, str) or not model_id:
        raise ReceiptError(
            "NIM model id is missing: the matches file has no model and --model-id was not given"
        )
    if isinstance(doc_model, str) and doc_model and model_id != doc_model:
        raise ReceiptError(
            f"NIM model id {model_id!r} does not match the matches file model {doc_model!r}"
        )

    doc_version = matches_doc.get("model_version")
    if model_version is None:
        model_version = (
            doc_version if isinstance(doc_version, str) and doc_version else None
        )
    if model_version is None:
        model_version = os.environ.get("RECORDSEAL_NIM_MODEL_VERSION") or None
    if not isinstance(model_version, str) or not model_version:
        raise ReceiptError(
            "NIM model version is required: NIM /v1/models returns id/created/owned_by "
            "but no semantic version, so pass --model-version or set "
            "RECORDSEAL_NIM_MODEL_VERSION (the receipt will not invent one)"
        )
    if isinstance(doc_version, str) and doc_version and model_version != doc_version:
        raise ReceiptError(
            f"NIM model version {model_version!r} does not match the matches file model_version {doc_version!r}"
        )

    doc_endpoint = matches_doc.get("endpoint")
    if endpoint is None:
        endpoint = (
            doc_endpoint
            if isinstance(doc_endpoint, str) and doc_endpoint
            else DEFAULT_ENDPOINT
        )
    if isinstance(doc_endpoint, str) and doc_endpoint and endpoint != doc_endpoint:
        raise ReceiptError(
            f"NIM endpoint {endpoint!r} does not match the matches file endpoint {doc_endpoint!r}"
        )

    doc_input = matches_doc.get("input_type")
    if input_type is None:
        input_type = (
            doc_input if isinstance(doc_input, str) and doc_input else DEFAULT_INPUT_TYPE
        )
    if isinstance(doc_input, str) and doc_input and input_type != doc_input:
        raise ReceiptError(
            f"NIM input_type {input_type!r} does not match the matches file input_type {doc_input!r}"
        )

    name_weight, address_weight, threshold = scoring_parameters(matches_doc)
    return {
        "name_weight": name_weight,
        "address_weight": address_weight,
        "threshold": threshold,
        "slice_hashes": source_slice_hashes(matches_doc),
        "endpoint": endpoint,
        "model_id": model_id,
        "model_version": model_version,
        "input_type": input_type,
    }


def build_match_receipt(
    match: dict,
    *,
    secret: str,
    name_weight: float,
    address_weight: float,
    threshold: float,
    slice_hashes: dict[str, str],
    endpoint: str,
    model_id: str,
    model_version: str,
    input_type: str,
    kid: str = DEFAULT_KID,
    now: datetime | str | None = None,
    index: int = 0,
) -> dict:
    moment = parse_time(now, "now") if now is not None else datetime.now(timezone.utc)
    iat = iso_utc(moment)
    exp = iso_utc(moment + timedelta(seconds=RECEIPT_TTL_SECONDS))
    fields = _match_payload_fields(
        match,
        name_weight=name_weight,
        address_weight=address_weight,
        threshold=threshold,
        slice_hashes=slice_hashes,
        index=index,
    )
    nim = _nim_fields(
        endpoint=endpoint,
        model_id=model_id,
        model_version=model_version,
        input_type=input_type,
    )
    base = {
        "schema": MATCH_RECEIPT_SCHEMA,
        "iss": RECEIPT_ISSUER,
        "iat": iat,
        "exp": exp,
        "source_records": fields["source_records"],
        "nim": nim,
        "similarity": fields["similarity"],
        "confidence": fields["confidence"],
    }
    rid = "rsm_" + canonical_sha256(base)[:24]
    payload = {"schema": MATCH_RECEIPT_SCHEMA, "rid": rid, **{k: v for k, v in base.items() if k != "schema"}}
    signature = sign_payload(payload, secret)
    return {
        **payload,
        "signature": {"alg": RECEIPT_ALG, "kid": _require_string(kid, "kid"), "value": signature},
    }


def issue_receipts(
    matches_doc: dict,
    *,
    secret: str,
    model_id: str | None = None,
    model_version: str | None = None,
    endpoint: str | None = None,
    input_type: str | None = None,
    kid: str = DEFAULT_KID,
    now: datetime | str | None = None,
) -> list[dict]:
    """Issue one signed receipt for every resolved match in `matches_doc`."""
    context = _issue_context(
        matches_doc,
        model_id=model_id,
        model_version=model_version,
        endpoint=endpoint,
        input_type=input_type,
    )
    receipts: list[dict] = []
    for index, match in enumerate(resolved_matches(matches_doc)):
        receipts.append(
            build_match_receipt(
                match,
                secret=secret,
                name_weight=context["name_weight"],
                address_weight=context["address_weight"],
                threshold=context["threshold"],
                slice_hashes=context["slice_hashes"],
                endpoint=context["endpoint"],
                model_id=context["model_id"],
                model_version=context["model_version"],
                input_type=context["input_type"],
                kid=kid,
                now=now,
                index=index,
            )
        )
    return receipts


# ---------------------------------------------------------------------------
# Verification
# ---------------------------------------------------------------------------


def _check_keys(
    object_: dict, allowed: list[str], where: str, problems: list[str]
) -> None:
    for key in object_:
        if key not in allowed:
            problems.append(f"{where}: unexpected field {key!r}")
    for key in allowed:
        if key not in object_:
            problems.append(f"{where}: missing field {key!r}")


def _check_hex64(value: object, where: str, problems: list[str], *, allow_none: bool = False) -> None:
    if value is None and allow_none:
        return
    if not isinstance(value, str) or not HEX64_RE.fullmatch(value):
        problems.append(f"{where}: not a sha256 hex")


def verify_match_receipt(
    receipt: object,
    secret: str,
    *,
    now: datetime | str | None = None,
    allow_expired: bool = False,
    expected_model_id: str | None = None,
    expected_model_version: str | None = None,
    expected_endpoint: str | None = None,
) -> list[str]:
    """Verify signature, canonical digest, expiry and every receipt field."""
    problems: list[str] = []
    if not isinstance(receipt, dict):
        return ["receipt is not an object"]

    _check_keys(receipt, TOP_FIELDS, "receipt", problems)
    if receipt.get("schema") != MATCH_RECEIPT_SCHEMA:
        problems.append(f"schema: expected {MATCH_RECEIPT_SCHEMA}")
    rid = receipt.get("rid")
    if not isinstance(rid, str) or not RID_RE.fullmatch(rid):
        problems.append("rid: not rsm_<24 hex>")
    if receipt.get("iss") != RECEIPT_ISSUER:
        problems.append(f"iss: expected {RECEIPT_ISSUER}")

    iat = receipt.get("iat")
    exp = receipt.get("exp")
    iat_dt = exp_dt = None
    if not isinstance(iat, str) or not DATE_RE.fullmatch(iat):
        problems.append("iat: not a date-time")
    else:
        try:
            iat_dt = parse_time(iat, "iat")
        except ReceiptError:
            problems.append("iat: not a date-time")
    if not isinstance(exp, str) or not DATE_RE.fullmatch(exp):
        problems.append("exp: not a date-time")
    else:
        try:
            exp_dt = parse_time(exp, "exp")
        except ReceiptError:
            problems.append("exp: not a date-time")
    if iat_dt and exp_dt and exp_dt <= iat_dt:
        problems.append("exp: must be later than iat")
    if exp_dt:
        moment = parse_time(now, "now") if now is not None else datetime.now(timezone.utc)
        if exp_dt < moment and not allow_expired:
            problems.append("receipt has expired")

    source_records = receipt.get("source_records")
    if not isinstance(source_records, list) or len(source_records) != 2:
        problems.append("source_records: must be an array of two records")
    else:
        roles = []
        for index, record in enumerate(source_records):
            where = f"source_records[{index}]"
            if not isinstance(record, dict):
                problems.append(f"{where}: not an object")
                continue
            _check_keys(record, SOURCE_RECORD_FIELDS, where, problems)
            role = record.get("role")
            if role not in ("a", "b"):
                problems.append(f"{where}.role: must be a or b")
            else:
                roles.append(role)
            if not isinstance(record.get("source"), str) or not record.get("source"):
                problems.append(f"{where}.source: must be a non-empty string")
            if not isinstance(record.get("record_id"), str) or not record.get("record_id"):
                problems.append(f"{where}.record_id: must be a non-empty string")
            _check_hex64(record.get("source_record_sha256"), f"{where}.source_record_sha256", problems)
            _check_hex64(
                record.get("source_slice_sha256"),
                f"{where}.source_slice_sha256",
                problems,
                allow_none=True,
            )
        if sorted(roles) != ["a", "b"]:
            problems.append("source_records: roles must be exactly a and b")

    nim = receipt.get("nim")
    if not isinstance(nim, dict):
        problems.append("nim: not an object")
    else:
        _check_keys(nim, NIM_FIELDS, "nim", problems)
        if nim.get("provider") != "nvidia-nim":
            problems.append("nim.provider: expected nvidia-nim")
        for field in ("endpoint", "model_id", "model_version", "input_type"):
            if not isinstance(nim.get(field), str) or not nim.get(field):
                problems.append(f"nim.{field}: must be a non-empty string")
        if expected_model_id is not None and nim.get("model_id") != expected_model_id:
            problems.append("nim.model_id: does not match the expected NIM model id")
        if expected_model_version is not None and nim.get("model_version") != expected_model_version:
            problems.append("nim.model_version: does not match the expected NIM model version")
        if expected_endpoint is not None and nim.get("endpoint") != expected_endpoint:
            problems.append("nim.endpoint: does not match the expected NIM endpoint")

    similarity = receipt.get("similarity")
    parsed_similarity = None
    if not isinstance(similarity, dict):
        problems.append("similarity: not an object")
    else:
        _check_keys(similarity, SIMILARITY_FIELDS, "similarity", problems)
        if similarity.get("metric") != "cosine":
            problems.append("similarity.metric: expected cosine")
        if similarity.get("method") != "weighted-cosine-similarity":
            problems.append("similarity.method: expected weighted-cosine-similarity")
        parsed = {}
        for field in ("name", "address"):
            value = similarity.get(field)
            if value is not None and (
                isinstance(value, bool)
                or not isinstance(value, (int, float))
                or not math.isfinite(float(value))
                or not 0.0 <= float(value) <= 1.0
            ):
                problems.append(f"similarity.{field}: not a number in [0,1] or null")
            parsed[field] = float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None
        score = similarity.get("score")
        if (
            isinstance(score, bool)
            or not isinstance(score, (int, float))
            or not math.isfinite(float(score))
            or not 0.0 <= float(score) <= 1.0
        ):
            problems.append("similarity.score: not a number in [0,1]")
            score = None
        weights = similarity.get("weights")
        nw = aw = None
        if not isinstance(weights, dict):
            problems.append("similarity.weights: not an object")
        else:
            _check_keys(weights, ["name", "address"], "similarity.weights", problems)
            nw = _number(weights.get("name"), "similarity.weights.name", minimum=0.0) if not isinstance(weights.get("name"), bool) and isinstance(weights.get("name"), (int, float)) else None
            aw = _number(weights.get("address"), "similarity.weights.address", minimum=0.0) if not isinstance(weights.get("address"), bool) and isinstance(weights.get("address"), (int, float)) else None
            if nw is None or aw is None:
                problems.append("similarity.weights: name and address must be numbers")
            elif nw + aw <= 0:
                problems.append("similarity.weights: must sum to a positive number")
        threshold = similarity.get("match_threshold")
        if (
            isinstance(threshold, bool)
            or not isinstance(threshold, (int, float))
            or not math.isfinite(float(threshold))
            or not 0.0 <= float(threshold) <= 1.0
        ):
            problems.append("similarity.match_threshold: not a number in [0,1]")
            threshold = None
        blocked_by = similarity.get("blocked_by")
        if not isinstance(blocked_by, list) or not all(
            isinstance(item, str) and item for item in blocked_by
        ) or blocked_by != sorted(set(blocked_by)):
            problems.append("similarity.blocked_by: must be a sorted array of unique non-empty strings")
        if score is not None and nw is not None and aw is not None and (nw + aw) > 0:
            numerator = 0.0
            denominator = 0.0
            if parsed["name"] is not None:
                numerator += nw * parsed["name"]
                denominator += nw
            if parsed["address"] is not None:
                numerator += aw * parsed["address"]
                denominator += aw
            if denominator <= 0:
                problems.append("similarity: needs a name or address score with a positive weight")
            else:
                expected = numerator / denominator
                if abs(float(score) - expected) > 5e-5:
                    problems.append(
                        f"similarity.score: {score} does not match the weighted score {round(expected, 6)}"
                    )
                if threshold is not None and float(score) + 1e-9 < float(threshold):
                    problems.append("similarity.score: below the match threshold")
        parsed_similarity = {
            "score": float(score) if score is not None else None,
            "threshold": float(threshold) if threshold is not None else None,
        }

    confidence = receipt.get("confidence")
    if not isinstance(confidence, dict):
        problems.append("confidence: not an object")
    else:
        _check_keys(confidence, CONFIDENCE_FIELDS, "confidence", problems)
        c_score = confidence.get("score")
        if (
            isinstance(c_score, bool)
            or not isinstance(c_score, (int, float))
            or not math.isfinite(float(c_score))
            or not 0.0 <= float(c_score) <= 1.0
        ):
            problems.append("confidence.score: not a number in [0,1]")
            c_score = None
        c_method = confidence.get("method")
        if not isinstance(c_method, str) or not c_method:
            problems.append("confidence.method: must be a non-empty string")
        c_threshold = confidence.get("match_threshold")
        if (
            isinstance(c_threshold, bool)
            or not isinstance(c_threshold, (int, float))
            or not math.isfinite(float(c_threshold))
            or not 0.0 <= float(c_threshold) <= 1.0
        ):
            problems.append("confidence.match_threshold: not a number in [0,1]")
            c_threshold = None
        if c_method == "weighted-cosine-similarity" and parsed_similarity is not None and c_score is not None:
            if parsed_similarity["score"] is None or abs(float(c_score) - parsed_similarity["score"]) > 1e-6:
                problems.append("confidence.score: does not match similarity.score")
            if (
                c_threshold is not None
                and parsed_similarity["threshold"] is not None
                and abs(float(c_threshold) - parsed_similarity["threshold"]) > 1e-9
            ):
                problems.append("confidence.match_threshold: does not match similarity.match_threshold")

    signature = receipt.get("signature")
    if not isinstance(signature, dict):
        problems.append("signature: not an object")
    else:
        _check_keys(signature, SIGNATURE_FIELDS, "signature", problems)
        if signature.get("alg") != RECEIPT_ALG:
            problems.append(f"signature.alg: expected {RECEIPT_ALG}")
        if not isinstance(signature.get("kid"), str) or not signature.get("kid"):
            problems.append("signature.kid: must be a non-empty string")
        value = signature.get("value")
        if not isinstance(value, str) or not HEX64_RE.fullmatch(value):
            problems.append("signature.value: not a sha256 hex")
        payload = {key: item for key, item in receipt.items() if key != "signature"}
        try:
            ok = verify_signature(payload, value, secret)
        except ReceiptError:
            ok = False
        if not ok:
            problems.append("signature does not verify")

    return problems


def _parse_aggregate_now(now: datetime | str | None) -> datetime:
    return parse_time(now, "now") if now is not None else datetime.now(timezone.utc)


def verify_receipt_set(
    receipts: list[object],
    secret: str,
    *,
    matches_doc: dict | None = None,
    now: datetime | str | None = None,
    allow_expired: bool = False,
    expected_model_id: str | None = None,
    expected_model_version: str | None = None,
    expected_endpoint: str | None = None,
) -> dict:
    """Verify a receipt set, and when given the matches file, cross-check every field."""
    results = []
    coverage_problems: list[str] = []
    expected_entries: list[dict] = []
    context = None
    if matches_doc is not None:
        name_weight, address_weight, threshold = scoring_parameters(matches_doc)
        slice_hashes = source_slice_hashes(matches_doc)
        context = {
            "name_weight": name_weight,
            "address_weight": address_weight,
            "threshold": threshold,
            "slice_hashes": slice_hashes,
        }
        for index, match in enumerate(resolved_matches(matches_doc)):
            try:
                fields = _match_payload_fields(
                    match,
                    name_weight=name_weight,
                    address_weight=address_weight,
                    threshold=threshold,
                    slice_hashes=slice_hashes,
                    index=index,
                )
            except ReceiptError as exc:
                coverage_problems.append(f"matches[{index}]: {exc}")
                continue
            expected_entries.append(
                {
                    "index": index,
                    "fields": fields,
                    "source_records": fields["source_records"],
                }
            )
        if not coverage_problems:
            doc_model = matches_doc.get("model")
            if isinstance(doc_model, str) and doc_model:
                if expected_model_id is not None and expected_model_id != doc_model:
                    coverage_problems.append(
                        "expected NIM model id does not match the matches file model"
                    )
                expected_model_id = doc_model
            doc_version = matches_doc.get("model_version")
            if isinstance(doc_version, str) and doc_version:
                if expected_model_version is not None and expected_model_version != doc_version:
                    coverage_problems.append(
                        "expected NIM model version does not match the matches file model_version"
                    )
                expected_model_version = doc_version
            doc_endpoint = matches_doc.get("endpoint")
            if isinstance(doc_endpoint, str) and doc_endpoint:
                if expected_endpoint is not None and expected_endpoint != doc_endpoint:
                    coverage_problems.append(
                        "expected NIM endpoint does not match the matches file endpoint"
                    )
                expected_endpoint = doc_endpoint
            doc_input = matches_doc.get("input_type")
        else:
            doc_model = doc_version = doc_endpoint = doc_input = None
    else:
        doc_input = None

    seen_keys: dict[str, int] = {}
    for index, receipt in enumerate(receipts):
        problems = verify_match_receipt(
            receipt,
            secret,
            now=now,
            allow_expired=allow_expired,
            expected_model_id=expected_model_id,
            expected_model_version=expected_model_version,
            expected_endpoint=expected_endpoint,
        )
        matched_expected = None
        if context is not None and isinstance(receipt, dict):
            source_records = receipt.get("source_records")
            if isinstance(source_records, list):
                key = canonicalize(source_records)
                seen_keys[key] = seen_keys.get(key, 0) + 1
                for entry in expected_entries:
                    if canonicalize(entry["source_records"]) == key:
                        matched_expected = entry
                        break
                if matched_expected is None:
                    problems.append("receipt does not correspond to any resolved match in the matches file")
                else:
                    for field in ("source_records", "similarity", "confidence"):
                        if canonicalize(receipt.get(field)) != canonicalize(
                            matched_expected["fields"][field]
                        ):
                            problems.append(
                                f"{field}: does not match the resolved match in the matches file"
                            )
                nim = receipt.get("nim")
                if isinstance(nim, dict) and isinstance(doc_input, str) and doc_input:
                    if nim.get("input_type") != doc_input:
                        problems.append("nim.input_type: does not match the matches file input_type")
        results.append(
            {
                "index": index,
                "rid": receipt.get("rid") if isinstance(receipt, dict) else None,
                "ok": len(problems) == 0,
                "problems": problems,
            }
        )

    if context is not None and not coverage_problems:
        expected_keys = [
            canonicalize(entry["source_records"]) for entry in expected_entries
        ]
        for key in expected_keys:
            count = seen_keys.get(key, 0)
            if count == 0:
                coverage_problems.append(
                    "a resolved match in the matches file has no receipt"
                )
            elif count > 1:
                coverage_problems.append(
                    "a resolved match in the matches file has more than one receipt"
                )
        expected_key_set = set(expected_keys)
        for key, count in seen_keys.items():
            if key not in expected_key_set:
                coverage_problems.append("a receipt does not correspond to a resolved match")

    all_ok = not coverage_problems and all(item["ok"] for item in results)
    return {
        "ok": all_ok,
        "checked": len(receipts),
        "valid": sum(1 for item in results if item["ok"]),
        "results": results,
        "coverage": {
            "resolved_matches": len(expected_entries) if context is not None else None,
            "problems": coverage_problems,
        },
    }


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Issue signed RecordSeal receipts for resolved NIM matches."
    )
    parser.add_argument(
        "--matches",
        type=Path,
        default=Path(__file__).resolve().parent / "out" / "matches.json",
        help="matches.json written by nim_match.py (default: poc/out/matches.json)",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path(__file__).resolve().parent / "out" / "receipts.jsonl",
        help="receipts JSONL output (default: poc/out/receipts.jsonl)",
    )
    parser.add_argument("--model-id", default=None, help="NIM model id (default: matches.model)")
    parser.add_argument(
        "--model-version",
        default=None,
        help="NIM model version (required if the matches file does not carry model_version)",
    )
    parser.add_argument("--endpoint", default=None, help="NIM endpoint (default: matches.endpoint or NVIDIA NIM)")
    parser.add_argument("--input-type", default=None, help="NIM input_type (default: matches.input_type or passage)")
    parser.add_argument("--kid", default=DEFAULT_KID, help=f"signature key id (default: {DEFAULT_KID})")
    parser.add_argument("--now", default=None, help="issue time override (ISO-8601), for reproducible tests")
    parser.add_argument("--secret-file", default=None, help="file holding RECORDSEAL_RECEIPT_SECRET")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        secret = load_secret(args.secret_file)
    except ReceiptError as exc:
        print(f"provenance: error: {redact(exc)}", file=sys.stderr)
        return 2
    try:
        matches_doc = load_matches(args.matches)
        receipts = issue_receipts(
            matches_doc,
            secret=secret,
            model_id=args.model_id,
            model_version=args.model_version,
            endpoint=args.endpoint,
            input_type=args.input_type,
            kid=args.kid,
            now=args.now,
        )
    except ReceiptError as exc:
        print(f"provenance: error: {redact(exc, secret)}", file=sys.stderr)
        return 1
    out_path = Path(args.out)
    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        text = "".join(
            json.dumps(receipt, sort_keys=True, separators=(",", ":")) + "\n"
            for receipt in receipts
        )
        out_path.write_text(text, encoding="utf-8")
    except OSError as exc:
        print(f"provenance: error: cannot write receipts: {redact(exc, secret)}", file=sys.stderr)
        return 1
    summary = {
        "ok": True,
        "schema": MATCH_RECEIPT_SCHEMA,
        "receipts_written": len(receipts),
        "out": str(out_path),
        "model_id": receipts[0]["nim"]["model_id"] if receipts else None,
        "model_version": receipts[0]["nim"]["model_version"] if receipts else None,
    }
    print(json.dumps(summary, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

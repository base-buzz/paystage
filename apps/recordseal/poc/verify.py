#!/usr/bin/env python3
"""Verify RecordSeal match receipts (signature + fields).

Row #2199. Checks every receipt's HMAC-SHA256 signature over the canonical JSON
payload, the source record hashes, the NIM model id/version/endpoint/input type,
the similarity and confidence scores (including the weighted-score arithmetic),
and the signing/expiry time. With `--matches matches.json` it also recomputes
the source record SHA-256 hashes and similarity/confidence fields from the
matches file and requires exactly one receipt per resolved match.

The secret comes from `RECORDSEAL_RECEIPT_SECRET` or `--secret-file`, never
from the command line, and is never printed. Exit codes: 0 all valid, 1 one or
more receipts/coverage checks failed, 2 usage or configuration error.

Usage:

    python3 apps/recordseal/poc/verify.py \
      --receipts apps/recordseal/poc/out/receipts.jsonl \
      --matches apps/recordseal/poc/out/matches.json \
      --model-version <nim-model-version>
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from provenance import (  # noqa: E402
    ReceiptError,
    load_matches,
    load_secret,
    parse_time,
    redact,
    verify_receipt_set,
)


def load_receipts(path: Path) -> list:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise ReceiptError(f"cannot read receipts file: {exc}") from None
    stripped = text.strip()
    if stripped == "":
        return []
    try:
        parsed = json.loads(stripped)
    except json.JSONDecodeError:
        receipts = []
        for line_number, line in enumerate(text.splitlines(), start=1):
            if not line.strip():
                continue
            try:
                receipts.append(json.loads(line))
            except json.JSONDecodeError as exc:
                raise ReceiptError(
                    f"receipts line {line_number} is not valid JSON: {exc}"
                ) from None
        return receipts
    if isinstance(parsed, list):
        return parsed
    if isinstance(parsed, dict):
        if "receipts" in parsed and isinstance(parsed["receipts"], list):
            return parsed["receipts"]
        return [parsed]
    raise ReceiptError("receipts file must be JSONL, a JSON array or a single receipt object")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Verify signed RecordSeal match receipts (signature and fields)."
    )
    parser.add_argument("--receipts", type=Path, required=True, help="receipts JSONL or JSON file")
    parser.add_argument("--matches", type=Path, default=None, help="matches.json to cross-check records and scores")
    parser.add_argument("--model-id", default=None, help="expected NIM model id (optional pin)")
    parser.add_argument("--model-version", default=None, help="expected NIM model version (optional pin)")
    parser.add_argument("--endpoint", default=None, help="expected NIM endpoint (optional pin)")
    parser.add_argument("--now", default=None, help="verification time override (ISO-8601)")
    parser.add_argument("--allow-expired", action="store_true", help="do not fail on exp in the past")
    parser.add_argument("--secret-file", default=None, help="file holding RECORDSEAL_RECEIPT_SECRET")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        secret = load_secret(args.secret_file)
    except ReceiptError as exc:
        print(f"verify: error: {redact(exc)}", file=sys.stderr)
        return 2
    try:
        if args.now is not None:
            parse_time(args.now, "now")
        receipts = load_receipts(args.receipts)
        matches_doc = load_matches(args.matches) if args.matches is not None else None
        report = verify_receipt_set(
            receipts,
            secret,
            matches_doc=matches_doc,
            now=args.now,
            allow_expired=args.allow_expired,
            expected_model_id=args.model_id,
            expected_model_version=args.model_version,
            expected_endpoint=args.endpoint,
        )
    except ReceiptError as exc:
        print(f"verify: error: {redact(exc, secret)}", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

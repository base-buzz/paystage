#!/usr/bin/env python3
"""Offline tests for apps/recordseal/poc/provenance.py and verify.py (#2199).

No network and no NIM call: the fixture is a `recordseal.nim-match.v1` matches
file shaped like nim_match.py's output, with deterministic source records and
scores.
"""

from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))

import provenance  # noqa: E402

FAKE_SECRET = "recordseal-poc-test-secret-0123456789-abcdef"
FAKE_SECRET_OTHER = "another-recordseal-test-secret-9876543210-fedcba"
NOW = "2026-12-30T06:00:00Z"
MODEL_VERSION = "test-model-version-1"


def fixture_matches(include_unresolved: bool = True) -> dict:
    a = {
        "record_id": "ny:010100:1:2025:0",
        "source": "ny-assessment",
        "name": "Acme Properties LLC",
        "address": "10 Main St, Albany, NY",
        "detail": {"roll_year": "2025", "swis_code": "010100"},
    }
    b = {
        "record_id": "state-entity:state-entities:S1",
        "source": "state-entity:state-entities",
        "name": "Acme Property LLC",
        "address": "10 Main Street, Albany, NY",
        "detail": {"external_id": "S1"},
    }
    c = {
        "record_id": "court:1:p1",
        "source": "courtlistener-dockets",
        "name": "Acme Properties LLC",
        "address": "",
        "detail": {"docket_number": "1:25-cv-00001"},
    }
    d = {
        "record_id": "ny:010100:2:2025:1",
        "source": "ny-assessment",
        "name": "Acme Properties LLC",
        "address": "45 River Rd, Albany, NY",
        "detail": {"roll_year": "2025", "swis_code": "010100"},
    }
    matches = [
        {
            "a": a,
            "b": b,
            "blocked_by": ["address", "name"],
            "similarity": {"name": 0.94, "address": 0.88, "score": 0.919},
            "match": True,
        },
        {
            "a": c,
            "b": d,
            "blocked_by": ["name"],
            "similarity": {"name": 0.91, "address": None, "score": 0.91},
            "match": True,
        },
    ]
    if include_unresolved:
        matches.append(
            {
                "a": a,
                "b": c,
                "blocked_by": ["name"],
                "similarity": {"name": 0.5, "address": None, "score": 0.5},
                "match": False,
            }
        )
    return {
        "schema": "recordseal.nim-match.v1",
        "model": "nvidia/nemotron-3.5-embed-1b",
        "input_type": "passage",
        "sources": [
            {"id": "ny-assessment", "sha256": "1" * 64, "records": 1000},
            {"id": "state-entity:state-entities", "sha256": "2" * 64, "records": 1},
            {"id": "courtlistener-dockets", "sha256": "3" * 64, "records": 743},
        ],
        "scoring": {
            "name_weight": 0.65,
            "address_weight": 0.35,
            "match_threshold": 0.82,
        },
        "blocking": {"method": "sign-bit-lsh", "bands": 16, "band_width": 16},
        "matches": matches,
    }


def run_cli(script: str, args: list[str], env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    process_env = dict(os.environ)
    process_env.pop("RECORDSEAL_RECEIPT_SECRET", None)
    process_env.pop("RECORDSEAL_NIM_MODEL_VERSION", None)
    if env:
        process_env.update(env)
    return subprocess.run(
        [sys.executable, str(SCRIPT_DIR / script), *args],
        capture_output=True,
        text=True,
        env=process_env,
        check=False,
    )


def resign(receipt: dict, secret: str = FAKE_SECRET) -> dict:
    payload = {key: value for key, value in receipt.items() if key != "signature"}
    receipt = copy.deepcopy(receipt)
    receipt["signature"]["value"] = provenance.sign_payload(payload, secret)
    return receipt


class ProvenanceTests(unittest.TestCase):
    def test_canonicalize_matches_recordseal_rule(self) -> None:
        value = {"b": 1.0, "a": {"z": [3, 2, 1], "y": True}, "c": None, "d": "x"}
        self.assertEqual(
            provenance.canonicalize(value),
            '{"a":{"y":true,"z":[3,2,1]},"b":1,"c":null,"d":"x"}',
        )
        self.assertEqual(
            provenance.canonicalize({"b": 1, "a": 2}),
            provenance.canonicalize({"a": 2, "b": 1}),
        )
        self.assertRaises(provenance.ReceiptError, provenance.canonicalize, {"n": float("nan")})

    def test_issue_receipt_for_each_resolved_match_with_all_fields(self) -> None:
        doc = fixture_matches()
        receipts = provenance.issue_receipts(
            doc,
            secret=FAKE_SECRET,
            model_version=MODEL_VERSION,
            now=NOW,
        )
        self.assertEqual(len(receipts), 2, "the unresolved candidate must not get a receipt")
        for index, receipt in enumerate(receipts):
            self.assertEqual(receipt["schema"], "recordseal.match-receipt.v1")
            self.assertRegex(receipt["rid"], r"^rsm_[0-9a-f]{24}$")
            self.assertEqual(receipt["iss"], "recordseal.app")
            self.assertEqual(receipt["iat"], "2026-12-30T06:00:00.000Z")
            self.assertEqual(receipt["exp"], "2026-12-31T06:00:00.000Z")

            # Source record hashes: one per side, canonical SHA-256 of the record.
            match = doc["matches"][index]
            self.assertEqual(
                [record["role"] for record in receipt["source_records"]],
                ["a", "b"],
            )
            self.assertEqual(
                receipt["source_records"][0]["source_record_sha256"],
                provenance.source_record_sha256(match["a"]),
            )
            self.assertEqual(
                receipt["source_records"][1]["source_record_sha256"],
                provenance.source_record_sha256(match["b"]),
            )
            slice_hashes = provenance.source_slice_hashes(doc)
            self.assertEqual(
                receipt["source_records"][0]["source_slice_sha256"],
                slice_hashes[match["a"]["source"]],
            )
            self.assertEqual(
                receipt["source_records"][1]["source_slice_sha256"],
                slice_hashes[match["b"]["source"]],
            )

            # NIM model id and version.
            self.assertEqual(receipt["nim"]["provider"], "nvidia-nim")
            self.assertEqual(receipt["nim"]["model_id"], "nvidia/nemotron-3.5-embed-1b")
            self.assertEqual(receipt["nim"]["model_version"], MODEL_VERSION)
            self.assertEqual(receipt["nim"]["input_type"], "passage")
            self.assertEqual(
                receipt["nim"]["endpoint"], "https://integrate.api.nvidia.com/v1/embeddings"
            )

            # Similarity and confidence scores.
            self.assertEqual(receipt["similarity"]["metric"], "cosine")
            self.assertAlmostEqual(
                receipt["similarity"]["score"], match["similarity"]["score"], places=6
            )
            self.assertEqual(receipt["similarity"]["weights"], {"name": 0.65, "address": 0.35})
            self.assertEqual(receipt["similarity"]["match_threshold"], 0.82)
            self.assertEqual(receipt["similarity"]["blocked_by"], sorted(match["blocked_by"]))
            self.assertEqual(receipt["confidence"]["score"], receipt["similarity"]["score"])
            self.assertEqual(
                receipt["confidence"]["method"], "weighted-cosine-similarity"
            )

            # Signature and key hygiene.
            self.assertEqual(receipt["signature"]["alg"], "HMAC-SHA256")
            self.assertRegex(receipt["signature"]["value"], r"^[0-9a-f]{64}$")
            self.assertNotIn(FAKE_SECRET, json.dumps(receipt))

        self.assertEqual(receipts[0]["source_records"][1]["source_slice_sha256"], "2" * 64)
        self.assertEqual(receipts[1]["source_records"][0]["source_slice_sha256"], "3" * 64)

        report = provenance.verify_receipt_set(
            receipts, FAKE_SECRET, matches_doc=doc, now=NOW
        )
        self.assertEqual(report["problems"] if "problems" in report else [], [])
        self.assertTrue(report["ok"], report)
        self.assertEqual(report["checked"], 2)
        self.assertEqual(report["valid"], 2)
        self.assertEqual(report["coverage"]["resolved_matches"], 2)
        self.assertEqual(report["coverage"]["problems"], [])

    def test_receipts_are_deterministic_for_same_input_and_time(self) -> None:
        doc = fixture_matches()
        first = provenance.issue_receipts(
            doc, secret=FAKE_SECRET, model_version=MODEL_VERSION, now=NOW
        )
        second = provenance.issue_receipts(
            doc, secret=FAKE_SECRET, model_version=MODEL_VERSION, now=NOW
        )
        self.assertEqual(
            [provenance.canonicalize(item) for item in first],
            [provenance.canonicalize(item) for item in second],
        )

    def test_missing_model_version_is_refused_instead_of_invented(self) -> None:
        with self.assertRaises(provenance.ReceiptError) as caught:
            provenance.issue_receipts(fixture_matches(), secret=FAKE_SECRET, now=NOW)
        self.assertIn("model version is required", str(caught.exception))
        with self.assertRaises(provenance.ReceiptError):
            provenance.issue_receipts(
                fixture_matches(), secret="short", model_version=MODEL_VERSION, now=NOW
            )

    def test_zero_resolved_matches_issues_zero_receipts(self) -> None:
        doc = fixture_matches()
        doc["matches"] = []
        receipts = provenance.issue_receipts(
            doc, secret=FAKE_SECRET, model_version=MODEL_VERSION, now=NOW
        )
        self.assertEqual(receipts, [])

    def test_verifier_rejects_tampering_and_wrong_secret(self) -> None:
        receipt = provenance.issue_receipts(
            fixture_matches(),
            secret=FAKE_SECRET,
            model_version=MODEL_VERSION,
            now=NOW,
        )[0]
        self.assertEqual(
            provenance.verify_match_receipt(receipt, FAKE_SECRET, now=NOW), []
        )

        for mutate, expected in [
            (lambda r: r["signature"].__setitem__("value", "0" * 64), "signature does not verify"),
            (lambda r: r["source_records"][0].__setitem__("source_record_sha256", "f" * 64), "signature does not verify"),
            (lambda r: r["nim"].__setitem__("model_id", "other/model"), "signature does not verify"),
            (lambda r: r["similarity"].__setitem__("score", 0.5), "signature does not verify"),
        ]:
            tampered = copy.deepcopy(receipt)
            mutate(tampered)
            problems = provenance.verify_match_receipt(tampered, FAKE_SECRET, now=NOW)
            self.assertIn(expected, problems)

        wrong = provenance.verify_match_receipt(receipt, FAKE_SECRET_OTHER, now=NOW)
        self.assertIn("signature does not verify", wrong)

    def test_field_checks_catch_bad_fields_even_when_resigned(self) -> None:
        receipt = provenance.issue_receipts(
            fixture_matches(),
            secret=FAKE_SECRET,
            model_version=MODEL_VERSION,
            now=NOW,
        )[0]
        cases = [
            (
                lambda r: r["nim"].__setitem__("model_version", ""),
                "nim.model_version: must be a non-empty string",
            ),
            (
                lambda r: r["similarity"].__setitem__("score", 0.5),
                "similarity.score: below the match threshold",
            ),
            (
                lambda r: r["confidence"].__setitem__("score", 0.123),
                "confidence.score: does not match similarity.score",
            ),
            (
                lambda r: r["source_records"][1].__setitem__("role", "a"),
                "source_records: roles must be exactly a and b",
            ),
            (
                lambda r: r.__setitem__("iat", "yesterday"),
                "iat: not a date-time",
            ),
            (
                lambda r: r.__setitem__("exp", r["iat"]),
                "exp: must be later than iat",
            ),
            (
                lambda r: r["source_records"][0].__setitem__("source_record_sha256", "not-a-hash"),
                "source_records[0].source_record_sha256: not a sha256 hex",
            ),
            (
                lambda r: r.__setitem__("extra", 1),
                "receipt: unexpected field 'extra'",
            ),
        ]
        for mutate, expected in cases:
            broken = copy.deepcopy(receipt)
            mutate(broken)
            resigned = resign(broken)
            problems = provenance.verify_match_receipt(resigned, FAKE_SECRET, now=NOW)
            self.assertIn(expected, problems, (expected, problems))

    def test_reordered_payload_still_verifies(self) -> None:
        receipt = provenance.issue_receipts(
            fixture_matches(),
            secret=FAKE_SECRET,
            model_version=MODEL_VERSION,
            now=NOW,
        )[0]
        reordered = dict(reversed(list(receipt.items())))
        self.assertEqual(
            provenance.verify_match_receipt(reordered, FAKE_SECRET, now=NOW), []
        )

    def test_expiry(self) -> None:
        receipt = provenance.issue_receipts(
            fixture_matches(),
            secret=FAKE_SECRET,
            model_version=MODEL_VERSION,
            now=NOW,
        )[0]
        self.assertEqual(
            provenance.verify_match_receipt(
                receipt, FAKE_SECRET, now="2026-12-31T05:59:59Z"
            ),
            [],
        )
        expired = provenance.verify_match_receipt(
            receipt, FAKE_SECRET, now="2026-12-31T06:00:01Z"
        )
        self.assertIn("receipt has expired", expired)
        self.assertEqual(
            provenance.verify_match_receipt(
                receipt,
                FAKE_SECRET,
                now="2026-12-31T06:00:01Z",
                allow_expired=True,
            ),
            [],
        )

    def test_matches_cross_check_detects_missing_extra_and_changed_records(self) -> None:
        doc = fixture_matches()
        receipts = provenance.issue_receipts(
            doc, secret=FAKE_SECRET, model_version=MODEL_VERSION, now=NOW
        )

        # Missing a receipt for a resolved match.
        missing = provenance.verify_receipt_set(
            receipts[:1], FAKE_SECRET, matches_doc=doc, now=NOW
        )
        self.assertFalse(missing["ok"])
        self.assertTrue(
            any("has no receipt" in item for item in missing["coverage"]["problems"])
        )

        # Duplicate receipt for one match.
        duplicate = provenance.verify_receipt_set(
            [receipts[0], receipts[0]], FAKE_SECRET, matches_doc=doc, now=NOW
        )
        self.assertFalse(duplicate["ok"])
        self.assertTrue(
            any("more than one receipt" in item for item in duplicate["coverage"]["problems"])
        )

        # A receipt for a record not in the matches file.
        foreign = copy.deepcopy(receipts[0])
        foreign["source_records"][0]["record_id"] = "ny:other"
        foreign = resign(foreign)
        extra = provenance.verify_receipt_set(
            [foreign], FAKE_SECRET, matches_doc=doc, now=NOW
        )
        self.assertFalse(extra["ok"])
        self.assertTrue(
            any("does not correspond" in item for item in extra["coverage"]["problems"])
        )

        # The source record changed after signing: the hash no longer matches.
        changed_doc = copy.deepcopy(doc)
        changed_doc["matches"][0]["a"]["name"] = "Acme Properties LLC (edited)"
        changed = provenance.verify_receipt_set(
            receipts, FAKE_SECRET, matches_doc=changed_doc, now=NOW
        )
        self.assertFalse(changed["ok"])
        self.assertTrue(
            any(
                "does not correspond" in problem or "source_records" in problem
                for item in changed["results"]
                for problem in item["problems"]
            ),
            changed,
        )

        # The score changed but the receipt was not re-issued.
        changed_score = copy.deepcopy(doc)
        changed_score["matches"][0]["similarity"]["score"] = 0.9
        changed = provenance.verify_receipt_set(
            receipts, FAKE_SECRET, matches_doc=changed_score, now=NOW
        )
        self.assertFalse(changed["ok"])

    def test_model_pins(self) -> None:
        doc = fixture_matches()
        receipts = provenance.issue_receipts(
            doc, secret=FAKE_SECRET, model_version=MODEL_VERSION, now=NOW
        )
        ok = provenance.verify_receipt_set(
            receipts,
            FAKE_SECRET,
            matches_doc=doc,
            now=NOW,
            expected_model_id="nvidia/nemotron-3.5-embed-1b",
            expected_model_version=MODEL_VERSION,
        )
        self.assertTrue(ok["ok"], ok)
        wrong_id = provenance.verify_receipt_set(
            receipts,
            FAKE_SECRET,
            matches_doc=doc,
            now=NOW,
            expected_model_id="nvidia/other-model",
        )
        self.assertFalse(wrong_id["ok"])
        wrong_version = provenance.verify_receipt_set(
            receipts,
            FAKE_SECRET,
            matches_doc=doc,
            now=NOW,
            expected_model_version="different-version",
        )
        self.assertFalse(wrong_version["ok"])


class CliTests(unittest.TestCase):
    def test_issue_and_verify_end_to_end(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            matches = root / "matches.json"
            matches.write_text(json.dumps(fixture_matches(), indent=2), encoding="utf-8")
            out = root / "receipts.jsonl"
            result = run_cli(
                "provenance.py",
                [
                    "--matches",
                    str(matches),
                    "--out",
                    str(out),
                    "--model-version",
                    MODEL_VERSION,
                    "--now",
                    NOW,
                ],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            summary = json.loads(result.stdout)
            self.assertEqual(summary["receipts_written"], 2)
            self.assertEqual(summary["model_version"], MODEL_VERSION)
            self.assertNotIn(FAKE_SECRET, result.stdout + result.stderr)
            lines = [line for line in out.read_text().splitlines() if line.strip()]
            self.assertEqual(len(lines), 2)
            self.assertNotIn(FAKE_SECRET, out.read_text())

            verified = run_cli(
                "verify.py",
                [
                    "--receipts",
                    str(out),
                    "--matches",
                    str(matches),
                    "--model-version",
                    MODEL_VERSION,
                    "--now",
                    NOW,
                ],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(verified.returncode, 0, verified.stdout + verified.stderr)
            report = json.loads(verified.stdout)
            self.assertTrue(report["ok"])
            self.assertEqual(report["checked"], 2)
            self.assertEqual(report["valid"], 2)
            self.assertEqual(report["coverage"]["resolved_matches"], 2)
            self.assertNotIn(FAKE_SECRET, verified.stdout + verified.stderr)

            # Verify without the matches cross-check also passes.
            standalone = run_cli(
                "verify.py",
                ["--receipts", str(out), "--now", NOW],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(standalone.returncode, 0, standalone.stdout + standalone.stderr)

            # Wrong secret fails signature verification.
            wrong_secret = run_cli(
                "verify.py",
                ["--receipts", str(out), "--now", NOW],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET_OTHER},
            )
            self.assertEqual(wrong_secret.returncode, 1)
            report = json.loads(wrong_secret.stdout)
            self.assertFalse(report["ok"])
            self.assertTrue(
                any("signature does not verify" in p for p in report["results"][0]["problems"])
            )

            # Wrong model version pin fails.
            wrong_version = run_cli(
                "verify.py",
                [
                    "--receipts",
                    str(out),
                    "--matches",
                    str(matches),
                    "--model-version",
                    "not-the-version",
                    "--now",
                    NOW,
                ],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(wrong_version.returncode, 1)

            # Expired receipt fails unless --allow-expired.
            expired = run_cli(
                "verify.py",
                ["--receipts", str(out), "--now", "2026-12-31T06:00:01Z"],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(expired.returncode, 1)
            allowed = run_cli(
                "verify.py",
                [
                    "--receipts",
                    str(out),
                    "--now",
                    "2026-12-31T06:00:01Z",
                    "--allow-expired",
                ],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(allowed.returncode, 0, allowed.stdout + allowed.stderr)

            # The secret file path works and the secret is still not printed.
            secret_file = root / "secret.txt"
            secret_file.write_text(FAKE_SECRET + "\n", encoding="utf-8")
            from_file = run_cli(
                "verify.py",
                [
                    "--receipts",
                    str(out),
                    "--now",
                    NOW,
                    "--secret-file",
                    str(secret_file),
                ],
            )
            self.assertEqual(from_file.returncode, 0, from_file.stdout + from_file.stderr)
            self.assertNotIn(FAKE_SECRET, from_file.stdout + from_file.stderr)

    def test_missing_secret_is_config_error_without_secret_leak(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            matches = root / "matches.json"
            matches.write_text(json.dumps(fixture_matches()), encoding="utf-8")
            out = root / "receipts.jsonl"
            result = run_cli(
                "provenance.py",
                [
                    "--matches",
                    str(matches),
                    "--out",
                    str(out),
                    "--model-version",
                    MODEL_VERSION,
                ],
            )
            self.assertEqual(result.returncode, 2)
            self.assertIn("RECORDSEAL_RECEIPT_SECRET", result.stderr)
            self.assertFalse(out.exists())

            verify = run_cli(
                "verify.py", ["--receipts", str(out), "--now", NOW]
            )
            self.assertEqual(verify.returncode, 2)
            self.assertIn("RECORDSEAL_RECEIPT_SECRET", verify.stderr)

    def test_missing_model_version_cli_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            matches = root / "matches.json"
            matches.write_text(json.dumps(fixture_matches()), encoding="utf-8")
            result = run_cli(
                "provenance.py",
                ["--matches", str(matches), "--out", str(root / "receipts.jsonl")],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(result.returncode, 1)
            self.assertIn("model version is required", result.stderr)
            self.assertNotIn(FAKE_SECRET, result.stderr)

    def test_invalid_receipts_file_is_usage_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "receipts.jsonl"
            path.write_text("{not json\n", encoding="utf-8")
            result = run_cli(
                "verify.py",
                ["--receipts", str(path), "--now", NOW],
                env={"RECORDSEAL_RECEIPT_SECRET": FAKE_SECRET},
            )
            self.assertEqual(result.returncode, 2)
            self.assertIn("not valid JSON", result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)

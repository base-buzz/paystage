#!/usr/bin/env python3
"""Offline tests for apps/recordseal/poc/nim_match.py.

A local HTTP server impersonates the hosted NIM embedding endpoint with a
deterministic hashed bag-of-ngrams embedder. That exercises the real HTTP client,
429 backoff, SQLite cache, candidate blocking, scoring and determinism without
sending any data to NVIDIA or needing a live key.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
SCRIPT = SCRIPT_DIR / "nim_match.py"
sys.path.insert(0, str(SCRIPT_DIR))

import nim_match  # noqa: E402

FAKE_KEY = "nvapi-TEST-SECRET-DO-NOT-LEAK-0123456789abcdef"


def mock_embedding(text: str, dim: int = 256) -> list[float]:
    """Deterministic similar-text -> similar-vector embedding for tests."""
    vector = [0.0] * dim
    lowered = text.lower()
    tokens = re.findall(r"[a-z0-9]+", lowered)
    features: list[tuple[str, float]] = []
    for token in tokens:
        features.append((f"w:{token}", 1.0))
        for start in range(max(0, len(token) - 2)):
            features.append((f"g:{token[start : start + 3]}", 0.5))
    if not features:
        features.append((f"raw:{lowered}", 1.0))
    for feature, weight in features:
        digest = hashlib.sha256(feature.encode("utf-8")).digest()
        index = int.from_bytes(digest[:4], "big") % dim
        sign = 1.0 if digest[4] & 1 else -1.0
        vector[index] += sign * weight
    norm = math.sqrt(sum(value * value for value in vector)) or 1.0
    return [value / norm for value in vector]


class MockState:
    def __init__(self, expected_key: str | None = None) -> None:
        self.expected_key = expected_key
        self.requests = 0
        self.batches: list[int] = []
        self.fail_429_remaining = 0
        self.fail_status: int | None = None
        self.fail_detail = "mock failure"


class MockNimHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def _send(self, status: int, payload: dict, headers: dict | None = None) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802
        state: MockState = self.server.state  # type: ignore[attr-defined]
        if self.path != "/v1/embeddings":
            self._send(404, {"detail": "not found"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        state.requests += 1
        if state.expected_key is not None:
            if self.headers.get("Authorization") != f"Bearer {state.expected_key}":
                self._send(401, {"detail": "bad authorization"})
                return
        if state.fail_429_remaining > 0:
            state.fail_429_remaining -= 1
            self._send(429, {"detail": "rate limited"})
            return
        if state.fail_status is not None:
            self._send(state.fail_status, {"detail": state.fail_detail})
            return
        inputs = body.get("input")
        if not isinstance(inputs, list):
            self._send(400, {"detail": "input must be a list"})
            return
        state.batches.append(len(inputs))
        data = [
            {
                "object": "embedding",
                "index": index,
                "embedding": mock_embedding(str(text)),
            }
            for index, text in enumerate(inputs)
        ]
        self._send(200, {"object": "list", "data": data, "model": body.get("model")})


class MockServer:
    def __init__(self, state: MockState) -> None:
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), MockNimHandler)
        self.server.state = state  # type: ignore[attr-defined]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        host, port = self.server.server_address
        return f"http://{host}:{port}/v1/embeddings"

    def __enter__(self) -> "MockServer":
        self.thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)


def write_fixture_sources(root: Path) -> dict[str, Path]:
    ny = root / "ny.csv"
    ny.write_text(
        "\n".join(
            [
                "roll_year,county_name,municipality_name,swis_code,print_key_code,property_class_description,"
                "parcel_address_number,parcel_address_street,parcel_address_suff,"
                "primary_owner_first_name,primary_owner_mi,primary_owner_last_name,primary_owner_suffix,"
                "additional_owner_1_first,additional_owner_1_mi,additional_owner_1_last_name,additional_owner_1_suffix,"
                "mailing_address_zip",
                "2025,Albany,Albany,010100,1,Commercial,10,Main,St,,,,,,,,",
                "2025,Albany,Albany,010100,2,Commercial,10,Main,Street,,,,,,,,",
                "2025,Albany,Albany,010100,3,Residential,99,Oak,Ave,,,,,,,,",
                "2025,Albany,Albany,010100,4,Commercial,45,River,Rd,,,,,,,,",
            ]
        ).replace(",10,Main,St,,,,,,,,", ",10,Main,St,,Acme,Properties,LLC,,,,12084")
        .replace(",10,Main,Street,,,,,,,,", ",10,Main,Street,,Acme,Property,LLC,,,,12084")
        .replace(",99,Oak,Ave,,,,,,,,", ",99,Oak,Ave,,Beta,Holdings,Inc,,,,12084")
        .replace(",45,River,Rd,,,,,,,,", ",45,River,Rd,,Acme,Properties,LLC,,,,12084")
        + "\n",
        encoding="utf-8",
    )
    court = root / "court.csv"
    court.write_text(
        "\n".join(
            [
                "id,case_name,case_name_full,case_name_short,court_id,docket_number,date_filed",
                "1,Acme Properties LLC v. Beta Holdings Inc,,,nyed,1:25-cv-00001,2025-01-02",
                '2,"Smith, John v. The State of Texas",,,txcrimapp,WR-1,2025-02-03',
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    chicago = root / "chicago.csv"
    chicago.write_text(
        "\n".join(
            [
                "crash_record_id,crash_date,street_no,street_direction,street_name",
                "c1,2025-01-01,10,N,Main St",
                "c2,2025-01-02,10,N,Main Street",
                "c3,2025-01-03,500,S,State St",
            ]
        )
        + "\n",
        encoding="utf-8",
    )
    state = root / "state-entities.jsonl"
    state.write_text(
        json.dumps({"entity_id": "S1", "entity_name": "Acme Properties LLC", "address": "10 Main Street, Albany, NY"})
        + "\n"
        + json.dumps({"entity_id": "S2", "entity_name": "Gamma LLC", "address": "1 First St, Buffalo, NY"})
        + "\n",
        encoding="utf-8",
    )
    return {"ny": ny, "court": court, "chicago": chicago, "state": state}


def base_args(paths: dict[str, Path], cache: Path, out: Path, endpoint: str) -> list[str]:
    return [
        sys.executable,
        str(SCRIPT),
        "--endpoint",
        endpoint,
        "--ny-csv",
        str(paths["ny"]),
        "--court-csv",
        str(paths["court"]),
        "--chicago-csv",
        str(paths["chicago"]),
        "--cache",
        str(cache),
        "--out",
        str(out),
        "--batch-size",
        "2",
        "--max-retries",
        "4",
        "--retry-base-delay",
        "0.02",
        "--max-delay",
        "0.05",
        "--lsh-bands",
        "8",
        "--lsh-band-width",
        "8",
        "--block-threshold",
        "0.5",
        "--match-threshold",
        "0.6",
    ]


def run_cli(args: list[str], env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    process_env = dict(os.environ)
    process_env.pop("NVIDIA_API_KEY", None)
    if env:
        process_env.update(env)
    return subprocess.run(
        args,
        capture_output=True,
        text=True,
        env=process_env,
        check=False,
    )


class NimMatchTests(unittest.TestCase):
    def test_end_to_end_cache_429_backoff_and_reproducibility(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            paths = write_fixture_sources(root)
            cache = root / "cache.sqlite3"
            out_one = root / "out1"
            out_two = root / "out2"
            state = MockState(expected_key=FAKE_KEY)
            state.fail_429_remaining = 2
            with MockServer(state) as server:
                started = time.monotonic()
                first = run_cli(
                    base_args(paths, cache, out_one, server.url),
                    env={"NVIDIA_API_KEY": FAKE_KEY},
                )
                elapsed = time.monotonic() - started
                self.assertEqual(first.returncode, 0, first.stderr)
                self.assertIn("retrying embedding batch", first.stderr)
                self.assertGreaterEqual(elapsed, 0.05)
                self.assertGreaterEqual(state.requests, 4)
                stats = json.loads((out_one / "run_stats.json").read_text())
                self.assertEqual(stats["retries_429"], 2)
                self.assertGreater(stats["embedded"], 0)

                # Every output and the cache are free of the key; the cache holds no raw text.
                for path in (
                    out_one / "manifest.json",
                    out_one / "matches.json",
                    out_one / "candidates.jsonl",
                    out_one / "run_stats.json",
                ):
                    self.assertNotIn(FAKE_KEY, path.read_text())
                cache_bytes = cache.read_bytes()
                self.assertNotIn(FAKE_KEY.encode(), cache_bytes)
                self.assertNotIn(b"Acme Properties LLC", cache_bytes)
                self.assertNotIn(FAKE_KEY, first.stdout + first.stderr)

                matches = json.loads((out_one / "matches.json").read_text())
                self.assertGreater(matches["counts"]["candidate_pairs"], 0)
                self.assertGreater(matches["counts"]["matches"], 0)
                pairs = {
                    (item["a"]["name"] or item["a"]["address"], item["b"]["name"] or item["b"]["address"])
                    for item in matches["matches"]
                }
                self.assertTrue(
                    any(
                        ("Acme Properties LLC" in left and "Acme Property LLC" in right)
                        or ("Acme Properties LLC" in right and "Acme Property LLC" in left)
                        for left, right in pairs
                    ),
                    pairs,
                )

                requests_before = state.requests
                second = run_cli(
                    base_args(paths, cache, out_two, server.url),
                    env={"NVIDIA_API_KEY": FAKE_KEY},
                )
                self.assertEqual(second.returncode, 0, second.stderr)
                self.assertEqual(state.requests, requests_before)
                stats_two = json.loads((out_two / "run_stats.json").read_text())
                self.assertEqual(stats_two["embedded"], 0)
                self.assertEqual(stats_two["http_batches"], 0)
                self.assertEqual((out_one / "matches.json").read_bytes(), (out_two / "matches.json").read_bytes())
                self.assertEqual((out_one / "manifest.json").read_bytes(), (out_two / "manifest.json").read_bytes())

    def test_permanent_error_fails_fast_and_redacts_key(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            paths = write_fixture_sources(root)
            state = MockState()
            state.fail_status = 404
            state.fail_detail = f"Not found for account; received {FAKE_KEY}"
            with MockServer(state) as server:
                result = run_cli(
                    base_args(paths, root / "cache.sqlite3", root / "out", server.url),
                    env={"NVIDIA_API_KEY": FAKE_KEY},
                )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("HTTP 404", result.stderr)
            self.assertIn("[REDACTED]", result.stderr)
            self.assertNotIn(FAKE_KEY, result.stderr + result.stdout)
            self.assertEqual(state.requests, 1)

    def test_missing_key_is_a_clear_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            paths = write_fixture_sources(root)
            state = MockState()
            with MockServer(state) as server:
                result = run_cli(base_args(paths, root / "cache.sqlite3", root / "out", server.url))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("NVIDIA_API_KEY is not set", result.stderr)
            self.assertEqual(state.requests, 0)

    def test_dry_run_needs_no_key_and_reads_optional_state_entities(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            paths = write_fixture_sources(root)
            result = run_cli(
                [
                    sys.executable,
                    str(SCRIPT),
                    "--dry-run",
                    "--ny-csv",
                    str(paths["ny"]),
                    "--court-csv",
                    str(paths["court"]),
                    "--chicago-csv",
                    str(paths["chicago"]),
                    "--state-entity-file",
                    str(paths["state"]),
                ]
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            summary = json.loads(result.stdout)
            self.assertEqual(summary["records"], 4 + 4 + 3 + 2)
            ids = {entry["id"] for entry in summary["sources"]}
            self.assertIn("state-entity:state-entities", ids)
            self.assertGreater(summary["unique_names"], 0)
            self.assertGreater(summary["unique_addresses"], 0)

    def test_retry_after_parsing(self) -> None:
        self.assertEqual(nim_match._parse_retry_after("3"), 3.0)
        self.assertEqual(nim_match._parse_retry_after("0.5"), 0.5)
        self.assertIsNone(nim_match._parse_retry_after("Wed, 21 Oct 2015 07:28:00 GMT"))
        self.assertIsNone(nim_match._parse_retry_after("-1"))
        self.assertIsNone(nim_match._parse_retry_after(None))

    @unittest.skipUnless(
        (Path("/srv/warehouse/datasets/recordseal") / nim_match.NY_SLICE).is_file(),
        "staged warehouse slice not present",
    )
    def test_staged_slices_dry_run(self) -> None:
        result = run_cli(
            [
                sys.executable,
                str(SCRIPT),
                "--dry-run",
                "--limit-per-source",
                "25",
            ]
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        summary = json.loads(result.stdout)
        self.assertGreaterEqual(summary["records"], 75)
        for entry in summary["sources"]:
            self.assertTrue(entry["staged_manifest_verified"], entry)

    @unittest.skipUnless(
        (Path("/srv/warehouse/datasets/recordseal") / nim_match.NY_SLICE).is_file(),
        "staged warehouse slice not present",
    )
    def test_staged_slices_end_to_end_with_mock_nim(self) -> None:
        """Full embed -> block -> score -> cache -> rerun path on real staged slices."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            state_entities = root / "state-entities.jsonl"
            state_entities.write_text(
                json.dumps(
                    {
                        "entity_id": "NY-S1",
                        "entity_name": "CTHoffman L.P.",
                        "address": "2B Charles Blvd, Albany, Albany, NY, 12203",
                    }
                )
                + "\n",
                encoding="utf-8",
            )
            cache = root / "cache.sqlite3"
            out_one = root / "out1"
            out_two = root / "out2"
            state = MockState(expected_key=FAKE_KEY)
            args = [
                sys.executable,
                str(SCRIPT),
                "--limit-per-source",
                "25",
                "--state-entity-file",
                str(state_entities),
                "--batch-size",
                "64",
                "--max-retries",
                "2",
                "--retry-base-delay",
                "0.01",
                "--max-delay",
                "0.02",
                "--lsh-bands",
                "8",
                "--lsh-band-width",
                "8",
                "--block-threshold",
                "0.5",
                "--match-threshold",
                "0.6",
            ]
            with MockServer(state) as server:
                first = run_cli(
                    args
                    + [
                        "--endpoint",
                        server.url,
                        "--cache",
                        str(cache),
                        "--out",
                        str(out_one),
                    ],
                    env={"NVIDIA_API_KEY": FAKE_KEY},
                )
                self.assertEqual(first.returncode, 0, first.stderr)
                self.assertGreater(state.requests, 0)
                manifest_one = json.loads((out_one / "manifest.json").read_text())
                self.assertEqual(
                    [entry["id"] for entry in manifest_one["sources"]],
                    [
                        "ny-assessment",
                        "courtlistener-dockets",
                        "chicago-traffic-crashes",
                        "state-entity:state-entities",
                    ],
                )
                for entry in manifest_one["sources"][:3]:
                    self.assertTrue(entry["staged_manifest_verified"], entry)
                self.assertGreater(manifest_one["counts"]["unique_names"], 0)
                self.assertGreater(manifest_one["counts"]["unique_addresses"], 0)
                self.assertGreater(manifest_one["counts"]["candidate_pairs"], 0)
                self.assertGreater(manifest_one["counts"]["matches"], 0)
                matches = json.loads((out_one / "matches.json").read_text())
                pairs = {
                    (item["a"]["source"], item["a"]["name"], item["b"]["source"], item["b"]["name"])
                    for item in matches["matches"]
                }
                self.assertTrue(
                    any(
                        {left_src, right_src}
                        == {"state-entity:state-entities", "ny-assessment"}
                        and any("CTHoffman" in name for name in (left_name, right_name))
                        for left_src, left_name, right_src, right_name in pairs
                    ),
                    pairs,
                )
                requests_before = state.requests
                second = run_cli(
                    args
                    + [
                        "--endpoint",
                        server.url,
                        "--cache",
                        str(cache),
                        "--out",
                        str(out_two),
                    ],
                    env={"NVIDIA_API_KEY": FAKE_KEY},
                )
                self.assertEqual(second.returncode, 0, second.stderr)
                self.assertEqual(state.requests, requests_before)
                stats_two = json.loads((out_two / "run_stats.json").read_text())
                self.assertEqual(stats_two["embedded"], 0)
                self.assertEqual(stats_two["http_batches"], 0)
                self.assertEqual(
                    (out_one / "manifest.json").read_bytes(),
                    (out_two / "manifest.json").read_bytes(),
                )
                self.assertEqual(
                    (out_one / "matches.json").read_bytes(),
                    (out_two / "matches.json").read_bytes(),
                )
                for path in (
                    out_one / "manifest.json",
                    out_one / "matches.json",
                    out_one / "candidates.jsonl",
                    out_one / "run_stats.json",
                ):
                    self.assertNotIn(FAKE_KEY, path.read_text())
                self.assertNotIn(FAKE_KEY, first.stdout + first.stderr)
                self.assertNotIn(FAKE_KEY.encode(), cache.read_bytes())


if __name__ == "__main__":
    unittest.main(verbosity=2)

/**
 * #745: one writer for every snapshot, and the partial rule proven both ways.
 *
 *   node --test scripts/provenance.test.mjs
 *
 * The three cases the row turns on:
 *   1. a short capture throws and **writes nothing**;
 *   2. `allowPartial` with a reason writes it, `complete: false`, and the reason in the file;
 *   3. a re-derived artefact round-trips byte-identically through the writer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

import {
  PartialSnapshotError,
  renderProvenArtefact,
  renderSnapshot,
  SNAPSHOT_SCHEMA,
  writeProvenArtefact,
  writeSnapshot,
} from "./lib/provenance.mjs";
import { readProvenSnapshot, UnprovenSnapshotError } from "./lib/snapshot-proof.mjs";
import { derivePagePriceIndex } from "./lib/page-path-liveness.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "provenance-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

let sequence = 0;
const nextPath = () => join(dir, `snapshot-${++sequence}.json`);
const rows = [{ host: "a.example.test" }, { host: "b.example.test" }];

test("a matched write stores the #742 envelope and reads back", () => {
  const path = nextPath();
  writeSnapshot({ path, at: "2026-12-05", source: "https://example.test/providers", sourceTotal: 2, fetched: 2, rows });
  const stored = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(stored.schema, SNAPSHOT_SCHEMA);
  assert.equal(stored.sourceTotal, 2);
  assert.equal(stored.fetched, 2);
  assert.equal(stored.complete, true);
  assert.equal(stored.reason, undefined);
  assert.deepEqual(readProvenSnapshot(path).rows, rows);
});

test("a short capture is refused and writes no file", () => {
  const path = nextPath();
  assert.throws(
    () => writeSnapshot({ path, at: "2026-12-05", source: "https://example.test/providers", sourceTotal: 5, fetched: 2, rows }),
    (error) => {
      assert.ok(error instanceof PartialSnapshotError);
      assert.ok(error instanceof UnprovenSnapshotError);
      assert.match(error.message, /fetched 2 of 5/);
      return true;
    },
  );
  assert.equal(existsSync(path), false, "a refused write must not leave a file behind");
});

test("allowPartial without a reason is still refused", () => {
  const path = nextPath();
  assert.throws(
    () => writeSnapshot({ path, at: "2026-12-05", source: "s", sourceTotal: 5, fetched: 2, rows, allowPartial: true }),
    (error) => error instanceof PartialSnapshotError && /needs a reason/.test(error.message),
  );
  assert.equal(existsSync(path), false);
});

test("allowPartial with a reason records complete:false and the reason", () => {
  const path = nextPath();
  const reason = "the upstream page stopped at page 2 of 5 and the short capture is kept for review";
  writeSnapshot({ path, at: "2026-12-05", source: "s", sourceTotal: 5, fetched: 2, rows, allowPartial: true, reason });
  const stored = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(stored.complete, false);
  assert.equal(stored.fetched, 2);
  assert.equal(stored.sourceTotal, 5);
  assert.equal(stored.reason, reason);
  // The reader must still refuse it — the writer recording the truth does not make it whole.
  assert.throws(() => readProvenSnapshot(path), /fetched 2 != sourceTotal 5/);
});

test("a re-derived artefact round-trips byte-identically through the writer", () => {
  const sample = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/r133-page-sample.json"), "utf8"));
  const derived = derivePagePriceIndex(sample);
  const proof = {
    at: sample.sampledOn,
    sourceTotal: sample.rows.length,
    fetched: sample.rows.filter((row) => row.probe).length,
  };
  const path = nextPath();
  writeProvenArtefact({ path, payload: derived, ...proof, label: "test-page-path-liveness" });
  const first = readFileSync(path, "utf8");
  const second = renderProvenArtefact({ payload: derived, ...proof, label: "test-page-path-liveness" });
  assert.equal(first, second);
  const parsed = JSON.parse(first);
  assert.equal(parsed.complete, true);
  assert.equal(parsed.at, "2026-12-05");
  assert.equal(parsed.sourceTotal, 80);
  assert.equal(parsed.rows.length, 80);
  // Rendering is a pure function of the payload and proof — no clock, no reordering.
  assert.equal(renderSnapshot({ at: "2026-12-05", source: "s", sourceTotal: 1, fetched: 1, rows: [] }), renderSnapshot({ at: "2026-12-05", source: "s", sourceTotal: 1, fetched: 1, rows: [] }));
});

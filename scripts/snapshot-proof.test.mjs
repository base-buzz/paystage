/**
 * #742's proof: a proven snapshot reads, and every unproven shape is refused with a named error.
 *
 *   node --test scripts/snapshot-proof.test.mjs
 *
 * The last case is the one the row turns on: **the count outranks the flag**. A file that says
 * `complete: true` while holding fewer rows than its own `sourceTotal` is the 2026-12-01 partial
 * read with a reassuring word stapled on it, so the reader must reject it on the count alone.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { UnprovenSnapshotError, readProvenSnapshot, withProof } from "./lib/snapshot-proof.mjs";

const dir = mkdtempSync(join(tmpdir(), "snapshot-proof-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

let sequence = 0;
function snapshot(body) {
  const path = join(dir, `snapshot-${++sequence}.json`);
  writeFileSync(path, JSON.stringify(body, null, 2));
  return path;
}

const proven = {
  at: "2026-12-03",
  sourceTotal: 5073,
  fetched: 5073,
  complete: true,
  rows: [{ host: "a.example.test" }, { host: "b.example.test" }],
};

test("a proven snapshot reads", () => {
  const path = snapshot(proven);
  const read = readProvenSnapshot(path);
  assert.equal(read.sourceTotal, 5073);
  assert.equal(read.fetched, 5073);
  assert.equal(read.complete, true);
  assert.equal(read.rows.length, 2);
});

test("a snapshot missing a proof field throws UnprovenSnapshotError naming it", () => {
  const { sourceTotal, ...withoutTotal } = proven;
  assert.equal(sourceTotal, 5073);
  const path = snapshot(withoutTotal);
  assert.throws(
    () => readProvenSnapshot(path),
    (error) => {
      assert.ok(error instanceof UnprovenSnapshotError);
      assert.equal(error.name, "UnprovenSnapshotError");
      assert.equal(error.field, "sourceTotal");
      assert.match(error.message, /missing "sourceTotal"/);
      return true;
    },
  );
});

test("a snapshot that says complete:false throws", () => {
  const path = snapshot({ ...proven, complete: false });
  assert.throws(
    () => readProvenSnapshot(path),
    (error) => error instanceof UnprovenSnapshotError && /complete is false \(fetched 5073 of 5073\)/.test(error.message),
  );
});

test("fetched < sourceTotal is refused even when complete claims true — the count outranks the flag", () => {
  const path = snapshot({ ...proven, fetched: 4948, complete: true });
  assert.throws(
    () => readProvenSnapshot(path),
    (error) => {
      assert.ok(error instanceof UnprovenSnapshotError);
      assert.equal(error.field, "fetched");
      assert.match(error.message, /fetched 4948 != sourceTotal 5073/);
      assert.match(error.message, /the count outranks the complete flag/);
      return true;
    },
  );
});

test("withProof derives complete from the counts and cannot emit a false true", () => {
  const whole = withProof({ at: "2026-12-03", sourceTotal: 2, fetched: 2, rows: proven.rows });
  assert.deepEqual(whole, { at: "2026-12-03", sourceTotal: 2, fetched: 2, complete: true, rows: proven.rows });

  const short = withProof({ at: "2026-12-03", sourceTotal: 5, fetched: 2, rows: proven.rows });
  assert.equal(short.complete, false);
  assert.equal(short.fetched, 2);
});

test("withProof defaults fetched to rows.length and refuses an invalid envelope", () => {
  const built = withProof({ at: "2026-12-03", sourceTotal: 2, rows: proven.rows });
  assert.equal(built.fetched, 2);
  assert.throws(() => withProof({ at: "2026-12-03", rows: proven.rows }), UnprovenSnapshotError);
  assert.throws(() => withProof({ at: "not a date", sourceTotal: 2, rows: [] }), /"at" is not a usable date/);
  assert.throws(() => withProof({ at: "2026-12-03", sourceTotal: 2, rows: "nope" }), TypeError);
});

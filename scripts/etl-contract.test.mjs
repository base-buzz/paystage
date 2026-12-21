/**
 * #669 — offline tests for the ETL contract.
 *
 * The row's three claims are exercised on fixtures: `snapshot_id` is derived from the snapshot's
 * hash and date (and a record without one is refused), the derived table rebuilds to the same bytes
 * twice, and a write to an existing snapshot path is refused with the original bytes intact.
 *
 * Run with `node --test scripts/etl-contract.test.mjs` (wired into `ci-local`). No network.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  MissingSnapshotIdError,
  SnapshotExistsError,
  assertServedRecord,
  buildServedTable,
  rebuildProblems,
  rebuildServedTable,
  renderDiffFile,
  renderProjection,
  renderServedTable,
  servedRecord,
  servedSnapshotId,
  snapshotDateFromId,
  writeImmutableSnapshot,
} from "./lib/etl-contract.mjs";
import { buildManifest, canonicalize, diffSnapshots, hashRows } from "./lib/socrata-snapshots.mjs";

const KEY = "id";
const SLUG = "demo-portal";

function snapshot(date, rows) {
  const canonicalRows = rows.map(canonicalize);
  return {
    schemaVersion: 1,
    snapshotId: `${SLUG}@${date}`,
    dataset: SLUG,
    domain: "data.example.gov",
    resourceId: "abcd-1234",
    keyField: KEY,
    capturedAt: `${date}T06:00:00.000Z`,
    sourceRowCount: canonicalRows.length,
    capturedRows: canonicalRows.length,
    cap: 250,
    apiUrl: "https://data.example.gov/resource/abcd-1234.json?$order=id&$limit=250",
    contentHash: hashRows(canonicalRows),
    rows: canonicalRows,
  };
}

function entry(doc, diff) {
  return {
    snapshotId: doc.snapshotId,
    date: snapshotDateFromId(doc.snapshotId),
    capturedAt: doc.capturedAt,
    file: `docs/state/socrata/${SLUG}/${snapshotDateFromId(doc.snapshotId)}.json`,
    contentHash: doc.contentHash,
    capturedRows: doc.capturedRows,
    sourceRowCount: doc.sourceRowCount,
    rowsUpdatedAt: null,
    diff,
  };
}

function fixture({ withSecond = false } = {}) {
  const first = snapshot("2026-11-26", [
    { id: "1", name: "alpha", amount: 10 },
    { id: "2", name: "bravo", amount: 20 },
  ]);
  const second = snapshot("2026-12-03", [
    { id: "1", name: "alpha", amount: 10 },
    { id: "2", name: "bravo", amount: 25 },
  ]);
  const docs = new Map([[first.snapshotId, first]]);
  const snapshots = [entry(first, { status: "baseline", base: null, file: null, added: 0, removed: 0, changed: 0 })];
  const diffBytes = new Map();
  if (withSecond) {
    docs.set(second.snapshotId, second);
    const computed = diffSnapshots(first, second);
    snapshots.push(
      entry(second, {
        status: "computed",
        base: first.snapshotId,
        file: `docs/state/socrata/${SLUG}/2026-12-03.diff.json`,
        added: computed.counts.added,
        removed: computed.counts.removed,
        changed: computed.counts.changed,
      }),
    );
    diffBytes.set(second.snapshotId, renderDiffFile(SLUG, computed));
  }
  const manifest = buildManifest({
    datasets: [
      {
        slug: SLUG,
        name: "Demo",
        domain: "data.example.gov",
        resourceId: "abcd-1234",
        keyField: KEY,
        licence: {
          licenseId: "PUBLIC_DOMAIN",
          admitted: true,
          report: null,
          reason: null,
          source: "data.texas.gov Socrata licenseId",
          published: true,
          name: "Public Domain",
          termsLink: null,
          note: null,
        },
        sourceRowCount: 2,
        sourceRowCountAt: first.capturedAt,
        rowsUpdatedAt: null,
        apiUrl: first.apiUrl,
        cap: 250,
        snapshots,
      },
    ],
    generatedAt: "2026-12-03T00:00:00.000Z",
  });
  return { manifest, docs, diffBytes };
}

test("snapshot_id is derived from the content hash and the date, not copied from a neighbour", () => {
  const a = servedSnapshotId({ slug: SLUG, date: "2026-12-03", contentHash: `sha256:${"a".repeat(64)}` });
  const b = servedSnapshotId({ slug: SLUG, date: "2026-12-03", contentHash: `sha256:${"b".repeat(64)}` });
  assert.equal(a, `${SLUG}@2026-12-03#sha256:${"a".repeat(64)}`);
  assert.notEqual(a, b);
  assert.throws(() => servedSnapshotId({ slug: SLUG, date: "not-a-date", contentHash: `sha256:${"a".repeat(64)}` }), /bad snapshot date/);
  assert.throws(() => servedSnapshotId({ slug: SLUG, date: "2026-12-03", contentHash: "abc" }), /bad content hash/);
});

test("every served record carries the snapshot_id that proves it, and the row values", () => {
  const { manifest, docs } = fixture({ withSecond: true });
  const table = buildServedTable(manifest, docs);
  assert.equal(table.records.length, 4);
  for (const record of table.records) {
    assertServedRecord(record);
    assert.match(record.snapshot_id, /^demo-portal@2026-\d{2}-\d{2}#sha256:[0-9a-f]{64}$/);
    assert.equal(record.snapshot_id, `${record.dataset}@${record.snapshot_date}#${record.content_hash}`);
    assert.equal(record.values.id, record.key);
  }
  const second = table.records.find((record) => record.snapshot_date === "2026-12-03" && record.key === "2");
  assert.equal(second?.values.amount, 25);
});

test("a record with no snapshot_id, or one naming a different hash, is refused", () => {
  const doc = snapshot("2026-12-03", [{ id: "1", name: "alpha" }]);
  const record = servedRecord(doc, doc.rows[0]);
  assertServedRecord(record);

  const stripped = structuredClone(record);
  delete stripped.snapshot_id;
  assert.throws(() => assertServedRecord(stripped), MissingSnapshotIdError);

  const blank = structuredClone(record);
  blank.snapshot_id = "   ";
  assert.throws(() => assertServedRecord(blank), MissingSnapshotIdError);

  const wrong = structuredClone(record);
  wrong.snapshot_id = `${SLUG}@2026-12-03#sha256:${"0".repeat(64)}`;
  assert.throws(() => assertServedRecord(wrong), MissingSnapshotIdError);
});

test("the derived table rebuilds byte-identically twice, and a tampered snapshot is refused", () => {
  const { manifest, docs } = fixture({ withSecond: true });
  const first = rebuildServedTable(manifest, docs);
  const second = rebuildServedTable(manifest, docs);
  assert.equal(first.bytes, second.bytes);
  assert.equal(first.identicalTwice, true);
  assert.equal(renderServedTable(first.table), first.bytes);

  const tampered = new Map(docs);
  const doc = structuredClone(tampered.get(`${SLUG}@2026-12-03`));
  doc.rows[0].name = "changed after capture";
  tampered.set(doc.snapshotId, doc);
  assert.throws(() => rebuildServedTable(manifest, tampered), /rows do not hash to its contentHash/);
});

test("the rebuild check accepts identical committed bytes and catches stale records or projection", () => {
  const { manifest, docs, diffBytes } = fixture({ withSecond: true });
  const rebuilt = rebuildServedTable(manifest, docs);
  const projectionBytes = renderProjection(manifest);
  assert.deepEqual(rebuildProblems({ manifest, docs, recordsBytes: rebuilt.bytes, projectionBytes, diffBytes }), []);

  const staleRecords = rebuildProblems({ manifest, docs, recordsBytes: `${rebuilt.bytes} `, projectionBytes, diffBytes });
  assert.ok(staleRecords.some((problem) => /records.*byte-identically/.test(problem)) || staleRecords.some((problem) => /does not re-derive byte-identically/.test(problem)));

  const staleProjection = rebuildProblems({ manifest, docs, recordsBytes: rebuilt.bytes, projectionBytes: `${projectionBytes} `, diffBytes });
  assert.ok(staleProjection.some((problem) => /projection does not re-derive/.test(problem)));

  const staleDiff = new Map(diffBytes);
  const second = `${SLUG}@2026-12-03`;
  staleDiff.set(second, `${diffBytes.get(second)} `);
  const staleDiffs = rebuildProblems({ manifest, docs, recordsBytes: rebuilt.bytes, projectionBytes, diffBytes: staleDiff });
  assert.ok(staleDiffs.some((problem) => /diff does not re-derive byte-identically/.test(problem)));
});

test("a write to a snapshot path that already exists is refused and the original bytes survive", () => {
  const dir = mkdtempSync(join(tmpdir(), "etl-contract-test-"));
  try {
    const path = join(dir, "2026-12-03.json");
    const first = { snapshotId: `${SLUG}@2026-12-03`, contentHash: `sha256:${"a".repeat(64)}`, rows: [{ id: "1" }] };
    writeImmutableSnapshot(path, first);
    const bytes = readFileSync(path, "utf8");

    assert.throws(
      () => writeImmutableSnapshot(path, { ...first, contentHash: `sha256:${"b".repeat(64)}` }),
      SnapshotExistsError,
    );
    assert.equal(readFileSync(path, "utf8"), bytes);
    assert.equal(JSON.parse(bytes).contentHash, first.contentHash);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

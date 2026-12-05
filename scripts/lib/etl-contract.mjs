/**
 * #669 — the ETL contract: the raw snapshot is immutable and dated, the records are rebuildable from
 * it, and every served record carries a `snapshot_id` derived from the snapshot's sha256 and its date.
 *
 * The rule the row exists to enforce:
 *
 *   raw snapshot (dated, hashed, never rewritten)
 *        └─ transform ──▶ served records + projection + diffs
 *                              must re-derive byte-identically, twice
 *
 * Three things live here and nowhere else:
 *   - `servedSnapshotId()` — the one definition of what `snapshot_id` means. It is
 *     `<slug>@<date>#<contentHash>`, so a disputed value resolves to a file with a hash *and* a date,
 *     and the id cannot be copied from a neighbouring capture.
 *   - `buildServedTable()` / `rebuildServedTable()` — the transform. It is pure and ordered, so two
 *     rebuilds from the same bytes produce the same bytes; `rebuildProblems()` is the check the CI
 *     gate runs against the committed projection.
 *   - `writeImmutableSnapshot()` — the writer. A path that already exists is refused, not
 *     overwritten; the exclusive-create flag is what makes the refusal race-free rather than a
 *     read-then-write that another process can slip through.
 *
 * No network, no clock, no ambient state: the rebuild is a function of the committed files alone.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import {
  SNAPSHOT_ROW_CAP,
  canonicalJson,
  diffSnapshots,
  hashRows,
  projectManifest,
  snapshotPath,
} from "./socrata-snapshots.mjs";

/** The derived table the record endpoint reads. Generated, never hand-written. */
export const RECORDS_PATH = "apps/console/src/lib/socrata-records.generated.json";

/** `slug@YYYY-MM-DD#sha256:<64 hex>` — date and hash, both load-bearing. */
export const SERVED_SNAPSHOT_ID_PATTERN = /^[a-z0-9][a-z0-9-]*@\d{4}-\d{2}-\d{2}#sha256:[0-9a-f]{64}$/;

/** Thrown when a served record has no usable `snapshot_id`. The guard must go red on this. */
export class MissingSnapshotIdError extends Error {
  constructor(message) {
    super(message);
    this.name = "MissingSnapshotIdError";
    this.code = "MISSING_SNAPSHOT_ID";
  }
}

/** Thrown when a write would land on a snapshot path that already exists. */
export class SnapshotExistsError extends Error {
  constructor(path) {
    super(`refusing to write ${path}: the snapshot path already exists and a raw snapshot is immutable`);
    this.name = "SnapshotExistsError";
    this.code = "EEXIST";
    this.path = path;
  }
}

const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isHash = (value) => typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value);

/** The date half of the stored manifest id (`<slug>@<date>`). */
export function snapshotDateFromId(snapshotId) {
  if (typeof snapshotId !== "string") throw new TypeError("snapshotId must be a string");
  const at = snapshotId.lastIndexOf("@");
  const date = at === -1 ? "" : snapshotId.slice(at + 1);
  if (!isDate(date)) throw new TypeError(`snapshotId ${JSON.stringify(snapshotId)} carries no YYYY-MM-DD date`);
  return date;
}

/** The id a served record carries: derived from the snapshot's content hash **and** its date. */
export function servedSnapshotId({ slug, date, contentHash }) {
  if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new TypeError(`bad dataset slug: ${String(slug)}`);
  if (!isDate(date)) throw new TypeError(`bad snapshot date: ${String(date)}`);
  if (!isHash(contentHash)) throw new TypeError(`bad content hash: ${String(contentHash)}`);
  return `${slug}@${date}#${contentHash}`;
}

/**
 * Fail closed on a served record. A record without a valid `snapshot_id` — or one whose id does not
 * carry the record's own hash and date — is not served provenance and must not be published.
 */
export function assertServedRecord(record) {
  if (!record || typeof record !== "object") throw new MissingSnapshotIdError("served record is not an object");
  const id = record.snapshot_id;
  if (typeof id !== "string" || id.trim() === "") {
    throw new MissingSnapshotIdError(`served record ${JSON.stringify(record.key ?? null)} has no snapshot_id`);
  }
  if (!SERVED_SNAPSHOT_ID_PATTERN.test(id)) {
    throw new MissingSnapshotIdError(`served record ${JSON.stringify(record.key ?? null)} has a malformed snapshot_id: ${id}`);
  }
  if (!isHash(record.content_hash)) {
    throw new MissingSnapshotIdError(`served record ${JSON.stringify(record.key ?? null)} has no content_hash`);
  }
  const expected = `${record.dataset}@${record.snapshot_date}#${record.content_hash}`;
  if (id !== expected) {
    throw new MissingSnapshotIdError(
      `served record ${JSON.stringify(record.key ?? null)} carries ${id}, which does not match ${expected}`,
    );
  }
  return true;
}

/** One served record: the row plus the snapshot that proves it. */
export function servedRecord(doc, row) {
  if (!doc || typeof doc !== "object") throw new TypeError("servedRecord needs a snapshot document");
  if (!Array.isArray(doc.rows)) throw new TypeError("servedRecord needs a snapshot with rows");
  const date = snapshotDateFromId(doc.snapshotId);
  const key = row?.[doc.keyField] === undefined || row?.[doc.keyField] === null ? "" : String(row[doc.keyField]);
  if (key === "") throw new TypeError(`servedRecord: a ${doc.dataset} row has no ${doc.keyField}`);
  const record = {
    dataset: doc.dataset,
    key,
    snapshot_id: servedSnapshotId({ slug: doc.dataset, date, contentHash: doc.contentHash }),
    snapshot_date: date,
    content_hash: doc.contentHash,
    snapshot_file: snapshotPath(doc.dataset, date),
    values: row,
  };
  assertServedRecord(record);
  return record;
}

/**
 * The derived table, in a fixed order: manifest dataset order, capture date ascending, row order as
 * captured. No clock and no map iteration, so two calls are byte-identical.
 */
export function buildServedTable(manifest, docs) {
  const records = [];
  for (const dataset of manifest.datasets ?? []) {
    const snapshots = [...(dataset.snapshots ?? [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const snapshot of snapshots) {
      const doc = docs.get(snapshot.snapshotId);
      if (!doc) throw new Error(`served table: snapshot ${snapshot.snapshotId} was not supplied`);
      const integrity = hashRows(doc.rows);
      if (integrity !== doc.contentHash) throw new Error(`served table: ${snapshot.snapshotId} rows do not hash to its contentHash`);
      if (doc.contentHash !== snapshot.contentHash) throw new Error(`served table: ${snapshot.snapshotId} file hash differs from the manifest`);
      for (const row of doc.rows) records.push(servedRecord(doc, row));
    }
  }
  return {
    schemaVersion: 1,
    generatedAt: manifest.generatedAt ?? null,
    source: "docs/state/socrata-snapshots.json",
    cap: manifest.cap ?? SNAPSHOT_ROW_CAP,
    records,
  };
}

/** Render the table exactly as it is committed. Byte identity is the contract, not deep equality. */
export function renderServedTable(table) {
  return `${JSON.stringify(table, null, 2)}\n`;
}

/** Build the table twice and refuse to proceed unless both renders are the same bytes. */
export function rebuildServedTable(manifest, docs) {
  const first = renderServedTable(buildServedTable(manifest, docs));
  const second = renderServedTable(buildServedTable(manifest, docs));
  if (first !== second) throw new Error("served table is not deterministic: two rebuilds from the same snapshots differ");
  return { bytes: first, table: JSON.parse(first), identicalTwice: true };
}

/** The projection bytes, defined once so the writer and the guard cannot disagree. */
export function renderProjection(manifest) {
  return `${JSON.stringify(projectManifest(manifest), null, 2)}\n`;
}

/** The diff-file bytes, defined once so the writer and the guard cannot disagree. */
export function renderDiffFile(dataset, computed) {
  return `${JSON.stringify({
    schemaVersion: 1,
    dataset,
    keyField: computed.keyField,
    from: computed.from,
    to: computed.to,
    counts: computed.counts,
    added: computed.added,
    removed: computed.removed,
    changed: computed.changed,
  })}\n`;
}

/**
 * The rebuild check. Given the committed snapshots, the committed derived artefacts must re-derive
 * byte-identically — otherwise the raw file is not the source of truth, whatever the schema says.
 *
 * `diffBytes` maps a snapshot id to the committed diff file's bytes.
 */
export function rebuildProblems({ manifest, docs, recordsBytes, projectionBytes, diffBytes = new Map() }) {
  const problems = [];

  let rebuilt;
  try {
    rebuilt = rebuildServedTable(manifest, docs);
  } catch (error) {
    return [`the served table does not rebuild from the raw snapshots: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (typeof recordsBytes !== "string") problems.push(`${RECORDS_PATH} is missing`);
  else if (rebuilt.bytes !== recordsBytes) problems.push(`${RECORDS_PATH} does not re-derive byte-identically from the snapshots`);

  for (const record of rebuilt.table.records) {
    try {
      assertServedRecord(record);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }
  const expectedRecords = (manifest.datasets ?? []).reduce(
    (sum, dataset) => sum + (dataset.snapshots ?? []).reduce((inner, snapshot) => inner + (snapshot.capturedRows ?? 0), 0),
    0,
  );
  if (rebuilt.table.records.length !== expectedRecords) {
    problems.push(`the served table holds ${rebuilt.table.records.length} records but the manifest captured ${expectedRecords}`);
  }

  const expectedProjection = renderProjection(manifest);
  if (typeof projectionBytes !== "string") problems.push("the page projection is missing");
  else if (projectionBytes !== expectedProjection) problems.push("the page projection does not re-derive byte-identically from the manifest");

  for (const dataset of manifest.datasets ?? []) {
    const snapshots = [...(dataset.snapshots ?? [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (let index = 1; index < snapshots.length; index += 1) {
      const beforeEntry = snapshots[index - 1];
      const afterEntry = snapshots[index];
      const before = docs.get(beforeEntry.snapshotId);
      const after = docs.get(afterEntry.snapshotId);
      if (!before || !after) {
        problems.push(`${afterEntry.snapshotId}: cannot rebuild the diff without both snapshots`);
        continue;
      }
      let expected;
      try {
        expected = renderDiffFile(dataset.slug, diffSnapshots(before, after));
      } catch (error) {
        problems.push(`${afterEntry.snapshotId}: the diff does not rebuild: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      const committed = diffBytes.get(afterEntry.snapshotId);
      if (typeof committed !== "string") problems.push(`${afterEntry.snapshotId}: the computed diff file is missing`);
      else if (committed !== expected) problems.push(`${afterEntry.snapshotId}: the diff does not re-derive byte-identically from its two snapshots`);
    }
  }

  return problems;
}

/**
 * Write a raw snapshot to a path that does not exist yet. The exclusive-create flag is the rule: a
 * second writer loses the race with `EEXIST` instead of silently replacing the first snapshot.
 */
export function writeImmutableSnapshot(path, doc) {
  if (typeof path !== "string" || path.trim() === "") throw new TypeError("writeImmutableSnapshot needs a path");
  if (!doc || typeof doc !== "object") throw new TypeError("writeImmutableSnapshot needs a snapshot document");
  mkdirSync(dirname(path), { recursive: true });
  const text = `${JSON.stringify(doc)}\n`;
  try {
    writeFileSync(path, text, { flag: "wx" });
  } catch (error) {
    if (error && error.code === "EEXIST") throw new SnapshotExistsError(path);
    throw error;
  }
  return text;
}

/** Canonical serialisation of the served table, for callers that hash it rather than write it. */
export function servedTableCanonicalJson(table) {
  return canonicalJson(table);
}

#!/usr/bin/env node
/**
 * #669 — the ETL-contract guard.
 *
 * The row's contract, enforced rather than described:
 *
 *   1. **Every served record carries `snapshot_id`**, derived from the snapshot's sha256 and date.
 *      The record endpoint refuses a record without one; this guard refuses to let the generated
 *      table publish one.
 *   2. **The derived rows rebuild byte-identically.** The committed records table, the page
 *      projection and every computed diff are re-derived from the raw snapshots and compared by
 *      bytes; the records table is built twice, so a non-deterministic transform is red too.
 *   3. **A raw snapshot path that already exists is refused**, not overwritten. Exercised here on a
 *      temporary directory, and the capture script's writer is checked by source.
 *
 * Offline and static. Exit 0 valid · 1 invalid · 2 a committed file is missing/unreadable.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  MissingSnapshotIdError,
  RECORDS_PATH,
  SERVED_SNAPSHOT_ID_PATTERN,
  SnapshotExistsError,
  assertServedRecord,
  rebuildProblems,
  writeImmutableSnapshot,
} from "../scripts/lib/etl-contract.mjs";
import { MANIFEST_PATH, PROJECTION_PATH } from "../scripts/lib/socrata-snapshots.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function readText(path, label) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`check-etl-contract: cannot read ${label} at ${path}: ${String(error).slice(0, 200)}`);
    process.exit(2);
  }
}

function readJson(path, label) {
  try {
    return JSON.parse(readText(path, label));
  } catch (error) {
    console.error(`check-etl-contract: cannot parse ${label} at ${path}: ${String(error).slice(0, 200)}`);
    process.exit(2);
  }
}

const manifest = readJson(join(ROOT, MANIFEST_PATH), MANIFEST_PATH);
const projectionText = existsSync(join(ROOT, PROJECTION_PATH)) ? readText(join(ROOT, PROJECTION_PATH), PROJECTION_PATH) : null;
const recordsText = existsSync(join(ROOT, RECORDS_PATH)) ? readText(join(ROOT, RECORDS_PATH), RECORDS_PATH) : null;
const records = recordsText ? JSON.parse(recordsText) : null;

/* 1 — the served table: every record has a usable, self-consistent snapshot_id. */
if (!records) {
  failures.push(`${RECORDS_PATH} is missing — run node bin/socrata-snapshot.mjs --records`);
} else if (!Array.isArray(records.records) || records.records.length === 0) {
  failures.push(`${RECORDS_PATH} holds no served records`);
} else {
  let counted = 0;
  for (const record of records.records) {
    counted += 1;
    try {
      assertServedRecord(record);
    } catch (error) {
      if (error instanceof MissingSnapshotIdError) failures.push(error.message);
      else failures.push(error instanceof Error ? error.message : String(error));
    }
    if (!record.snapshot_id?.startsWith(`${record.dataset}@${record.snapshot_date}#`)) {
      failures.push(`record ${record.dataset}/${record.key}: snapshot_id does not start with dataset@date#`);
    }
  }
  const expected = (manifest.datasets ?? []).reduce(
    (sum, dataset) => sum + (dataset.snapshots ?? []).reduce((inner, snapshot) => inner + (snapshot.capturedRows ?? 0), 0),
    0,
  );
  if (counted !== expected) failures.push(`the served table holds ${counted} records but the manifest captured ${expected}`);
}

/* 2 — the rebuild: bytes out of the raw snapshots must equal bytes committed, and twice. */
const docs = new Map();
const diffBytes = new Map();
for (const dataset of manifest.datasets ?? []) {
  for (const snapshot of dataset.snapshots ?? []) {
    const path = join(ROOT, snapshot.file);
    if (!existsSync(path)) {
      failures.push(`${snapshot.snapshotId}: raw snapshot file is missing at ${snapshot.file}`);
      continue;
    }
    docs.set(snapshot.snapshotId, readJson(path, snapshot.file));
    if (snapshot.diff?.file) {
      const diffPath = join(ROOT, snapshot.diff.file);
      if (existsSync(diffPath)) diffBytes.set(snapshot.snapshotId, readText(diffPath, snapshot.diff.file));
    }
  }
}
failures.push(...rebuildProblems({ manifest, docs, recordsBytes: recordsText, projectionBytes: projectionText, diffBytes }));

/* 3 — the immutability rule, exercised on a real filesystem path outside the repo. */
const dir = mkdtempSync(join(tmpdir(), "etl-immutable-"));
try {
  const path = join(dir, "snapshot.json");
  writeImmutableSnapshot(path, { snapshotId: "demo@2026-12-03", contentHash: "sha256:first", rows: [{ id: "1" }] });
  const first = readFileSync(path, "utf8");
  let refused = false;
  try {
    writeImmutableSnapshot(path, { snapshotId: "demo@2026-12-03", contentHash: "sha256:second", rows: [{ id: "2" }] });
  } catch (error) {
    refused = error instanceof SnapshotExistsError;
  }
  if (!refused) failures.push("the immutability rule stopped biting: a second write to an existing snapshot path was allowed");
  if (readFileSync(path, "utf8") !== first) failures.push("a refused write changed the existing snapshot's bytes");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

/* 4 — a served record with the id removed must fail, or the rule above is only decoration. */
if (records?.records?.[0]) {
  const stripped = structuredClone(records.records[0]);
  delete stripped.snapshot_id;
  let refused = false;
  try {
    assertServedRecord(stripped);
  } catch (error) {
    refused = error instanceof MissingSnapshotIdError;
  }
  if (!refused) failures.push("a served record with no snapshot_id was accepted");

  const wrong = structuredClone(records.records[0]);
  wrong.snapshot_id = `${wrong.dataset}@${wrong.snapshot_date}#sha256:${"0".repeat(64)}`;
  refused = false;
  try {
    assertServedRecord(wrong);
  } catch {
    refused = true;
  }
  if (!refused) failures.push("a served record whose snapshot_id does not carry its own hash was accepted");
}

/* 5 — the endpoint and the capture writer must use the module, not a local copy of the rule. */
const routePath = join(ROOT, "apps/console/src/app/api/history/record/route.ts");
if (!existsSync(routePath)) failures.push("the record endpoint apps/console/src/app/api/history/record/route.ts is missing");
else {
  const source = readFileSync(routePath, "utf8");
  for (const needle of ["snapshot_id", "assertServedRecord", "findServedRecord"]) {
    if (!source.includes(needle)) failures.push(`the record endpoint does not reference ${needle}`);
  }
}
const helperPath = join(ROOT, "apps/console/src/lib/served-record.ts");
if (!existsSync(helperPath)) failures.push("apps/console/src/lib/served-record.ts is missing");
else if (!readFileSync(helperPath, "utf8").includes(SERVED_SNAPSHOT_ID_PATTERN.source)) {
  failures.push("the TypeScript snapshot_id pattern has drifted from scripts/lib/etl-contract.mjs");
}
const fetcherPath = join(ROOT, "bin/socrata-snapshot.mjs");
if (!readFileSync(fetcherPath, "utf8").includes("writeImmutableSnapshot")) {
  failures.push("bin/socrata-snapshot.mjs does not write raw snapshots through writeImmutableSnapshot");
}

if (failures.length) {
  console.error(`check-etl-contract: ${failures.length} failure(s)`);
  for (const failure of failures.slice(0, 25)) console.error(`  - ${failure}`);
  process.exit(1);
}

const count = records.records.length;
const hashes = new Set(records.records.map((record) => record.snapshot_id));
console.log(
  `check-etl-contract: ${count} served records, ${hashes.size} snapshot_id(s), rebuild byte-identical twice, immutability refused, valid`,
);

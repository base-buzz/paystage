#!/usr/bin/env node
/**
 * Backfill the `upstream` field on the checked-seller directory snapshot (#1253).
 *
 * The committed evidence plan (`apps/console/src/lib/directory.upstream.json`) was assembled from each host's own
 * route-level catalogue on its `capturedOn` date: an upstream is recorded only where that catalogue explicitly names a
 * vendor or dataset for the route, otherwise the literal `unstated`. Nothing is inferred from a hostname or a path.
 *
 * This script applies the plan to `directory.generated.json`, recalculates the published `unstated` / `withUpstream`
 * counts, and records the backfill provenance beside the census provenance. It is idempotent:
 *
 *   node scripts/backfill-directory-upstream.mjs
 *
 * Run `node scripts/check-directory.mjs` afterwards; the gate refuses a row whose upstream is missing, blank, not in
 * the schema, or disagrees with the evidence plan or published counts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = join(ROOT, "apps/console/src/lib/directory.generated.json");
const EVIDENCE = join(ROOT, "apps/console/src/lib/directory.upstream.json");
const UNSTATED = "unstated";

const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
const evidence = JSON.parse(readFileSync(EVIDENCE, "utf8"));

if (!Array.isArray(evidence.rows)) throw new Error("evidence plan has no rows array");
if (evidence.rows.length !== snapshot.rows.length) {
  throw new Error(`evidence plan has ${evidence.rows.length} rows, snapshot has ${snapshot.rows.length}`);
}

const byResource = new Map();
for (const row of evidence.rows) {
  if (typeof row.resource !== "string" || row.resource === "") throw new Error("evidence row has no resource");
  if (typeof row.upstream !== "string" || row.upstream.trim() === "") {
    throw new Error(`evidence row ${row.resource} has no upstream`);
  }
  if (row.upstream !== UNSTATED && (typeof row.catalogUrl !== "string" || typeof row.quote !== "string" || row.quote.trim() === "")) {
    throw new Error(`evidence row ${row.resource} names an upstream without a catalogue quote`);
  }
  if (byResource.has(row.resource)) throw new Error(`duplicate evidence row for ${row.resource}`);
  byResource.set(row.resource, row);
}

const snapshotResources = new Set(snapshot.rows.map((row) => row.resource));
for (const resource of byResource.keys()) {
  if (!snapshotResources.has(resource)) throw new Error(`evidence row ${resource} is not in the snapshot`);
}

snapshot.rows = snapshot.rows.map((row) => {
  const evidenceRow = byResource.get(row.resource);
  if (!evidenceRow) throw new Error(`snapshot row ${row.resource} has no evidence entry`);
  if (evidenceRow.host !== row.host) throw new Error(`evidence host mismatch for ${row.resource}`);
  const { x402scan, ...rest } = row;
  return { ...rest, upstream: evidenceRow.upstream, x402scan };
});

const unstated = snapshot.rows.filter((row) => row.upstream === UNSTATED).length;
snapshot.counts = {
  ...snapshot.counts,
  withUpstream: snapshot.rows.length - unstated,
  unstated,
};
snapshot.source = {
  ...snapshot.source,
  upstream: {
    capturedOn: evidence.capturedOn,
    method: evidence.method,
    evidence: "apps/console/src/lib/directory.upstream.json",
  },
};

writeFileSync(SNAPSHOT, `${JSON.stringify(snapshot, null, 2)}\n`);
console.log(
  `backfill-directory-upstream: ${snapshot.rows.length} rows — ${snapshot.counts.withUpstream} with a named upstream, ${snapshot.counts.unstated} unstated (catalogues read ${evidence.capturedOn})`,
);

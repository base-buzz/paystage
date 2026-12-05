#!/usr/bin/env node
/**
 * Re-derive R125's per-field movement table from the four held observatory captures (#776).
 *
 * R125 compared four captures (2026-12-03 twice, 2026-12-04, 2026-12-05) and found that
 * `cheapestUsd` moved on 22 of 5,005 hosts while `checkedAt`, `uptime72h`, `live` and `lastCheck`
 * moved on none. That is the evidence behind #776's rule: `checkedAt` cannot date a price, because
 * the price updates while the date does not.
 *
 * The snapshots live in the ops tree (`/work/ops/docs/state/market-snapshots`), which a clean CI
 * checkout does not have. So `--check` always validates the committed artefact's own invariants and
 * re-derives it when the directory is present:
 *
 *   node scripts/gen-observatory-movement.mjs              # derive from the default ops directory
 *   node scripts/gen-observatory-movement.mjs --dir <dir>   # derive from another snapshot directory
 *   node scripts/gen-observatory-movement.mjs --check       # verify the committed copy
 *
 * Exit 0 written/in step · 1 out of step or an invariant failed · 2 an input is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/observatory-movement.generated.json");
const DEFAULT_DIR = "/work/ops/docs/state/market-snapshots";

/** The exact four captures R125 compared, in order. */
export const R125_CAPTURES = [
  { at: "2026-12-03", snapshot: "2026-12-03-65cf47ac8411b7f3.json.gz" },
  { at: "2026-12-03", snapshot: "2026-12-03-97f2c23c9924cdd0.json.gz" },
  { at: "2026-12-04", snapshot: "2026-12-04-d2139cbde74c37d2.json.gz" },
  { at: "2026-12-05", snapshot: "2026-12-05-041c1ec16198a169.json.gz" },
];

/** The fields R125 compared, in its table order. */
export const R125_FIELDS = [
  "income7dUsd",
  "transfers7d",
  "score",
  "payers7d",
  "cheapestUsd",
  "checkedAt",
  "uptime72h",
  "live",
  "lastCheck",
];

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const dirFlag = args.indexOf("--dir");
const directory = dirFlag >= 0 ? resolve(args[dirFlag + 1]) : DEFAULT_DIR;

const fail = (code, message) => {
  console.error(`observatory-movement: ${message}`);
  process.exit(code);
};

const readRows = (path) => {
  if (!existsSync(path)) fail(2, `no snapshot at ${path}`);
  try {
    const parsed = JSON.parse(gunzipSync(readFileSync(path)).toString("utf8"));
    const rows = Array.isArray(parsed) ? parsed : parsed?.providers ?? parsed?.listings;
    if (!Array.isArray(rows)) fail(2, `${path} carries no rows`);
    return rows;
  } catch (error) {
    if (error?.code === "ENOENT") fail(2, `no snapshot at ${path}`);
    fail(2, `${path} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
};

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function derive(snapshots) {
  const sets = snapshots.map((rows) => new Map(rows.map((row) => [row.host, row])));
  const hosts = [...sets[0].keys()].filter((host) => sets.every((map) => map.has(host)));
  const fields = {};
  for (const field of R125_FIELDS) {
    const comparable = hosts.filter((host) => sets.every((map) => map.get(host)[field] !== undefined && map.get(host)[field] !== null));
    const moved = comparable.filter((host) => new Set(sets.map((map) => JSON.stringify(map.get(host)[field]))).size > 1).length;
    fields[field] = { comparable: comparable.length, moved };
  }
  return { hostsInAllFour: hosts.length, fields };
}

/** Invariants the artefact must satisfy whether or not its snapshots are reachable. */
function verifyArtefact(record) {
  if (record?.schema !== "paystage-observatory-field-movement/v1") fail(1, "the committed artefact has the wrong schema");
  if (!Array.isArray(record.captures) || record.captures.length !== 4) fail(1, "the committed artefact does not name four captures");
  if (!Number.isInteger(record.hostsInAllFour) || record.hostsInAllFour <= 0) fail(1, "the committed artefact has no host population");
  const price = record.fields?.cheapestUsd;
  const checked = record.fields?.checkedAt;
  if (!price || price.moved <= 0) fail(1, "the committed artefact says cheapestUsd never moved — R125's finding is the opposite");
  if (!checked || checked.moved !== 0) fail(1, "the committed artefact says checkedAt moved — then it could date a price, and #776's premise is wrong");
  for (const field of ["uptime72h", "live"]) {
    if (record.fields?.[field]?.moved !== 0) fail(1, `the committed artefact says ${field} moved — a published sentence would need a probe date`);
  }
}

const committed = (() => {
  if (!existsSync(OUT)) fail(2, `the committed artefact is missing at ${OUT}`);
  try {
    return JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    fail(2, `the committed artefact is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
})();

const canRederive = R125_CAPTURES.every((capture) => existsSync(join(directory, capture.snapshot)));
const derived = canRederive ? derive(R125_CAPTURES.map((capture) => readRows(join(directory, capture.snapshot)))) : null;
const derivedRecord = derived
  ? {
      schema: "paystage-observatory-field-movement/v1",
      id: "r125",
      report: "docs/research/r125-which-fields-are-live.md",
      sampledOn: "2026-12-05",
      captures: R125_CAPTURES,
      hostsInAllFour: derived.hostsInAllFour,
      fields: derived.fields,
      note: committed.note,
    }
  : null;

if (CHECK) {
  verifyArtefact(committed);
  if (derivedRecord) {
    const expected = `${JSON.stringify(derivedRecord, null, 2)}\n`;
    const actual = readFileSync(OUT, "utf8");
    if (expected !== actual) fail(1, `${OUT} is out of step with the four snapshots — run node scripts/gen-observatory-movement.mjs`);
    console.log(
      `observatory-movement: in step — ${derived.hostsInAllFour} hosts in all four captures; ` +
        `cheapestUsd ${derived.fields.cheapestUsd.moved}/${derived.fields.cheapestUsd.comparable} moved, ` +
        `checkedAt ${derived.fields.checkedAt.moved}/${derived.fields.checkedAt.comparable} moved (re-derived from ${directory})`,
    );
  } else {
    console.log(
      `observatory-movement: invariants hold — cheapestUsd ${committed.fields.cheapestUsd.moved}/${committed.fields.cheapestUsd.comparable} moved, ` +
        `checkedAt ${committed.fields.checkedAt.moved}/${committed.fields.checkedAt.comparable} moved; ` +
        `snapshots not present at ${directory}, so the transcription was not re-derived here`,
    );
  }
  process.exit(0);
}

if (!derivedRecord) fail(2, `cannot re-derive: the four R125 snapshots are not present at ${directory}`);
verifyArtefact(derivedRecord);
writeFileSync(OUT, `${JSON.stringify(derivedRecord, null, 2)}\n`);
console.log(
  `observatory-movement: wrote ${OUT} — ${derived.hostsInAllFour} hosts; ` +
    `cheapestUsd ${derived.fields.cheapestUsd.moved}/${derived.fields.cheapestUsd.comparable} moved, checkedAt moved ${derived.fields.checkedAt.moved}`,
);

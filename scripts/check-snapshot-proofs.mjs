#!/usr/bin/env node
/**
 * Every snapshot in the repo carries a proof, or is named as unreproducible — #745.
 *
 * This is the cutover guard R93 asked for. It is deliberately a **manifest plus discovery of new
 * source snapshots**, not a mtime scan: git checkouts have no meaningful write clock, and a rule
 * that guesses which files are snapshots by name is a rule that lets the next one through.
 *
 *   node scripts/check-snapshot-proofs.mjs
 *
 * Exit 0 every known artefact is proven, incomplete-by-design with a reason, or ledgered as
 * unreproducible, and no new `*.source.json` has appeared without a proof. Exit 1 the list above.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIB = join(ROOT, "apps/console/src/lib");
const LEDGER = join(ROOT, "docs/state/artefact-ledger.jsonl");

/** Files that must prove a complete capture. */
const PROVEN = [
  "x402-list.generated.json",
  "provider-endpoints.source.json",
  "provider-resources.generated.json",
  "page-path-liveness.generated.json",
  "market-observatory.generated.json",
  "census.generated.json",
  "directory.generated.json",
  "discovery-index.generated.json",
];

/**
 * Files whose source genuinely cannot prove completeness. Each carries `complete:false` and a
 * reason in its own bytes; this list exists so removing the marker is red, not silent.
 */
const INCOMPLETE = [
  {
    file: "payer-alert.generated.json",
    reason: "payers-seen.json records a distinct-payer count and a check time but not the payer rows",
  },
];

/** Files named in the artefact ledger as unreproducible, with no proof invented for them. */
const UNREPRODUCIBLE = ["listings.generated.json"];

/**
 * Source files that are not snapshots: `listings.source.json` is a provenance sidecar,
 * `market-observatory.source.json` is the series the generated artefact is proved against,
 * `loop-series.source.json` is the dated store extract checked by `check-loop-series`,
 * `settlement-cost.source.json` is the quoted provider excerpt checked by `check-settlement-cost`, and
 * `before-payload.source.json` is the dated pre-event source record rendered by `before-payload.ts`.
 */
const NOT_SNAPSHOTS = new Set([
  "listings.source.json",
  "market-observatory.source.json",
  "loop-series.source.json",
  "settlement-cost.source.json",
  "before-payload.source.json",
]);

const failures = [];
const fail = (message) => failures.push(message);
const readJson = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`${label} is not JSON: ${error.message}`);
    return null;
  }
};

const hasProof = (data) =>
  data &&
  typeof data.at === "string" &&
  Number.isInteger(data.sourceTotal) &&
  Number.isInteger(data.fetched) &&
  typeof data.complete === "boolean";

for (const name of PROVEN) {
  const data = readJson(join(LIB, name), name);
  if (!data) continue;
  if (!hasProof(data)) {
    fail(`${name}: no proof fields (at/sourceTotal/fetched/complete)`);
    continue;
  }
  if (data.fetched !== data.sourceTotal) fail(`${name}: fetched ${data.fetched} != sourceTotal ${data.sourceTotal}`);
  if (data.complete !== true) fail(`${name}: complete is ${data.complete}, expected true`);
}

for (const { file, reason } of INCOMPLETE) {
  const data = readJson(join(LIB, file), file);
  if (!data) continue;
  if (!hasProof(data)) fail(`${file}: no proof fields (at/sourceTotal/fetched/complete)`);
  if (data.complete !== false) fail(`${file}: complete is ${data.complete}, expected false`);
  if (typeof data.reason !== "string" || data.reason.trim().length < 12) fail(`${file}: complete:false without a written reason`);
  if (!data.reason.includes(reason)) fail(`${file}: the reason does not name the missing input`);
}

const ledger = [];
if (existsSync(LEDGER)) {
  for (const [index, line] of readFileSync(LEDGER, "utf8").split("\n").entries()) {
    if (line.trim() === "") continue;
    try {
      ledger.push(JSON.parse(line));
    } catch (error) {
      fail(`artefact-ledger line ${index + 1}: not JSON (${error.message})`);
    }
  }
} else {
  fail("docs/state/artefact-ledger.jsonl is missing");
}
const ledgerByPath = new Map(ledger.map((entry) => [String(entry.path), entry]));

for (const name of UNREPRODUCIBLE) {
  const rel = `apps/console/src/lib/${name}`;
  const entry = ledgerByPath.get(rel);
  if (!entry) {
    fail(`${rel}: no artefact-ledger entry naming it unreproducible`);
    continue;
  }
  if (entry.status !== "unreproducible") fail(`${rel}: ledger status is "${entry.status}", expected unreproducible`);
  if (typeof entry.reason !== "string" || entry.reason.trim().length < 20) fail(`${rel}: ledger entry has no written reason`);
  const data = readJson(join(LIB, name), name);
  if (data && data.complete === true) fail(`${rel}: claims complete:true while the ledger calls it unreproducible`);
}

/** Discovery half: a new source snapshot cannot slip in unproven. */
for (const name of readdirSync(LIB).filter((entry) => entry.endsWith(".source.json"))) {
  if (NOT_SNAPSHOTS.has(name)) continue;
  if (!PROVEN.includes(name)) fail(`apps/console/src/lib/${name}: new source snapshot is not in the proof manifest`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`  FAIL ${failure}`);
  console.error(`snapshot-proofs: ${failures.length} problem(s)`);
  process.exit(1);
}
console.log(
  `snapshot-proofs: ${PROVEN.length} proven, ${INCOMPLETE.length} incomplete with a reason, ${UNREPRODUCIBLE.length} unreproducible by ledger; no unproven source snapshot`,
);

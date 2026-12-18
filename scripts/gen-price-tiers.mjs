#!/usr/bin/env node
/**
 * Derive the price-tier histogram with activity on `/price-index` (#1120 / R327).
 *
 * Reads the committed provider-resource record and the 2026-12-13 observatory capture the row measured, both
 * through the pure derivation in `scripts/lib/price-tiers.mjs`. The capture lives in the ops tree
 * (`/work/ops/docs/state/market-snapshots`), which a clean CI checkout does not have, so the derived record is
 * committed as `apps/console/src/lib/price-tiers.generated.json`:
 *
 *   node scripts/gen-price-tiers.mjs                 # derive from the default ops directory and write
 *   node scripts/gen-price-tiers.mjs --dir <dir>      # derive from another snapshot directory
 *   node scripts/gen-price-tiers.mjs --check          # audit the committed copy and re-derive when present
 *
 * Exit 0 written/in step · 1 out of step or an invariant failed · 2 an input is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { auditPriceTiers, derivePriceTiers } from "./lib/price-tiers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/price-tiers.generated.json");
const DEFAULT_DIR = "/work/ops/docs/state/market-snapshots";

/** The exact capture R327 measured — its 00:05 capture, whose tiers reproduce R327's table to the row. */
export const SNAPSHOT = {
  date: "2026-12-13",
  file: "2026-12-13-3cea1eb790a4337e.json.gz",
  sha256: "3cea1eb790a4337e",
};

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const dirFlag = args.indexOf("--dir");
const directory = dirFlag >= 0 ? resolve(args[dirFlag + 1]) : DEFAULT_DIR;

const fail = (code, message) => {
  console.error(`price-tiers: ${message}`);
  process.exit(code);
};

const readProviders = () => {
  if (!existsSync(PROVIDERS)) fail(2, `the provider record is missing at ${PROVIDERS}`);
  try {
    return JSON.parse(readFileSync(PROVIDERS, "utf8"));
  } catch (error) {
    fail(2, `the provider record is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
};

const readSnapshot = (path) => {
  if (!existsSync(path)) fail(2, `no snapshot at ${path}`);
  let raw;
  try {
    raw = gunzipSync(readFileSync(path));
  } catch (error) {
    fail(2, `${path} is not readable gzip: ${error instanceof Error ? error.message : String(error)}`);
  }
  const digest = createHash("sha256").update(raw).digest("hex").slice(0, 16);
  if (digest !== SNAPSHOT.sha256) {
    fail(2, `${path} decompresses to sha256 ${digest}, not the recorded capture ${SNAPSHOT.sha256}`);
  }
  try {
    const parsed = JSON.parse(raw.toString("utf8"));
    if (!Array.isArray(parsed)) fail(2, `${path} carries no row array`);
    return parsed;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(`${path} carries`)) throw error;
    fail(2, `${path} is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
};

function buildRecord(providers, rows) {
  const record = derivePriceTiers(providers, rows);
  record.source.snapshot = `docs/state/market-snapshots/${SNAPSHOT.file}`;
  record.source.snapshotDate = SNAPSHOT.date;
  record.source.snapshotSha256 = SNAPSHOT.sha256;
  return record;
}

function verifyCommitted(record) {
  const problems = auditPriceTiers(record);
  if (problems.length > 0) {
    for (const problem of problems.slice(0, 20)) console.error(`price-tiers: ${problem}`);
    fail(1, `${problems.length} problem(s) in the committed artefact`);
  }
}

const snapshotPath = join(directory, SNAPSHOT.file);
const providers = readProviders();
const canRederive = existsSync(snapshotPath);
const expected = canRederive ? buildRecord(providers, readSnapshot(snapshotPath)) : null;
if (expected) verifyCommitted(expected);

if (CHECK) {
  if (!existsSync(OUT)) fail(2, `the committed artefact is missing at ${OUT}`);
  let committed;
  try {
    committed = JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    fail(2, `the committed artefact is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  verifyCommitted(committed);
  if (expected) {
    const expectedText = `${JSON.stringify(expected, null, 2)}\n`;
    const actual = readFileSync(OUT, "utf8");
    if (expectedText !== actual) {
      fail(1, `${OUT} is out of step with the provider record and ${snapshotPath} — run node scripts/gen-price-tiers.mjs`);
    }
    console.log(
      `price-tiers: in step — ${expected.population.pricedHostListings} host listings, ${expected.population.payeeGroups} payee groups across ${expected.tiers.length} tiers, re-derived from ${snapshotPath}`,
    );
  } else {
    console.log(
      `price-tiers: invariants hold — ${committed.population.pricedHostListings} host listings, ${committed.population.payeeGroups} payee groups, definition "${committed.activity.definition}"; snapshot not present at ${directory}, so the transcription was not re-derived here`,
    );
  }
  process.exit(0);
}

if (!expected) fail(2, `cannot derive: the snapshot ${snapshotPath} is not present`);
writeFileSync(OUT, `${JSON.stringify(expected, null, 2)}\n`);
console.log(
  `price-tiers: wrote ${OUT} — ${expected.population.pricedHostListings} host listings, ${expected.population.payeeGroups} payee groups across ${expected.tiers.length} tiers (${expected.population.unmatchedHostListings} unmatched kept as inactive groups)`,
);

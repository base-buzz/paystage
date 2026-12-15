#!/usr/bin/env node
/**
 * Generate the payee-level market artefact from the #803 payee sweep and the dated volume capture (#809).
 *
 * The payee identity is not re-swept: it is read from `payee-sweep.generated.json`, the artefact #803
 * committed. The per-host volume is the observatory capture copied to `market-payees.volume.json`, so
 * this runs offline and the CI check can re-derive every published figure from the committed bytes.
 *
 *   node scripts/gen-market-payees.mjs            # write the artefact
 *   node scripts/gen-market-payees.mjs --check    # re-derive; exit 1 when the artefact drifted
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assertPayeeMarket, derivePayeeMarket, MARKET_VOLUME_SCHEMA } from "./lib/market-payees.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SWEEP_FILE = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const VOLUME_FILE = join(ROOT, "apps/console/src/lib/market-payees.volume.json");
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/market-payees.generated.json");

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** JSON with one payee row per line: reviewable, and stable enough for a byte comparison. */
function serialise(record) {
  const { payees, ...head } = record;
  const lines = ["{"];
  const entries = Object.entries(head);
  for (const [key, value] of entries) {
    lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value, null, 2).split("\n").join("\n  ")},`);
  }
  lines.push('  "payees": [');
  lines.push(payees.map((row) => `    ${JSON.stringify(row)}`).join(",\n"));
  lines.push("  ]");
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

export function buildMarketPayees({ sweepFile = SWEEP_FILE, volumeFile = VOLUME_FILE } = {}) {
  const sweep = read(sweepFile);
  const volume = read(volumeFile);
  if (volume.schema !== MARKET_VOLUME_SCHEMA) throw new Error(`gen-market-payees: unexpected volume schema ${String(volume.schema)}`);
  const record = derivePayeeMarket(sweep, volume);
  record.sources.payeeSweep.sha256 = sha256(sweepFile);
  record.sources.volume.sha256 = sha256(volumeFile);
  assertPayeeMarket(record);
  return { record, text: serialise(record) };
}

const check = process.argv.includes("--check");
const { record, text } = buildMarketPayees();

if (check) {
  let published;
  try {
    published = readFileSync(OUTPUT_FILE, "utf8");
  } catch {
    console.error("gen-market-payees: the artefact is missing — run `node scripts/gen-market-payees.mjs`");
    process.exit(1);
  }
  if (published !== text) {
    console.error("gen-market-payees: the committed artefact does not re-derive from the sweep and volume capture");
    console.error("gen-market-payees: re-run `node scripts/gen-market-payees.mjs` and review the diff");
    process.exit(1);
  }
  const summary = assertPayeeMarket(JSON.parse(published));
  console.log(
    `gen-market-payees: ok — ${summary.payees.toLocaleString("en-US")} payees, ${summary.transfers7d.toLocaleString("en-US")} transfers, ` +
      `top two ${(summary.topTwoShare * 100).toFixed(2)}%, largest ${(summary.largestShare * 100).toFixed(2)}%`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT_FILE, text);
const summary = assertPayeeMarket(record);
console.log(
  `gen-market-payees: wrote ${record.payees.length.toLocaleString("en-US")} payees, ${record.totals.transfers7d.toLocaleString("en-US")} transfers, ` +
    `top two ${(record.concentration.topTwo.share * 100).toFixed(2)}%, ${record.noAddress.zeroAddress.hosts} zero-address hosts excluded ` +
    `($${Math.round(record.noAddress.zeroAddress.incomeUsd).toLocaleString("en-US")} income)`,
);
void summary;

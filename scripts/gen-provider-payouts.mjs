#!/usr/bin/env node
/**
 * Derive the payout-set flags and deduped income artefact from the committed provider-report capture (#1798).
 *
 *   node scripts/gen-provider-payouts.mjs           # write apps/console/src/lib/provider-payouts.generated.json
 *   node scripts/gen-provider-payouts.mjs --check   # fail when out of step or invalid
 *
 * Reads only the committed capture — no network, no clock. Exit 0 written/in step · 10 invalid/out of step ·
 * 2 input unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveProviderPayouts, providerPayoutsProblems } from "./lib/provider-payouts.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const CAPTURE = resolve(value("--capture", join(ROOT, "apps/console/src/lib/provider-reports.capture.json")));
const OUT = resolve(value("--out", join(ROOT, "apps/console/src/lib/provider-payouts.generated.json")));
const CHECK = args.includes("--check");

const fail = (code, message) => {
  console.error(`gen-provider-payouts: ${message}`);
  process.exit(code);
};
if (!existsSync(CAPTURE)) fail(2, `capture is missing at ${CAPTURE} — run scripts/capture-provider-reports.mjs`);
let capture;
try {
  capture = JSON.parse(readFileSync(CAPTURE, "utf8"));
} catch (error) {
  fail(2, `capture is unreadable — ${error instanceof Error ? error.message : String(error)}`);
}

let derived;
try {
  derived = deriveProviderPayouts(capture);
} catch (error) {
  fail(10, error instanceof Error ? error.message : String(error));
}
const problems = providerPayoutsProblems(capture, derived);
if (problems.length > 0) {
  for (const problem of problems) console.error(`gen-provider-payouts: ${problem}`);
  process.exit(10);
}
const text = `${JSON.stringify(derived, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) fail(10, `${OUT} is missing — run node scripts/gen-provider-payouts.mjs`);
  if (readFileSync(OUT, "utf8") !== text) {
    fail(10, "the committed record is out of step with the capture — run node scripts/gen-provider-payouts.mjs");
  }
  console.log(
    `gen-provider-payouts: in step — ${derived.population.captured} hosts, ` +
      `${derived.payoutAddressShared.derivedHosts} with payoutAddressShared, ` +
      `${derived.incomeTotals.sharedGroups} shared groups, ` +
      `income raw $${derived.incomeTotals.rawHostIncomeUsd} -> once $${derived.incomeTotals.dedupedIncomeUsd}`,
  );
} else {
  writeFileSync(OUT, text);
  console.log(
    `gen-provider-payouts: wrote ${OUT} — ${derived.population.captured} hosts, ` +
      `${derived.payoutAddressShared.derivedHosts} shared, ` +
      `income raw $${derived.incomeTotals.rawHostIncomeUsd} -> once $${derived.incomeTotals.dedupedIncomeUsd}`,
  );
}

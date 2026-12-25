#!/usr/bin/env node
/**
 * Mirror the per-payee record into the console so the board can say "first observed" (#1125).
 *
 * The writer is `bin/payer-seen.mjs`; its state is `docs/state/payers-seen.json`. This copies only the fields
 * the board prints — `firstObservedAt`, `lastObservedAt`, `windowStart`, `source`, and the address-change
 * evidence — and keeps the writer as the single writer of the record.
 *
 *   node scripts/gen-payer-first-observed.mjs
 *   node scripts/gen-payer-first-observed.mjs --check
 *   node scripts/gen-payer-first-observed.mjs --state test/fixtures/payer-seen/previous-a.json
 *
 * Exit 0 written/in step · 10 out of step (with --check) · 2 the state cannot be read.
 */
import { existsSync, readFileSync } from "node:fs";
import { writeProvenArtefact } from "./lib/provenance.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const stateArg = process.argv.indexOf("--state");
const STATE = stateArg > -1 && process.argv[stateArg + 1]
  ? process.argv[stateArg + 1]
  : `${ROOT}docs/state/payers-seen.json`;
const OUT = `${ROOT}apps/console/src/lib/payer-first-observed.generated.json`;
const CHECK = process.argv.includes("--check");

let seen;
try {
  seen = JSON.parse(readFileSync(STATE, "utf8"));
} catch (error) {
  console.error(`payer-first-observed: could not read ${STATE} — ${error.message}`);
  process.exit(2);
}
if (!seen?.payees || typeof seen.payees !== "object") {
  console.error(`payer-first-observed: ${STATE} has no payees map — run bin/payer-seen.mjs --write first`);
  process.exit(2);
}

/**
 * Only the cited fields travel. A record with no `firstObservedAt` is dropped rather than given a guessed date:
 * the board falls back to "first observed in this window", which is the fact its own rows support.
 */
const payees = {};
for (const [address, record] of Object.entries(seen.payees)) {
  if (!record?.firstObservedAt) continue;
  payees[address] = {
    firstObservedAt: record.firstObservedAt,
    lastObservedAt: record.lastObservedAt ?? null,
    windowStart: record.windowStart ?? null,
    source: record.source ?? seen.source ?? null,
    addressChange: record.addressChange ?? null,
  };
}

const snapshot = {
  schema: 1,
  source: "docs/state/payers-seen.json",
  window: seen.window ?? null,
  sweep: seen.sweep ?? null,
  generatedAt: new Date().toISOString(),
  payees,
};

if (CHECK) {
  if (!existsSync(OUT)) {
    console.error("payer-first-observed: the generated file is missing — run without --check");
    process.exit(10);
  }
  const prev = JSON.parse(readFileSync(OUT, "utf8"));
  const same =
    JSON.stringify(prev.payees) === JSON.stringify(snapshot.payees) &&
    JSON.stringify(prev.window) === JSON.stringify(snapshot.window) &&
    JSON.stringify(prev.sweep) === JSON.stringify(snapshot.sweep);
  if (!same) {
    console.error("payer-first-observed: out of step — the committed payee records differ from docs/state/payers-seen.json");
    process.exit(10);
  }
  console.log(`payer-first-observed: the board's copy matches ${Object.keys(payees).length} per-payee record(s)`);
  process.exit(0);
}

const total = Object.keys(payees).length;
writeProvenArtefact({
  path: OUT,
  payload: snapshot,
  // The payee observation clock, not the payer-alert check time: the two clocks are separate (#1125).
  at: seen.lastPayeeObservationAt ?? seen.window?.end ?? seen.lastCheckedAt ?? snapshot.generatedAt,
  sourceTotal: total,
  fetched: total,
});
console.log(`payer-first-observed: ${total} payee record(s), window ${seen.window?.start ?? "?"} → ${seen.window?.end ?? "?"} → apps/console/src/lib/payer-first-observed.generated.json`);

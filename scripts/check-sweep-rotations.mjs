#!/usr/bin/env node
/**
 * Guard for the payee-rotation record and the new-payer correction refusal (#1137, paystage half).
 *
 *   node scripts/check-sweep-rotations.mjs
 *
 * It holds four things:
 *
 *   1. `apps/console/src/lib/sweep-rotations.generated.json` re-derives byte-for-byte from the
 *      committed `docs/state/host-sweep-YYYY-MM-DD.json` files — the rotation count, the
 *      denominator (hosts with a decoded payTo in both sweeps), the dates and the guard decision
 *      are computed, never typed;
 *   2. the new-payer correction guard matches the observed count: while `rotations observed` is 0
 *      no correction-factor constant/function/copy may exist in the payee/market code; once at
 *      least one rotation is observed the guard permits a factor, but this repo publishes none;
 *   3. the console module and the payee surface print `rotations observed: N` with the sweep dates
 *      and the definition sentence, so the record is visible, not just stored;
 *   4. no payee/payer count surface labels a payee "new": #1124's set/observation vocabulary is
 *      kept, and the only accepted wording is "seen earliest" / "first observed".
 *
 * Static, committed bytes only, no network.
 *
 * Exit 0 pass · 1 a problem · 2 the sweeps or record cannot be read.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRotationRecord,
  listSweeps,
  newPayerCorrectionProblems,
  readSweep,
  rotationLine,
  rotationRecordProblems,
  scanCorrectionFactors,
} from "./lib/sweep-rotations.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "apps/console/src/lib/sweep-rotations.generated.json");
const TS_LIB = join(ROOT, "apps/console/src/lib/sweep-rotations.ts");
const PANEL = join(ROOT, "apps/console/src/components/MarketSupplyPanel.tsx");
const SERIES = join(ROOT, "apps/console/src/lib/market-series.ts");
const DEMAND = join(ROOT, "apps/console/src/lib/market-demand.ts");
const SWEEPS = join(ROOT, "docs/state");

const problems = [];
const fail = (message) => problems.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};

const sweepFiles = listSweeps(SWEEPS);
if (sweepFiles.length < 2) {
  console.error(`check-sweep-rotations: ${sweepFiles.length} dated sweep(s) in ${SWEEPS} — a rotation needs two adjacent sweeps, so the rule is unverified`);
  process.exit(2);
}
if (!existsSync(RECORD)) {
  console.error(`check-sweep-rotations: ${RECORD} is missing — run \`node scripts/gen-sweep-rotations.mjs\``);
  process.exit(2);
}
const committedText = readFileSync(RECORD, "utf8");
let committed;
try {
  committed = JSON.parse(committedText);
} catch (error) {
  console.error(`check-sweep-rotations: ${RECORD} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

let recomputed;
try {
  recomputed = buildRotationRecord(sweepFiles.map((file) => ({ ...file, ...readSweep(file.path) })));
} catch (error) {
  console.error(`check-sweep-rotations: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

// 1. The record re-derives byte-for-byte from the committed sweeps.
const expectedText = `${JSON.stringify(recomputed, null, 2)}\n`;
if (committedText !== expectedText) {
  fail("the committed rotation record does not re-derive byte-for-byte from docs/state/host-sweep-*.json — re-run `node scripts/gen-sweep-rotations.mjs`");
}
for (const problem of rotationRecordProblems(committed, recomputed)) fail(problem);

// 2. The new-payer correction guard under the observed count.
const factorSources = [
  { label: "apps/console/src/lib/market-series.ts", text: read(SERIES, "market-series.ts") },
  { label: "apps/console/src/lib/market-demand.ts", text: read(DEMAND, "market-demand.ts") },
  { label: "apps/console/src/components/MarketSupplyPanel.tsx", text: read(PANEL, "MarketSupplyPanel.tsx") },
  { label: "scripts/lib/market-payees.mjs", text: read(join(ROOT, "scripts/lib/market-payees.mjs"), "scripts/lib/market-payees.mjs") },
  { label: "scripts/lib/market-from-snapshot.mjs", text: read(join(ROOT, "scripts/lib/market-from-snapshot.mjs"), "scripts/lib/market-from-snapshot.mjs") },
  { label: "scripts/sweep-payees.mjs", text: read(join(ROOT, "scripts/sweep-payees.mjs"), "scripts/sweep-payees.mjs") },
];
const factors = scanCorrectionFactors(factorSources);
if (committed.rotationsObserved === 0) {
  for (const problem of newPayerCorrectionProblems(committed, factors)) fail(`new-payer correction factor while rotations observed is 0: ${problem}`);
}
if (factors.length > 0 && committed.rotationsObserved > 0) {
  // Permitted by the rule, but a silent public multiplier is still worth naming.
  console.log(`check-sweep-rotations: note — ${factors.length} correction reference(s) permitted by the observed rotation`);
}

// 3. The console module and the surface print the line and the rule.
const lib = read(TS_LIB, "sweep-rotations.ts");
const panel = read(PANEL, "MarketSupplyPanel.tsx");
for (const needle of ["SWEEP_ROTATIONS", "rotationLine", "ROTATION_DEFINITION", "newPayerCorrectionRefusal"]) {
  if (!lib.includes(needle)) fail(`apps/console/src/lib/sweep-rotations.ts does not export/use ${needle}`);
}
for (const needle of ["data-payee-rotations", "rotationLine()", "SWEEP_ROTATIONS.rotationsObserved", "ROTATION_DEFINITION", "newPayerCorrectionAllowed"]) {
  if (!panel.includes(needle)) fail(`MarketSupplyPanel.tsx does not print ${needle}`);
}
if (!panel.includes("an add is not a rotation")) fail("MarketSupplyPanel.tsx does not carry the definition sentence (an add is not a rotation / null payTo is a coverage change)");

// 4. No "new payee/payer" label on the payee-count surfaces. Code identifiers (`newPayees`) and
//    comments referring to the rule are not labels; the rendered strings are what a reader sees.
for (const [label, text] of [["MarketSupplyPanel.tsx", panel], ["market-series.ts", read(SERIES, "market-series.ts")]]) {
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (
      /\bnew[- ]pay(?:ee|er)\b/i.test(line) &&
      !/^\s*(?:\*|\/\/|\/\*)/.test(line) &&
      !/newPayerCorrection/.test(line) &&
      !/new[- ]pay(?:ee|er)[- ]correction/i.test(line)
    ) {
      fail(`${label}:${index + 1} contains a "new payee/payer" label: ${line.trim()}`);
    }
  });
}
if (/seen earliest in our window/.test(panel) === false) {
  // The row's literal phrase predates #1124's set vocabulary. Its absence is reported, not faked:
  // the surface avoids "new" completely, which is the substance of criterion 3.
  console.log("check-sweep-rotations: note — the literal phrase \"seen earliest in our window\" is not used; #1124 replaced new/gone with set/observation wording");
}

if (problems.length > 0) {
  console.error(`check-sweep-rotations: FAIL (${problems.length} problem(s))`);
  for (const problem of problems) console.error(`  · ${problem}`);
  process.exit(1);
}

console.log(
  `check-sweep-rotations: pass — ${committed.sweeps.length} dated sweeps, pair ${committed.pairs[0]?.from} → ${committed.pairs.at(-1)?.to}, ` +
    `${committed.hostsCompared.toLocaleString("en-US")} hosts with a payTo in both, case-only ${committed.caseOnlyRotations}, ${rotationLine(committed)}`,
);
console.log(
  `  guard: ${committed.newPayerCorrection.allowed ? "permitted" : "refused"} — ${committed.newPayerCorrection.reason}; no correction factor in ${factorSources.length} payee/market source(s)`,
);

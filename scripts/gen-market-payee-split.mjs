#!/usr/bin/env node
/**
 * Generate the #1557 payee-market paid/tail split from R452's committed research artefact.
 *
 *   node scripts/gen-market-payee-split.mjs            # write the artefact
 *   node scripts/gen-market-payee-split.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * Static, no network. The only input is `docs/research/r452-other-chain-read-2026-12-17.json`; the
 * sweep and volume capture dates are parsed from R452's own reproduced predicate, not typed here.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  RESEARCH_SHA256,
  derivePayeeSplit,
  sha256,
  splitProblems,
} from "./lib/market-payee-split.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INPUT_FILE = join(ROOT, RESEARCH_FILE);
const OUTPUT_FILE = join(ROOT, "apps/console/src/lib/market-payee-split.generated.json");

export function buildPayeeSplit({ researchFile = INPUT_FILE } = {}) {
  const bytes = readFileSync(researchFile);
  const digest = sha256(bytes);
  if (digest !== RESEARCH_SHA256) {
    throw new Error(`gen-market-payee-split: ${RESEARCH_FILE} hashes ${digest}, expected ${RESEARCH_SHA256}`);
  }
  const research = JSON.parse(bytes.toString("utf8"));
  if (research.schema !== "paystage-r452-other-chain-read/v1") {
    throw new Error(`gen-market-payee-split: unexpected research schema ${String(research.schema)}`);
  }
  const record = derivePayeeSplit(research);
  const problems = splitProblems(record);
  if (problems.length > 0) throw new Error(`gen-market-payee-split: ${problems.join("; ")}`);
  return { record, text: `${JSON.stringify(record, null, 2)}\n` };
}

const check = process.argv.includes("--check");
const { record, text } = buildPayeeSplit();

if (check) {
  let published;
  try {
    published = readFileSync(OUTPUT_FILE, "utf8");
  } catch {
    console.error("gen-market-payee-split: the artefact is missing — run `node scripts/gen-market-payee-split.mjs`");
    process.exit(1);
  }
  if (published !== text) {
    console.error("gen-market-payee-split: the committed artefact does not re-derive from R452's research artefact");
    console.error("gen-market-payee-split: re-run `node scripts/gen-market-payee-split.mjs` and review the diff");
    process.exit(1);
  }
  const summary = record.population;
  console.log(
    `gen-market-payee-split: ok — ${summary.outsidePaid.toLocaleString("en-US")} of ${summary.outsideCohort.toLocaleString("en-US")} outside-cohort Base-EVM payees paid, ` +
      `${summary.outsideUnpaid} unpaid; ${record.exposure.advertiseAnyNonBaseEvm}/${summary.outsideUnpaid} advertise a non-Base EVM chain, ` +
      `${record.otherChainRead.payeesWithReceipt}/${summary.outsideUnpaid} have a USDC receipt on the three chains read`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT_FILE, text);
const summary = record.population;
console.log(
  `gen-market-payee-split: wrote the ${summary.outsidePaid.toLocaleString("en-US")}/${summary.outsideUnpaid} split ` +
    `(sweep ${record.sources.sweep.date}, volume ${record.sources.volume.date}); ` +
    `${record.otherChainRead.payeesWithReceipt}/${summary.outsideUnpaid} have another-chain receipts on ${record.otherChainRead.chainsRead.map((row) => row.name).join(", ")}`,
);

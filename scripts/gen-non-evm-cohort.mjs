#!/usr/bin/env node
/**
 * Generate the #1621 non-EVM cohort record from R588's committed captures.
 *
 *   node scripts/gen-non-evm-cohort.mjs            # write the artefact
 *   node scripts/gen-non-evm-cohort.mjs --check    # re-derive; exit 1 when the artefact drifted
 *
 * Static, no network. Inputs: R588's full accepts and summary, the 12-16 clean-pass sweep map and
 * the committed shared-payee attribution (for the shared set). Output:
 * `apps/console/src/lib/non-evm-cohort.generated.json` — the page's only figure source.
 *
 * Exit 0 written/checked · 1 drift · 2 unreadable input or a derivation condition failed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, SOURCES, build } from "./lib/non-evm-cohort.mjs";

const CHECK = process.argv.includes("--check");
let result;
try {
  result = build(ROOT);
} catch (error) {
  console.error(`gen-non-evm-cohort: ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}

const c = result.record.counts;
const summary =
  `${c.hostsAlsoEVM} of ${c.hosts} Solana-first hosts also advertise an EVM payee; ` +
  `${c.solanaOnly} Solana-only; ${c.evmPayees} EVM payees ` +
  `(${c.evmPayeesNewToSweepMap} new to the 12-16 sweep map, ${c.evmPayeesSharedOutside} shared outside, ` +
  `${c.evmPayeesSharedWithin} shared within on ${c.hostsOnSharedWithin} hosts)`;

if (CHECK) {
  const outputPath = join(ROOT, SOURCES.output);
  try {
    if (readFileSync(outputPath, "utf8") !== result.generatedText) {
      console.error(`gen-non-evm-cohort: ${SOURCES.output} does not re-derive from the committed R588 captures`);
      console.error("gen-non-evm-cohort: re-run `node scripts/gen-non-evm-cohort.mjs` and review the diff");
      process.exit(1);
    }
  } catch (error) {
    console.error(
      `gen-non-evm-cohort: ${SOURCES.output} is unreadable (${error instanceof Error ? error.message : error}) — run the generator`,
    );
    process.exit(1);
  }
  console.log(`gen-non-evm-cohort: ok — ${summary}`);
  process.exit(0);
}

writeFileSync(join(ROOT, SOURCES.output), result.generatedText);
console.log(`gen-non-evm-cohort: wrote ${summary}`);

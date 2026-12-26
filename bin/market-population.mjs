#!/usr/bin/env node
/**
 * #1136 — publish the three market denominators from the sweep index.
 *
 *   node bin/market-population.mjs                     # write docs/state/market-population.json + the console mirror
 *   node bin/market-population.mjs --check             # verify the committed artifact re-derives
 *   node bin/market-population.mjs --json              # print the artifact instead of writing
 *   node bin/market-population.mjs --sweep <path> --out <path> --console-out <path>
 *
 * The sweep index is `docs/state/host-sweep-2026-12-06.json` (R338): 5,113 probed, 4,250 answered
 * 402, 4,122 with a decoded payTo, 4,120 real (non-zero) payee, 863 never returned a 402, 128
 * answered 402 with a null payTo, and the two zero addresses (`api.cleave.fi`, `witan.markets`)
 * excluded from `realPayee`.
 *
 * Exit 0 ok · 1 --check mismatch · 2 cannot verify (unreadable sweep).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MARKET_POPULATION_ARTIFACT,
  MARKET_POPULATION_CONSOLE_MIRROR,
  MARKET_POPULATION_SWEEP,
  deriveMarketPopulation,
  populationProblems,
  sameJson,
} from "./lib/market-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const CHECK = argv.includes("--check");
const JSON_OUT = argv.includes("--json");
const SWEEP = resolve(flag("sweep", join(ROOT, MARKET_POPULATION_SWEEP)));
const OUT = resolve(flag("out", join(ROOT, MARKET_POPULATION_ARTIFACT)));
const CONSOLE_OUT = resolve(flag("console-out", join(ROOT, MARKET_POPULATION_CONSOLE_MIRROR)));

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`usage: market-population.mjs [--sweep <path>] [--out <path>] [--console-out <path>] [--check] [--json]

Reads the sweep index and writes {probed, answered402, withPayee, realPayee, never402, null402,
zeroAddresses} to ${MARKET_POPULATION_ARTIFACT} and mirrors it to ${MARKET_POPULATION_CONSOLE_MIRROR}.
Exit 0 ok · 1 --check mismatch · 2 unreadable sweep.`);
  process.exit(0);
}

if (!existsSync(SWEEP)) {
  console.error(`market-population: cannot verify — sweep index not found: ${SWEEP}`);
  process.exit(2);
}
let sweep;
try {
  sweep = JSON.parse(readFileSync(SWEEP, "utf8"));
} catch (error) {
  console.error(`market-population: cannot verify — cannot parse ${SWEEP}: ${error?.message ?? error}`);
  process.exit(2);
}

let artifact;
try {
  artifact = deriveMarketPopulation(sweep, { sweepPath: MARKET_POPULATION_SWEEP });
} catch (error) {
  console.error(`market-population: cannot verify — ${error?.message ?? error}`);
  process.exit(2);
}
const problems = populationProblems(artifact, artifact);
if (problems.length > 0) {
  console.error(`market-population: cannot verify — the derived record contradicts itself: ${problems.join("; ")}`);
  process.exit(2);
}

const summary = `probed ${artifact.probed.toLocaleString("en-US")} · answered402 ${artifact.answered402.toLocaleString("en-US")} · ` +
  `realPayee ${artifact.realPayee.toLocaleString("en-US")} · withPayee ${artifact.withPayee.toLocaleString("en-US")} · ` +
  `never402 ${artifact.never402.toLocaleString("en-US")} · null402 ${artifact.null402} · ` +
  `zeroAddresses ${artifact.zeroAddresses.length} (${artifact.zeroAddresses.join(", ")})`;

if (CHECK) {
  let failed = false;
  for (const [path, label] of [
    [OUT, MARKET_POPULATION_ARTIFACT],
    [CONSOLE_OUT, MARKET_POPULATION_CONSOLE_MIRROR],
  ]) {
    if (!existsSync(path)) {
      console.error(`market-population: cannot verify — ${label} is missing: ${path}`);
      failed = true;
      continue;
    }
    let committed;
    try {
      committed = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      console.error(`market-population: cannot verify — cannot parse ${label}: ${error?.message ?? error}`);
      failed = true;
      continue;
    }
    if (!sameJson(committed, artifact)) {
      const drift = populationProblems(committed, artifact);
      console.error(`market-population: ${label} does not match the sweep index re-derivation`);
      for (const p of drift) console.error(`  ✗ ${p}`);
      if (drift.length === 0) console.error("  ✗ artifact differs in provenance/definitions from the generated record");
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`market-population: ok — ${summary}`);
  process.exit(0);
}

if (JSON_OUT) {
  console.log(JSON.stringify(artifact, null, 2));
  process.exit(0);
}

const text = `${JSON.stringify(artifact, null, 2)}\n`;
for (const path of [OUT, CONSOLE_OUT]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
console.log(`market-population: wrote ${MARKET_POPULATION_ARTIFACT} and ${MARKET_POPULATION_CONSOLE_MIRROR} — ${summary}`);

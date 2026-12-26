#!/usr/bin/env node
/**
 * #1228 — guard for the published ask-vs-supply ratio.
 *
 *   node bin/check-demand-supply.mjs                  # check docs/state/demand-supply.json
 *   node bin/check-demand-supply.mjs --file <path>    # check a fixture
 *   node bin/check-demand-supply.mjs --json           # machine output
 *
 * Fails (exit 1) when a published category is missing its asks or sellers count, when either count is not a
 * non-negative integer, when the issue and capture dates differ by more than 7 days, or when the classification
 * rule or the "name match undercounts" caveat is missing. Missing/unreadable artifact is exit 2.
 *
 * The checks themselves are `demandSupplyProblems` from `scripts/gen-demand-supply.mjs`, shared with the generator
 * and the console render guard so there is one definition of a publishable artifact.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { MAX_DAY_GAP, demandSupplyProblems } from "../scripts/gen-demand-supply.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const DEFAULT_FILE = join(ROOT, "docs/state/demand-supply.json");

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`usage: check-demand-supply.mjs [--file <path>] [--json]

Fails when a published category lacks its asks/sellers counts, when capture and issue dates differ by more
than ${MAX_DAY_GAP} days, or when the classification rule or "name match undercounts" caveat is missing.
Exit 0 pass · 1 problems · 2 artifact missing or unreadable.`);
    process.exit(0);
  }
  const flag = (name, dflt = null) => {
    const i = argv.indexOf(`--${name}`);
    return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
  };
  const jsonOut = argv.includes("--json");
  const file = resolve(flag("file", DEFAULT_FILE));

  if (!existsSync(file)) {
    console.error(`check-demand-supply: ${file} is missing — run node bin/demand-supply-gap.mjs`);
    process.exit(2);
  }
  let artifact;
  try {
    artifact = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    console.error(`check-demand-supply: ${file} is not readable JSON: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }

  const problems = demandSupplyProblems(artifact);
  const ok = problems.length === 0;
  const facts = {
    asOf: typeof artifact?.asOf === "string" ? artifact.asOf : null,
    captureDate: typeof artifact?.capture?.captureDate === "string" ? artifact.capture.captureDate : null,
    categories: Array.isArray(artifact?.categories) ? artifact.categories.length : 0,
    problems,
  };

  if (jsonOut) {
    console.log(JSON.stringify({ check: "demand-supply", ok, ...facts }, null, 2));
  } else if (!ok) {
    console.error(`check-demand-supply: FAIL (${problems.length} problem(s))`);
    for (const problem of problems) console.error(`  · ${problem}`);
  } else {
    console.log(
      `check-demand-supply: pass · asOf ${facts.asOf} · capture ${facts.captureDate} · ${facts.categories} categories`,
    );
  }
  process.exit(ok ? 0 : 1);
}

main();

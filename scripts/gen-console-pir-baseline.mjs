#!/usr/bin/env node
/**
 * Generate the console's copy of the PIR grandfather baseline (#936).
 *
 *   node scripts/gen-console-pir-baseline.mjs           # write apps/console/src/lib/closure-pir-baseline.ts
 *   node scripts/gen-console-pir-baseline.mjs --check   # fail when the console copy is stale
 *
 * **Why a copy.** The backlog page labels a closed row with no PIR as `pre-rule` only when that row closed before
 * the rule and the check grandfathers it. The first version of the page guessed from the first date in the row's
 * block, which is the row's *source* date, not its close: #936's block says "operator, 2026-12-07", so closing it
 * today would have rendered `pre-rule` and hidden the missing review. The check's baseline is the only honest
 * definition of "grandfathered", so the page reads the same set.
 *
 * The generated file is checked in (the Worker cannot read `scripts/` at request time), and
 * `apps/console/tests/pir-baseline.test.ts` fails when it disagrees with the JSON. `--check` does the same for
 * CI, so a baseline move that forgets the page is caught before merge.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = resolve(ROOT, "scripts/lib/closure-pir-baseline.json");
const TARGET = resolve(ROOT, "apps/console/src/lib/closure-pir-baseline.ts");

let baseline;
try {
  baseline = JSON.parse(readFileSync(SOURCE, "utf8"));
} catch (error) {
  console.error(`gen-console-pir-baseline: cannot read ${SOURCE} — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const ids = [...new Set((baseline.rows ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))].sort((a, b) => a - b);
if (ids.length === 0) {
  console.error("gen-console-pir-baseline: the baseline has no row ids — refusing to write an empty grandfather set");
  process.exit(2);
}

const body = `// GENERATED — do not edit. Source: scripts/lib/closure-pir-baseline.json (#936).
// Regenerate: node scripts/gen-console-pir-baseline.mjs
//
// The closed rows the check grandfathers because they closed before the PIR rule. The page uses the same set for
// its \`pre-rule\` label, so the label cannot drift from the check's verdict: a closed row not in this set with no
// PIR is \`no PIR\`, which is a finding.
export const CLOSURE_PIR_BASELINE: ReadonlySet<number> = new Set([
${ids.map((id) => `  ${id},`).join("\n")}
]);
`;

if (process.argv.includes("--check")) {
  let actual = "";
  try {
    actual = readFileSync(TARGET, "utf8");
  } catch {
    console.error(`gen-console-pir-baseline: ${TARGET} is missing — run node scripts/gen-console-pir-baseline.mjs`);
    process.exit(1);
  }
  if (actual !== body) {
    console.error(`gen-console-pir-baseline: ${TARGET} is stale against ${SOURCE}`);
    console.error("gen-console-pir-baseline: run node scripts/gen-console-pir-baseline.mjs and commit the result");
    process.exit(1);
  }
  console.log(`gen-console-pir-baseline: current (${ids.length} grandfathered row ids)`);
  process.exit(0);
}

writeFileSync(TARGET, body);
console.log(`gen-console-pir-baseline: wrote ${ids.length} row ids to ${TARGET}`);

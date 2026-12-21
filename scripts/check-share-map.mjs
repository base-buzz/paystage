#!/usr/bin/env node
/**
 * #1837's guard: the committed share map is derived from the newest daily host sweep and is still
 * publishable. Runs `bin/share-map.mjs --check`'s rules in the CI fast pass.
 *
 * Static and offline: the committed sweep and the committed map only.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { findNewestDailySweep, shareMapProblems, sha256 } from "./lib/share-map.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MAP = join(ROOT, "apps/console/src/lib/share-map.generated.json");

let map;
try {
  map = JSON.parse(readFileSync(MAP, "utf8"));
} catch (error) {
  console.error(`check-share-map: cannot read the share map: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
const newest = findNewestDailySweep(ROOT, "docs/state");
const problems = shareMapProblems(map, { newestSweep: newest });
const sweepFile = map?.sources?.sweep?.file;
if (sweepFile) {
  try {
    const digest = sha256(readFileSync(join(ROOT, sweepFile), "utf8"));
    if (map.sources?.sweep?.sha256 && digest !== map.sources.sweep.sha256) {
      problems.push(`the map's ${sweepFile} hash does not match the committed sweep`);
    }
  } catch {
    problems.push(`the map names ${sweepFile}, which is not committed`);
  }
}
if (problems.length > 0) {
  console.error("check-share-map: FAIL");
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error("check-share-map: run `node bin/share-map.mjs` and review the diff");
  process.exit(1);
}
console.log(
  `check-share-map: ok (${map.coverage.evmAddresses.toLocaleString("en-US")} Base-EVM payees from ${sweepFile}, floor stated, zero excluded)`,
);

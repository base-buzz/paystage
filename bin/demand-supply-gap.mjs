#!/usr/bin/env node
/**
 * #1228 — compute the per-category ask-vs-supply ratio for x402, with both populations named.
 *
 *   node bin/demand-supply-gap.mjs                 # read the committed issue snapshot + newest capture,
 *                                                  # write docs/state/demand-supply.json and the console mirror
 *   node bin/demand-supply-gap.mjs --check         # verify the committed artifact is fresh and dates are within 7 days
 *   node bin/demand-supply-gap.mjs --issues <path> --capture <path> --out <path> --mirror <path>
 *
 * The classification rule, category set, caveats and computation live in `scripts/gen-demand-supply.mjs` so the
 * generator, the guard and the console tests cannot drift apart. The population and dates are written into the
 * artifact: `asOf` is the issue snapshot date, `capture.captureDate` is the capture date, and the issue and seller
 * populations are stated in `issueSource`, `capture` and `rule`.
 *
 * Exit 0 written/in sync · 1 invalid or dates >7 days apart · 2 missing input.
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const GENERATOR = join(ROOT, "scripts/gen-demand-supply.mjs");

const result = spawnSync(process.execPath, [GENERATOR, ...process.argv.slice(2)], { cwd: ROOT, stdio: "inherit" });
if (result.error) {
  console.error(`demand-supply-gap: ${result.error.message}`);
  process.exit(2);
}
process.exit(result.status ?? 1);

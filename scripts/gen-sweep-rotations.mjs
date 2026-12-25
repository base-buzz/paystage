#!/usr/bin/env node
/**
 * Generate the payee-rotation record from the committed host sweeps (#1137, paystage half).
 *
 *   node scripts/gen-sweep-rotations.mjs            # write the console mirror
 *   node scripts/gen-sweep-rotations.mjs --check    # re-derive; exit 1 when the mirror drifted
 *   node scripts/gen-sweep-rotations.mjs --dir <docs/state> --out <file.json> [--check]
 *
 * Static, no network. The only inputs are `docs/state/host-sweep-YYYY-MM-DD.json`; every count is
 * computed by `scripts/lib/sweep-rotations.mjs`, never typed here. The dated files are retained
 * alongside the mirror, so adding a sweep and re-running this is the whole update.
 *
 * Exit 0 written / in step · 1 drift or invalid record · 2 no dated sweep / unreadable input.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildRotationRecord,
  listSweeps,
  readSweep,
  rotationRecordProblems,
} from "./lib/sweep-rotations.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const value = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const check = argv.includes("--check");
const dir = resolve(value("dir", join(ROOT, "docs/state")));
const out = resolve(value("out", join(ROOT, "apps/console/src/lib/sweep-rotations.generated.json")));

const files = listSweeps(dir);
if (files.length === 0) {
  console.error(`gen-sweep-rotations: no dated host-sweep-*.json in ${dir} — a rotation needs two dated sweeps`);
  process.exit(2);
}
let record;
try {
  const sweeps = files.map((file) => ({ ...file, ...readSweep(file.path) }));
  record = buildRotationRecord(sweeps);
} catch (error) {
  console.error(`gen-sweep-rotations: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const problems = rotationRecordProblems(record);
if (problems.length > 0) {
  for (const problem of problems) console.error(`gen-sweep-rotations: ${problem}`);
  process.exit(1);
}
const text = `${JSON.stringify(record, null, 2)}\n`;

if (check) {
  if (!existsSync(out)) {
    console.error(`gen-sweep-rotations: ${out} is missing — run \`node scripts/gen-sweep-rotations.mjs\``);
    process.exit(1);
  }
  const published = readFileSync(out, "utf8");
  if (published !== text) {
    console.error("gen-sweep-rotations: the committed rotation record does not re-derive from docs/state/host-sweep-*.json");
    console.error("gen-sweep-rotations: re-run `node scripts/gen-sweep-rotations.mjs` and review the diff");
    process.exit(1);
  }
  console.log(
    `gen-sweep-rotations: ok — ${record.sweeps.length} dated sweep(s), pair ${record.pairs[0]?.from} → ${record.pairs.at(-1)?.to}, ` +
      `${record.hostsCompared.toLocaleString("en-US")} hosts with a payTo in both, ${record.line}`,
  );
  process.exit(0);
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, text);
console.log(
  `gen-sweep-rotations: wrote ${record.sweeps.length} dated sweep(s) — pair ${record.pairs[0]?.from} → ${record.pairs.at(-1)?.to}, ` +
    `${record.hostsCompared.toLocaleString("en-US")} hosts with a payTo in both, ${record.line}`,
);

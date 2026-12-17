#!/usr/bin/env node
/**
 * Publish the unclaimed hit rate's provenance as a committed artefact (#721).
 *
 * The row asks the price page to state the unclaimed hit rate **and its basis** — the hit rate, the median, the p90, the
 * file each came from and the date — with Wisconsin as the pilot's first state. Two measurements exist and are not
 * interchangeable, and only one of them has a committed artefact in this repo:
 *
 *  - **Oklahoma** (R704/R789) is committed in `data/r704` and `data/r789` and projected into
 *    `apps/console/src/lib/unclaimed-hit-rate.generated.json`;
 *  - **Wisconsin** (R69) exists only as a research note on the ops volume, which CI cannot read, so
 *    `scripts/fixtures/hit-rate-provenance.source.json` transcribes its figures with a verbatim quote for each.
 *
 * This generator turns the transcription plus the committed Oklahoma artefact into
 * `apps/console/src/lib/hit-rate-provenance.generated.json`. Every percentage is computed from its own numerator and
 * denominator; none is transcribed, and no row exists without its state, file and date.
 *
 *   node scripts/gen-hit-rate-provenance.mjs           # write the projection
 *   node scripts/gen-hit-rate-provenance.mjs --check   # exit 10 when the ids or values no longer re-derive
 *
 * Exit 0 written/in step · 10 out of step · 2 the source or the Oklahoma artefact is missing/invalid.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { artefactDriftProblems, deriveProvenance, sourceProblems } from "./lib/hit-rate-provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "scripts/fixtures/hit-rate-provenance.source.json");
const OKLAHOMA = join(ROOT, "apps/console/src/lib/unclaimed-hit-rate.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/hit-rate-provenance.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const sourcePath = process.env.PAYSTAGE_HIT_RATE_PROVENANCE_SOURCE
  ? resolve(process.env.PAYSTAGE_HIT_RATE_PROVENANCE_SOURCE)
  : SOURCE;

if (!existsSync(sourcePath)) {
  fail(2, `gen-hit-rate-provenance: no transcription at ${sourcePath} — R69's figures must be committed as JSON before they can be published`);
}

let source;
let oklahoma;
try {
  source = JSON.parse(readFileSync(sourcePath, "utf8"));
} catch (error) {
  fail(2, `gen-hit-rate-provenance: ${sourcePath} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
}
try {
  oklahoma = JSON.parse(readFileSync(OKLAHOMA, "utf8"));
} catch (error) {
  fail(2, `gen-hit-rate-provenance: ${OKLAHOMA.replace(`${ROOT}/`, "")} is unreadable — ${error instanceof Error ? error.message : String(error)}`);
}

const problems = sourceProblems(source);
if (problems.length > 0) {
  fail(2, `gen-hit-rate-provenance: ${sourcePath.replace(`${ROOT}/`, "")} is invalid:\n- ${problems.join("\n- ")}`);
}

let derived;
try {
  derived = deriveProvenance(source, oklahoma);
} catch (error) {
  fail(2, `gen-hit-rate-provenance: ${error instanceof Error ? error.message : String(error)}`);
}

const bytes = `${JSON.stringify(derived, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) {
    fail(10, `gen-hit-rate-provenance: ${OUT.replace(`${ROOT}/`, "")} is missing — run \`node scripts/gen-hit-rate-provenance.mjs\``);
  }
  /**
   * Compare by id set and value, never by bytes. The writer still emits this exact byte shape, but a formatter that
   * reindents the file or reorders keys must not turn the check red. The rows' ids are the identity, and a changed
   * value under the same id is caught by the per-id comparison, which the id set alone cannot see.
   */
  const committed = readFileSync(OUT, "utf8");
  if (committed !== bytes) {
    let published;
    try {
      published = JSON.parse(committed);
    } catch (error) {
      fail(
        10,
        `gen-hit-rate-provenance: ${OUT.replace(`${ROOT}/`, "")} is not JSON — ${error instanceof Error ? error.message : String(error)}. Run \`node scripts/gen-hit-rate-provenance.mjs\` and commit the result.`,
      );
    }
    const drift = artefactDriftProblems(published, derived);
    if (drift.length > 0) {
      fail(
        10,
        `gen-hit-rate-provenance: ${OUT.replace(`${ROOT}/`, "")} no longer re-derives from ${sourcePath.replace(`${ROOT}/`, "")}:\n- ${drift.join("\n- ")}\nRun \`node scripts/gen-hit-rate-provenance.mjs\` and commit the result.`,
      );
    }
  }
  console.log(
    `gen-hit-rate-provenance: ${derived.rows.length} figures · ${derived.pilot.state} is the pilot's first state · every row carries state, file and date`,
  );
  process.exit(0);
}

writeFileSync(OUT, bytes);
console.log(
  `gen-hit-rate-provenance: wrote ${derived.rows.length} figures to ${OUT.replace(`${ROOT}/`, "")} — ${derived.rows
    .filter((row) => row.kind === "rate")
    .map((row) => `${row.valueDisplay} ${row.state}`)
    .join(" · ")}`,
);

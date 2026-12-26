#!/usr/bin/env node
/**
 * Project R849's calldata transcription into the committed evidence the x402 share note reads (#2002).
 *
 * R849 measured the transaction calldata behind the penny band of the x402 share on 2026-12-25 and
 * recorded it in the row's source line. There is no machine-readable R849 file, and CI has no ops
 * mount, so `scripts/fixtures/x402-share-calldata.source.json` is the transcription: the window, the
 * band, one entry per calldata class with its selector and count, the settlement path, AX1 and the
 * other payees. Every percentage the page prints is re-derived here from those counts by the pure
 * module's `deriveEvidence()`; none is transcribed.
 *
 * This file is `.mjs` like its neighbours, so it keeps its own copy of the derivation and loads the
 * app module that carries the types at typecheck time. `check-x402-share.mjs` runs both derivations
 * on the same transcription and fails if they disagree, which is what keeps the copy honest.
 *
 *   node scripts/gen-x402-share-calldata.mjs           # write the generated evidence
 *   node scripts/gen-x402-share-calldata.mjs --check   # exit 10 when the committed bytes no longer re-derive
 *
 * `PAYSTAGE_CALLDATA_SOURCE` overrides the transcription path, so a doctored fixture can be run
 * through the generator without editing the committed one.
 *
 * Exit 0 written/in step · 10 out of step · 2 the source is missing or invalid.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveEvidence, sourceProblems } from "./lib/x402-share-calldata.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(ROOT, "scripts/fixtures/x402-share-calldata.source.json");
const OUT = join(ROOT, "apps/console/src/lib/x402-share-calldata.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const sourcePath = process.env.PAYSTAGE_CALLDATA_SOURCE ? resolve(process.env.PAYSTAGE_CALLDATA_SOURCE) : SOURCE;
const relative = (path) => path.replace(`${ROOT}/`, "");

if (!existsSync(sourcePath)) {
  fail(2, `gen-x402-share-calldata: no transcription at ${sourcePath} — R849's calldata counts must be committed as JSON before they can be published`);
}

let source;
try {
  source = JSON.parse(readFileSync(sourcePath, "utf8"));
} catch (error) {
  fail(2, `gen-x402-share-calldata: ${sourcePath} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
}

const problems = sourceProblems(source);
if (problems.length > 0) {
  fail(2, `gen-x402-share-calldata: ${relative(sourcePath)} is invalid:\n- ${problems.join("\n- ")}`);
}

let evidence;
try {
  evidence = deriveEvidence(source);
} catch (error) {
  fail(2, `gen-x402-share-calldata: ${error instanceof Error ? error.message : String(error)}`);
}

const bytes = `${JSON.stringify(evidence, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) fail(10, `gen-x402-share-calldata: ${relative(OUT)} is missing — run \`node scripts/gen-x402-share-calldata.mjs\``);
  if (readFileSync(OUT, "utf8") !== bytes) {
    fail(
      10,
      `gen-x402-share-calldata: ${relative(OUT)} no longer re-derives from ${relative(sourcePath)} — a figure was typed, a count drifted, or the witness changed. Run \`node scripts/gen-x402-share-calldata.mjs\` and commit the result.`,
    );
  }
  console.log(
    `gen-x402-share-calldata: ${evidence.classes.length} classes, ${evidence.transferWithAuthorization.count} of ${evidence.band.transfers} EIP-3009 re-derived from the committed transcription`,
  );
  process.exit(0);
}

writeFileSync(OUT, bytes);
console.log(
  `gen-x402-share-calldata: wrote ${relative(OUT)} (${evidence.transferWithAuthorization.sharePercent} EIP-3009, ${evidence.settlementPath.sharePercent} settlement path)`,
);

#!/usr/bin/env node
/**
 * Generate the registry half of `/state-of-x402` from the ops census (#1063).
 *
 * The page used to carry four literal strings and a typed `69.3%`; the census it named
 * (`ops/docs/state/census/2026-11.json`) is not in the ops tree. The only census there is `latest.json` (measured
 * 2026-12-01 from PayAI's discovery endpoint), so that is what this generator derives from. Its four rows have no
 * `version`, and the records that fact in the generated file instead of reprinting the old MCP Registry version
 * counts.
 *
 * Source selection, in order:
 *
 *   1. `--census <path>` (also `PAYSTAGE_REGISTRY_CENSUS`);
 *   2. `/work/ops/docs/state/census/latest.json` when the ops volume is mounted;
 *   3. `/work/.wt/ops-run/docs/state/census/latest.json` for the lane worktree;
 *   4. the committed gzipped copy under `scripts/fixtures/census/` (the row #1063 drop-if: CI can still derive the
 *      figures from the raw rows, not from a summary of them).
 *
 *   node scripts/gen-registry-census.mjs           # write the generated record
 *   node scripts/gen-registry-census.mjs --check   # exit 1 when the committed record is out of step
 *
 * Exit 0 written/in step · 1 out of step or invalid · 2 a source is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveRegistryCensus } from "./lib/registry-census.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPS_CENSUS = "/work/ops/docs/state/census/latest.json";
const OPS_WORKTREE_CENSUS = "/work/.wt/ops-run/docs/state/census/latest.json";
const FIXTURE_CENSUS = join(ROOT, "scripts/fixtures/census/latest.json.gz");
const OUT = join(ROOT, "apps/console/src/lib/registry-census.generated.json");
const CHECK = process.argv.includes("--check");

const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
};
const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const explicit = arg("census", process.env.PAYSTAGE_REGISTRY_CENSUS ?? null);
const sourcePath = explicit ?? [OPS_CENSUS, OPS_WORKTREE_CENSUS, FIXTURE_CENSUS].find((path) => existsSync(path));
if (!sourcePath || !existsSync(sourcePath)) {
  fail(2, `registry-census: no census at ${explicit ?? OPS_CENSUS} and no committed copy at ${FIXTURE_CENSUS}`);
}

let sourceText;
try {
  const bytes = readFileSync(sourcePath);
  sourceText = sourcePath.endsWith(".gz") ? gunzipSync(bytes).toString("utf8") : bytes.toString("utf8");
} catch (error) {
  fail(2, `registry-census: unreadable census — ${error instanceof Error ? error.message : String(error)}`);
}

// The logical name is the census file itself, not the compressed copy path, so a raw or gzipped read of the same
// snapshot produces byte-identical output.
const logicalName = basename(sourcePath).replace(/\.gz$/, "");
let record;
try {
  record = deriveRegistryCensus(sourceText, { file: logicalName });
} catch (error) {
  fail(1, `registry-census: the census cannot be derived — ${error instanceof Error ? error.message : String(error)}`);
}
const text = JSON.stringify(record, null, 2) + "\n";
const outPath = arg("out", OUT);

if (CHECK) {
  if (!existsSync(outPath)) fail(1, `registry-census: ${outPath} is missing — run node scripts/gen-registry-census.mjs`);
  const committed = readFileSync(outPath, "utf8");
  if (committed !== text) {
    fail(1, `registry-census: ${outPath} is out of step with ${sourcePath} — run node scripts/gen-registry-census.mjs`);
  }
  console.log(
    `registry-census: in step — ${record.registry.servers} servers from ${record.registry.rows} rows, ` +
      `${record.registry.remoteSharePercent} remote, source ${record.source.file}@${record.source.measuredDate}`,
  );
} else {
  writeFileSync(outPath, text);
  console.log(
    `registry-census: wrote ${outPath} — ${record.registry.servers} servers from ${record.registry.rows} rows, ` +
      `${record.registry.remoteSharePercent} remote, source ${record.source.file}@${record.source.measuredDate} ` +
      `(${record.source.sha256.slice(0, 12)})`,
  );
}

#!/usr/bin/env node
/**
 * Generate the registry half of `/state-of-x402` from a census file (#1063).
 *
 * The page used to carry four literal strings and a typed `69.3%`. This script derives them instead: the census
 * date, the four figures, the version counts, `rows − duplicates = servers`, and `remote / servers`. The page renders
 * `copy.stats` and `copy.description` from the output, so a reader sees the same computed percentage everywhere.
 *
 * Source selection, in order:
 *
 *   1. `--census <path>`;
 *   2. `/work/ops/docs/state/census/2026-11.json`, when the ops volume is mounted;
 *   3. `apps/console/src/lib/registry-census.source.json`, the committed copy.
 *
 * Step 3 is row #1063's drop-if: the ops census volume holds only the 2026-12 x402 seller census, not the 2026-11-15
 * MCP Registry snapshot the page cites, so the surviving figures were copied into the committed source with their date
 * and are hashed into the generated record. If a real raw census is supplied (a `servers` array), every count is
 * re-derived from its rows instead.
 *
 *   node scripts/gen-registry-census.mjs           # write the generated record
 *   node scripts/gen-registry-census.mjs --check   # exit 1 when the committed record is out of step
 *
 * Exit 0 written/in step · 1 out of step or invalid · 2 a source is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRegistryCensus } from "./lib/registry-census.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPS_CENSUS = "/work/ops/docs/state/census/2026-11.json";
const COMMITTED_SOURCE = join(ROOT, "apps/console/src/lib/registry-census.source.json");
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

const explicit = arg("census", null);
const sourcePath = explicit ?? (existsSync(OPS_CENSUS) ? OPS_CENSUS : COMMITTED_SOURCE);
if (!existsSync(sourcePath)) {
  fail(2, `registry-census: no census at ${sourcePath} and no committed copy at ${COMMITTED_SOURCE}`);
}

let sourceText;
try {
  sourceText = readFileSync(sourcePath, "utf8");
} catch (error) {
  fail(2, `registry-census: unreadable census — ${error instanceof Error ? error.message : String(error)}`);
}

let record;
try {
  record = buildRegistryCensus(sourceText, { file: basename(sourcePath) });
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
    `registry-census: in step — ${record.registry.servers} servers from ${record.registry.rows} rows, ${record.registry.remoteSharePercent} remote, source ${record.source.file}@${record.source.measuredAt}`,
  );
} else {
  writeFileSync(outPath, text);
  console.log(
    `registry-census: wrote ${outPath} — ${record.registry.servers} servers from ${record.registry.rows} rows, ${record.registry.remoteSharePercent} remote, source ${record.source.file}@${record.source.measuredAt} (${record.source.sha256.slice(0, 12)})`,
  );
}

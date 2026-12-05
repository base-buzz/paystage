#!/usr/bin/env node
/**
 * Append a captured market-series line only after its own stored input re-derives it (#726).
 *
 * The daily capture in `/work/ops` writes one row per UTC day and stores the provider snapshot it summed. R77
 * discovered the series had been captured for three days without keeping that input, so those lines can never be
 * re-derived. From R77 onward every row carries `snapshot` / `snapshotSha256`; this generator is the repo-side gate
 * that makes the rule enforceable: **a candidate row is appended only if `market-from-snapshot` reproduces it from
 * the referenced snapshot, within the stated tolerance, and a refusal names the diverging field and both values.**
 *
 *   node scripts/gen-market-series.mjs --append <candidate.json>
 *   node scripts/gen-market-series.mjs --append <candidate.json> --verify   # check, write nothing
 *   node scripts/gen-market-series.mjs --append <candidate.json> --snapshot <file>
 *
 * `--source` overrides the committed copy (default `apps/console/src/lib/market-observatory.source.json`), which is
 * what the tests use so no fixture can touch the real series. `--snapshot` overrides the row's own `snapshot`
 * reference, for a test or a local file. Exit 0 appended/verified · 1 refused · 2 unreadable input.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REDERIVE_TOLERANCE,
  REDERIVE_TOLERANCE_REASON,
  formatDivergence,
  verifyLineAgainstSnapshot,
} from "./lib/market-from-snapshot.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = resolve(ROOT, "apps/console/src/lib/market-observatory.source.json");
const USAGE =
  "usage: node scripts/gen-market-series.mjs --append <candidate.json> [--source <series.jsonl>] [--snapshot <snapshot.json[.gz]>] [--verify]";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const candidatePath = value("--append");
if (!candidatePath) fail(2, USAGE);
const sourcePath = value("--source") ? resolve(value("--source")) : SOURCE;
const snapshotOverride = value("--snapshot") ? resolve(value("--snapshot")) : undefined;
const verifyOnly = flag("--verify");

if (!existsSync(candidatePath)) fail(2, `market-series: no candidate at ${candidatePath}`);

let candidate;
try {
  candidate = JSON.parse(readFileSync(candidatePath, "utf8"));
} catch (error) {
  fail(2, `market-series: candidate is not readable JSON: ${error instanceof Error ? error.message : String(error)}`);
}
if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
  fail(2, "market-series: the candidate line is not an object");
}
if (typeof candidate.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(candidate.at)) {
  fail(2, "market-series: the candidate line has no usable `at` date");
}
if (typeof candidate.snapshot !== "string" && snapshotOverride === undefined) {
  fail(1, `market-series: refusing to append ${candidate.at} — the line carries no \`snapshot\`, so it cannot be re-derived`);
}

const verification = verifyLineAgainstSnapshot(candidate, {
  snapshotPath: snapshotOverride,
  candidateDir: dirname(resolve(candidatePath)),
  root: ROOT,
  tolerance: REDERIVE_TOLERANCE,
});

if (!verification.ok) {
  const where = verification.path ?? candidate.snapshot ?? "(no snapshot)";
  console.error(`market-series: refusing to append ${candidate.at} — the stored input ${where} does not re-derive the line`);
  if (verification.status === "unverifiable") {
    console.error(`  ${verification.reason}`);
  } else {
    for (const divergence of verification.divergences) console.error(`  ${formatDivergence(divergence)}`);
  }
  console.error(`market-series: re-derivation tolerance is ${(REDERIVE_TOLERANCE * 100).toFixed(1)}% — ${REDERIVE_TOLERANCE_REASON}`);
  process.exit(1);
}

if (verifyOnly) {
  console.log(
    `market-series: ${candidate.at} reproduces from ${verification.path} (tolerance ${(REDERIVE_TOLERANCE * 100).toFixed(1)}%)`,
  );
  process.exit(0);
}

const lines = existsSync(sourcePath)
  ? readFileSync(sourcePath, "utf8").split("\n").filter((line) => line.trim() !== "")
  : [];
const byDate = new Map();
for (const [index, line] of lines.entries()) {
  let row;
  try {
    row = JSON.parse(line);
  } catch (error) {
    fail(2, `market-series: source line ${index + 1} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof row.at !== "string") fail(2, `market-series: source line ${index + 1} has no \`at\``);
  byDate.set(row.at, row);
}
// One line per UTC day: a re-capture replaces that day's row, exactly like the ops capture.
byDate.set(candidate.at, candidate);
const next = [...byDate.values()]
  .sort((a, b) => String(a.at).localeCompare(String(b.at)))
  .map((row) => JSON.stringify(row))
  .join("\n");

const temporary = `${sourcePath}.tmp`;
writeFileSync(temporary, `${next}\n`);
renameSync(temporary, sourcePath);
console.log(
  `market-series: appended ${candidate.at} after re-deriving it from ${verification.path} (tolerance ${(REDERIVE_TOLERANCE * 100).toFixed(1)}%)`,
);

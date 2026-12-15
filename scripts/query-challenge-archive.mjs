#!/usr/bin/env node
/**
 * Query the raw 402 challenge archive by host and date (#1200).
 *
 *   node scripts/query-challenge-archive.mjs --host example.com
 *   node scripts/query-challenge-archive.mjs --host example.com --date 2026-12-15
 *   node scripts/query-challenge-archive.mjs --from 2026-12-01 --to 2026-12-15 --host example.com
 *   node scripts/query-challenge-archive.mjs --manifest
 *   node scripts/query-challenge-archive.mjs --prune
 *
 * Prints the archived challenge entries verbatim as a JSON array (or the per-day manifest with
 * `--manifest`). `--prune` drops day directories older than the 90-day retention window. Read-only
 * except for `--prune`. Exit 0 found/printed · 1 archive invalid or query failed · 2 bad arguments.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_ARCHIVE_ROOT,
  auditChallengeArchive,
  pruneArchive,
  queryArchive,
} from "./lib/challenge-archive.mjs";

const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const flag = (name) => args.includes(`--${name}`);

const root = value("root") ? resolve(value("root")) : DEFAULT_ARCHIVE_ROOT;
const host = value("host") ?? null;
const date = value("date") ?? null;
const from = value("from") ?? null;
const to = value("to") ?? null;

if (flag("prune")) {
  const result = pruneArchive({ root });
  console.log(JSON.stringify({ pruned: result.removed, cutoff: result.cutoff, retentionDays: result.retentionDays }, null, 2));
  process.exit(0);
}

if (flag("manifest")) {
  const manifestPath = join(root, "manifest.json");
  if (!existsSync(manifestPath)) {
    console.error(`query-challenge-archive: no manifest at ${manifestPath}`);
    process.exit(1);
  }
  const audit = auditChallengeArchive(root);
  if (!audit.ok) {
    for (const problem of audit.problems) console.error(`  FAIL ${problem}`);
    process.exit(1);
  }
  console.log(readFileSync(manifestPath, "utf8").trimEnd());
  process.exit(0);
}

if (args.includes("--help") || args.includes("-h")) {
  console.log("usage: node scripts/query-challenge-archive.mjs [--host <host>] [--date YYYY-MM-DD] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--root <dir>] [--manifest] [--prune]");
  process.exit(0);
}

try {
  const entries = queryArchive({ root, host, date, from, to });
  console.log(JSON.stringify(entries, null, 2));
} catch (error) {
  console.error(`query-challenge-archive: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

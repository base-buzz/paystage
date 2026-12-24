#!/usr/bin/env node
/**
 * Shipped-changes query (#1952).
 *
 *   node scripts/shipped-changes.mjs                 # last 7 days, JSON rows
 *   node scripts/shipped-changes.mjs --days 7 --json
 *   node scripts/shipped-changes.mjs --as-of 2026-12-24T12:00:00Z
 *
 * Every row is one user-visible change (conventional feat/fix/perf prefix and a path under
 * apps/, packages/, integrations/ or launch/) with:
 *   date, sha, subject, surface, row            — the required fields
 *   type, scope, surfaces, tag, tags, changelog — derived joins to tags and CHANGELOG where they exist
 *
 * Exit 0 rows printed · 2 git or arguments unreadable.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectShippedChanges, DEFAULT_DAYS } from "./lib/shipped-changes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const flag = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};

const repo = flag("repo", ROOT);
const asOf = flag("as-of", new Date().toISOString());
const days = Number(flag("days", String(DEFAULT_DAYS)));
const since = flag("since", null);
const until = flag("until", null);

if (!Number.isFinite(days) || days <= 0) {
  console.error("shipped-changes: --days must be a positive number");
  process.exit(2);
}

try {
  const rows = collectShippedChanges({ repo, days, asOf, since, until });
  if (process.argv.includes("--ndjson")) {
    for (const row of rows) console.log(JSON.stringify(row));
  } else {
    console.log(JSON.stringify(rows, null, 2));
  }
} catch (error) {
  console.error(`shipped-changes: ${error.message}`);
  process.exit(2);
}

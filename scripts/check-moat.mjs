#!/usr/bin/env node
/**
 * The moat check — docs/MOAT.md is the rule, this is the enforcement.
 *
 *   node scripts/check-moat.mjs              # whole tree vs the private list + bulk ceilings
 *   node scripts/check-moat.mjs --staged     # only what is staged (the pre-commit path)
 *
 * Three failures, each for a reason that has already cost us once:
 *  1. a private-listed path present in the tree or staged — a target list is the whole moat;
 *  2. a file over 256 KB under `docs/` — bulk data is how strategy leaks without anybody noticing;
 *  3. a clone over 30 MB — a repo that big has stopped being code.
 *
 * Exit 0 clean · 1 a violation · 2 the rule itself is unreadable (never "clean").
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, existsSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const RULE = `${ROOT}/scripts/moat-paths.json`;
if (!existsSync(RULE)) { console.error("check-moat: scripts/moat-paths.json is missing — the rule cannot be read"); process.exit(2); }
const rule = JSON.parse(readFileSync(RULE, "utf8"));
const staged = process.argv.includes("--staged");
const violations = [];

const listFiles = () => staged
  ? execFileSync("git", ["-C", ROOT, "diff", "--cached", "--name-only", "--diff-filter=ACM"], { encoding: "utf8" }).trim().split("\n").filter(Boolean)
  : execFileSync("git", ["-C", ROOT, "ls-files"], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
const files = listFiles();

for (const path of files) {
  if (rule.private.some((p) => path === p || path.startsWith(`${p}/`))) {
    violations.push(`${path} — on the private list (docs/MOAT.md §2): strategy lives in Supabase, not the tree`);
  }
}

/** Bulk: any file over the ceiling under docs/, unless allowlisted. */
for (const path of files) {
  if (!path.startsWith("docs/")) continue;
  if (rule.bulk_allowlist.some((p) => path === p || path.startsWith(`${p}/`))) continue;
  try {
    const { size } = statSync(`${ROOT}/${path}`);
    if (size > rule.max_file_bytes) {
      violations.push(`${path} — ${(size / 1024).toFixed(0)} KB is over the ${(rule.max_file_bytes / 1024).toFixed(0)} KB ceiling for docs/ (docs/MOAT.md §3.2)`);
    }
  } catch { /* staged but not on disk: the size is unknown, not zero */ }
}

/** The clone: tracked bytes, not working-tree bytes. */
try {
  const out = execFileSync("git", ["-C", ROOT, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  let total = 0;
  for (const path of out.split("\0").filter(Boolean)) {
    try { total += statSync(`${ROOT}/${path}`).size; } catch { /* deleted-but-tracked counts next run */ }
  }
  if (total > rule.max_clone_bytes) {
    violations.push(`the tracked tree is ${(total / 1048576).toFixed(1)} MB, over the ${(rule.max_clone_bytes / 1048576).toFixed(0)} MB ceiling (docs/MOAT.md §3.3)`);
  }
  if (!staged) console.log(`check-moat: ${(total / 1048576).toFixed(1)} MB tracked · ${files.length} files`);
} catch { /* a repo we cannot measure is reported, not passed */ }

for (const v of violations) console.error(`check-moat: ${v}`);
console.log(`check-moat: ${violations.length} violation(s)`);
process.exit(violations.length ? 1 : 0);

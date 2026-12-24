#!/usr/bin/env node
/**
 * Guard for the shipped-changes query (#1952).
 *
 *   node scripts/check-shipped-changes.mjs
 *   node scripts/check-shipped-changes.mjs --json
 *   node scripts/check-shipped-changes.mjs --repo <dir> --as-of <iso> [--rows <file>]
 *
 * What it proves:
 *   1. `scripts/shipped-changes.mjs` returns rows for the last 7 days, with the required fields
 *      (date, sha, subject, surface, row) and no row outside the window.
 *   2. Every feat/fix/perf commit touching a user surface (`apps/`, `packages/`,
 *      `integrations/`, `launch/`) in the window is recorded as a row. An unrecorded
 *      feat/fix on a user surface fails the check, naming the commit.
 *
 * Exit 0 covered · 1 unrecorded/stale row · 2 cannot read git or the query.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseConventionalSubject, rowIdFromSubject, surfaceOfPath } from "./lib/shipped-changes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const QUERY = join(ROOT, "scripts", "shipped-changes.mjs");
const VISIBLE = new Set(["feat", "fix", "perf"]);
const SURFACE_DIRS = ["apps", "packages", "integrations", "launch"];
const DAY_MS = 24 * 60 * 60 * 1000;

const flag = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : fallback;
};

const repo = resolve(flag("repo", ROOT));
const days = Number(flag("days", "7"));
const asOfText = flag("as-of", new Date().toISOString());
const rowsFile = flag("rows", null);
const asJson = process.argv.includes("--json");

function failUnreadable(message) {
  if (asJson) console.log(JSON.stringify({ ok: false, error: message }, null, 2));
  else console.error(`check-shipped-changes: ${message}`);
  process.exit(2);
}

const asOfMs = new Date(asOfText).getTime();
if (!Number.isFinite(days) || days <= 0) failUnreadable("--days must be a positive number");
if (!Number.isFinite(asOfMs)) failUnreadable(`invalid --as-of ${asOfText}`);
const sinceMs = asOfMs - days * DAY_MS;

function git(args) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function isSurfacePath(file) {
  return SURFACE_DIRS.some((dir) => file.startsWith(`${dir}/`));
}

/** Independently enumerate the user-surface feat/fix/perf commits the query is expected to record. */
function expectedChanges() {
  let raw;
  try {
    raw = git(["log", "--no-merges", `--since=${new Date(sinceMs).toISOString()}`, "--format=%H%x1f%ct%x1f%s%x1e", "HEAD"]);
  } catch (error) {
    failUnreadable(`cannot read git log in ${repo} (${error.message})`);
  }
  const expected = [];
  for (const record of raw.split("\x1e")) {
    const cleaned = record.replace(/^\r?\n/, "");
    if (!cleaned.trim()) continue;
    const [sha, ctRaw, subjectRaw] = cleaned.split("\x1f");
    const offset = Number(ctRaw);
    if (!sha || !Number.isFinite(offset)) continue;
    const ms = offset * 1000;
    if (ms < sinceMs || ms > asOfMs) continue;
    const subject = (subjectRaw ?? "").trim();
    const conventional = parseConventionalSubject(subject);
    if (!conventional || !VISIBLE.has(conventional.type)) continue;
    let files;
    try {
      files = git(["show", "--pretty=format:", "--name-only", "--no-renames", sha])
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
    } catch (error) {
      failUnreadable(`cannot read files for ${sha} (${error.message})`);
    }
    if (!files.some(isSurfacePath)) continue;
    expected.push({
      sha,
      date: new Date(ms).toISOString().slice(0, 10),
      subject,
      type: conventional.type,
      row: rowIdFromSubject(subject),
      surfaces: [...new Set(files.map(surfaceOfPath).filter(Boolean))].sort(),
    });
  }
  return expected;
}

let rows;
if (rowsFile) {
  try {
    const parsed = JSON.parse(readFileSync(resolve(rowsFile), "utf8"));
    rows = Array.isArray(parsed) ? parsed : parsed.rows;
    if (!Array.isArray(rows)) throw new Error("rows file is not an array or {rows:[...]}");
  } catch (error) {
    failUnreadable(`cannot read --rows ${rowsFile} (${error.message})`);
  }
} else {
  try {
    const out = execFileSync(process.execPath, [QUERY, "--repo", repo, "--days", String(days), "--as-of", asOfText], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120_000,
    });
    rows = JSON.parse(out);
  } catch (error) {
    failUnreadable(`shipped-changes query failed (${String(error.stderr ?? error.message).trim().slice(0, 200)})`);
  }
}

if (!Array.isArray(rows)) failUnreadable("shipped-changes query did not return a JSON array");

const problems = [];
const expected = expectedChanges();
if (expected.length === 0) {
  problems.push(`the query returns no user-visible changes in the last ${days} days (${new Date(sinceMs).toISOString()} .. ${new Date(asOfMs).toISOString()})`);
}

const expectedBySha = new Map(expected.map((entry) => [entry.sha, entry]));
const rowsBySha = new Map();
for (const row of rows) {
  if (!row || typeof row !== "object") {
    problems.push("row is not an object");
    continue;
  }
  for (const field of ["date", "sha", "subject", "surface", "row"]) {
    if (!(field in row)) problems.push(`row ${row.sha ?? "<no sha>"} is missing required field ${field}`);
  }
  if (typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
    problems.push(`row ${row.sha ?? "<no sha>"} has invalid date ${JSON.stringify(row.date)}`);
  }
  if (typeof row.sha !== "string" || !/^[0-9a-f]{40}$/.test(row.sha)) {
    problems.push(`row ${row.sha ?? "<no sha>"} has invalid sha`);
    continue;
  }
  if (typeof row.subject !== "string" || !row.subject.trim()) problems.push(`row ${row.sha} has no subject`);
  if (typeof row.surface !== "string" || !row.surface.trim()) problems.push(`row ${row.sha} has no surface`);
  if (row.row !== null && !Number.isInteger(row.row)) problems.push(`row ${row.sha} has invalid row id ${JSON.stringify(row.row)}`);
  if (rowsBySha.has(row.sha)) problems.push(`row ${row.sha} is duplicated`);
  rowsBySha.set(row.sha, row);

  const wanted = expectedBySha.get(row.sha);
  if (!wanted) {
    problems.push(`row ${row.sha} is not a user-surface feat/fix/perf commit in the last ${days} days (${row.date} ${row.subject})`);
  } else if (row.date !== wanted.date) {
    problems.push(`row ${row.sha} date ${row.date} does not match commit date ${wanted.date}`);
  }
}

for (const entry of expected) {
  if (rowsBySha.has(entry.sha)) continue;
  problems.push(`unrecorded ${entry.type} on a user surface: ${entry.sha.slice(0, 7)} ${entry.date} ${entry.subject} [${entry.surfaces.join(", ")}]`);
}

if (asJson) {
  console.log(JSON.stringify({
    ok: problems.length === 0,
    repo,
    window: { days, since: new Date(sinceMs).toISOString(), until: new Date(asOfMs).toISOString() },
    expected: expected.length,
    rows: rows.length,
    problems,
  }, null, 2));
} else if (problems.length === 0) {
  console.log(`check-shipped-changes: ${rows.length} user-visible change(s) in the last ${days} days, all recorded (${new Date(sinceMs).toISOString()} .. ${new Date(asOfMs).toISOString()})`);
} else {
  console.error(`check-shipped-changes: ${problems.length} problem(s):`);
  for (const problem of problems) console.error(`  ${problem}`);
}
process.exit(problems.length === 0 ? 0 : 1);

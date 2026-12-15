#!/usr/bin/env node
/**
 * The weekly process retrospective (#1207) — read-only, cause counts, at most two row proposals.
 *
 *   node scripts/merge-retrospective.mjs                         # default: merge, last 7 days, human report
 *   node scripts/merge-retrospective.mjs --process merge --json  # machine report
 *   node scripts/merge-retrospective.mjs --events /path/events.jsonl --days 7
 *   node scripts/merge-retrospective.mjs --process probe-sweep --events /path/sweep.jsonl
 *   node scripts/merge-retrospective.mjs --list-processes
 *
 * The merge log is `bin/merge-queue.mjs`'s event shape (one `loop.events` row per pop, outcome `lane_merged` /
 * `lane_refused` / `lane_killed`, with `reason.why` and `reason.paths`). The other four processes use their own
 * logs with the same shape: `at` plus a `cause` (or `outcome`/`why`), and the template classifies them by cause.
 *
 * **It is read-only by design.** It never imports `node:child_process`, never writes a file, never merges, never
 * pushes, never edits the queue or `docs/backlog.md`. Its output is a row proposal printed for the CoS; adopting a
 * proposal is the normal row path. The recursion guard lives in `scripts/lib/retrospective.mjs` and the runbook
 * `docs/runbooks/merge-retrospective.md`, and `scripts/check-merge-retrospective.mjs` fails if this script gains a
 * write or a git mutation.
 *
 * Exit: 0 report produced (including a zero-event week) · 2 usage/unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_WINDOW_DAYS,
  PROCESS_NAMES,
  buildReport,
  formatReport,
  parseEvents,
} from "./lib/retrospective.mjs";

const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const arg = (name, fallback = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const allArgs = (name) => {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === name && argv[i + 1] && !argv[i + 1].startsWith("--")) out.push(argv[i + 1]);
  }
  return out;
};

if (has("--help") || has("-h")) {
  console.log(`Usage: node scripts/merge-retrospective.mjs [options]

  --process <name>    ${PROCESS_NAMES.join(" | ")} (default: merge)
  --events <path>     log file; repeatable (default: the merge queue's events file on this host)
  --days <n>          weekly window length (default: ${DEFAULT_WINDOW_DAYS})
  --since <iso>       explicit window start (instead of --days)
  --until <iso>       explicit window end (default: now)
  --now <iso>         the clock, for a deterministic report
  --json              emit the machine report instead of the text report
  --list-processes    print the five processes and their default log paths

Read-only: it never merges, pushes, commits, or edits any file.`);
  process.exit(0);
}

if (has("--list-processes")) {
  for (const name of PROCESS_NAMES) {
    console.log(`${name}\t${process.env[envName(name)] ?? defaultLogPaths(name).join(", ")}`);
  }
  process.exit(0);
}

function envName(name) {
  return `RETROSPECTIVE_${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_LOG`;
}

/**
 * The merge queue writes one JSONL file in each repo's git common dir. On this host those are
 * `/work/ops/.git/merge-queue-events.jsonl` and `/work/paystage/.git/merge-queue-events.jsonl`.
 * The other four processes keep their logs under the operator's state directory.
 */
function defaultLogPaths(name) {
  if (name === "merge") {
    return [
      "/work/ops/.git/merge-queue-events.jsonl", // hardcoded-path-ok
      "/work/paystage/.git/merge-queue-events.jsonl", // hardcoded-path-ok
    ];
  }
  return [`/work/ops/docs/state/retrospective/${name}.jsonl`]; // hardcoded-path-ok
}

const processName = arg("--process", "merge");
if (!PROCESS_NAMES.includes(processName)) {
  console.error(`merge-retrospective: unknown process "${processName}" — expected one of ${PROCESS_NAMES.join(", ")}`);
  process.exit(2);
}

const daysArg = arg("--days", null);
const days = daysArg === null ? DEFAULT_WINDOW_DAYS : Number(daysArg);
if (!Number.isFinite(days) || days <= 0) {
  console.error(`merge-retrospective: --days must be a positive number, got "${daysArg}"`);
  process.exit(2);
}

const explicitEvents = allArgs("--events");
const envEvents = process.env[envName(processName)];
const paths = explicitEvents.length
  ? explicitEvents.map((p) => resolve(p))
  : envEvents
    ? envEvents.split(process.platform === "win32" ? ";" : ":").filter(Boolean).map((p) => resolve(p))
    : defaultLogPaths(processName);

const events = [];
const sources = [];
const badLines = [];
const missing = [];
for (const path of paths) {
  if (!existsSync(path)) {
    missing.push(path);
    continue;
  }
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    console.error(`merge-retrospective: cannot read ${path}: ${error.code ?? error.message}`);
    process.exit(2);
  }
  const parsed = parseEvents(text);
  sources.push({ path, lines: parsed.events.length + parsed.badLines.length });
  events.push(...parsed.events);
  for (const bad of parsed.badLines) badLines.push({ ...bad, source: path });
}

if (missing.length && !has("--json")) {
  for (const path of missing) console.error(`merge-retrospective: no log at ${path} — counted as zero events`);
}

const nowArg = arg("--now", null);
const now = nowArg ? new Date(nowArg) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`merge-retrospective: --now is not a date: "${nowArg}"`);
  process.exit(2);
}
const since = arg("--since", null);
const until = arg("--until", null);
for (const [flag, value] of [["--since", since], ["--until", until]]) {
  if (value !== null && Number.isNaN(Date.parse(value))) {
    console.error(`merge-retrospective: ${flag} is not a date: "${value}"`);
    process.exit(2);
  }
}

const report = buildReport({
  process: processName,
  events,
  sources,
  badLines,
  now,
  days,
  since,
  until,
});
report.missing_logs = missing;

if (has("--json")) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
else process.stdout.write(`${formatReport(report)}\n`);
process.exit(0);

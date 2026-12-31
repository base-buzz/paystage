/**
 * Per-step timing ledger for the rich pre-push hook (2026-12-31).
 *
 * Tonight's measurement: one one-commit push spent **933 s**, of which 489 steps summed to **861 s**, run
 * sequentially in one Node process (`execFileSync` in a loop) — about one core of a 36-thread box. Nobody could
 * say that from the terminal output alone, because `ci-local` prints whole seconds per step and nothing kept
 * them. This module is the record: one JSON line per step, in the **main checkout** (`docs/state/`), never in a
 * lane worktree (a record that dies with the tree is not a record).
 *
 * Fields, one line per step:
 *
 *   at        ISO-8601 UTC
 *   sha       the commit being gated (short or full)
 *   treeSha   `git rev-parse <sha>^{tree}` — the key the pass-reuse lookup uses
 *   step      the label (`ci-local` prints the same label on the `ok` line)
 *   ms        wall milliseconds
 *   cpuMs     CPU milliseconds for the step, or null when it was not measurable (see `cpuMeasured`)
 *   ok        boolean
 *   parallel  true when the step ran inside a concurrent pool
 *   mode      `sequential` | `pool`
 *   runId     groups one hook run, so `--timings` can print the latest run rather than a lifetime average
 *   source    `hook` (the hook's own checks) | `ci-local` | `recovered` (forensics)
 *
 * CPU is measured from `/proc/self/stat`: fields 15/16 are this process, 17/18 are its **reaped children**.
 * A synchronous `execFileSync` reaps the child, so the delta of cutime+cstime is the child's own CPU (plus
 * anything it reaped itself). A concurrently-spawned child is not reaped by this process at the moment we can
 * read it, so `cpuMs` is `null` there and `cpuMeasured` says so — an invented number would be worse than a gap.
 *
 * Failure policy: the ledger is observability, not a gate. An unwritable state directory prints one warning and
 * the push continues; a gate that fails because its log is read-only is a gate nobody keeps.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const TIMINGS_REL = "docs/state/pre-push-timings.jsonl";
export const TIMINGS_SCHEMA_VERSION = 1;

/** Ledger path: the owning checkout's state file, never a lane worktree's. `PAYSTAGE_PREPUSH_TIMINGS` overrides. */
export function timingsPath(root, env = process.env) {
  if (env.PAYSTAGE_PREPUSH_TIMINGS) return env.PAYSTAGE_PREPUSH_TIMINGS;
  return join(mainCheckoutFor(root), TIMINGS_REL);
}

/** The main checkout that owns `root`: `<repo>/.git`'s parent; falls back to `root` outside a repository. */
export function mainCheckoutFor(root) {
  try {
    const common = execFileSync("git", ["-C", root, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
      timeout: 10_000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    return dirname(common);
  } catch {
    return root;
  }
}

/** One id per hook run; the same value goes into every line that run writes. */
export function newRunId(now = Date.now()) {
  return `run-${new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z/, "Z")}-${process.pid}`;
}

/** Append one step record. Returns false when the ledger could not be written (after one warning). */
export function recordStepTiming(
  { root, sha = null, treeSha = null, step, ms, cpuMs = null, ok = false, parallel = false,
    mode = "sequential", runId = null, source = "hook", recovered = false, extra = null,
    at = new Date().toISOString(), env = process.env, log = (line) => console.log(line) },
) {
  if (typeof step !== "string" || !step.trim()) throw new Error("a timing record needs a step label");
  const entry = {
    schema: TIMINGS_SCHEMA_VERSION,
    at,
    runId,
    sha,
    treeSha,
    step: step.trim(),
    ms: Math.max(0, Math.round(Number(ms) || 0)),
    cpuMs: cpuMs === null || cpuMs === undefined ? null : Math.max(0, Math.round(Number(cpuMs) || 0)),
    cpuMeasured: cpuMs !== null && cpuMs !== undefined,
    ok: ok === true,
    parallel: parallel === true,
    mode,
    source,
    ...(recovered ? { recovered: true } : {}),
    ...(extra && typeof extra === "object" ? extra : {}),
  };
  const path = timingsPath(root, env);
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
    return true;
  } catch (error) {
    log(`pre-push: timings not recorded (${path}: ${String(error?.message ?? error).slice(0, 120)})`);
    return false;
  }
}

/** Every readable row, with malformed lines kept as `{ malformed: true, raw }` so they cannot hide. */
export function readTimings(root, env = process.env) {
  const path = timingsPath(root, env);
  if (!existsSync(path)) return { path, rows: [], missing: true };
  try {
    const rows = readFileSync(path, "utf8").split("\n").filter((line) => line.trim()).map((line) => {
      try {
        const row = JSON.parse(line);
        return typeof row === "object" && row !== null ? { ...row, malformed: false } : { malformed: true, raw: line };
      } catch {
        return { malformed: true, raw: line };
      }
    });
    return { path, rows, missing: false };
  } catch (error) {
    return { path, rows: [], missing: false, unreadable: String(error?.message ?? error) };
  }
}

/** The latest run id in the ledger, or null. */
export function latestRunId(rows) {
  const ids = (rows ?? []).map((row) => row?.runId).filter((id) => typeof id === "string" && id);
  return ids.length ? ids[ids.length - 1] : null;
}

/** Rows of one run (or the latest run when `runId` is null), malformed rows dropped. */
export function runRows(rows, runId = null) {
  const usable = (rows ?? []).filter((row) => row && !row.malformed && typeof row.step === "string");
  const id = runId ?? latestRunId(usable);
  if (id === null) return usable;
  return usable.filter((row) => row.runId === id);
}

/** Top `n` steps by wall time, descending. Ties fall back to CPU then label so the table is stable. */
export function topByWall(rows, n = 10) {
  return [...(rows ?? [])]
    .sort((a, b) => (Number(b.ms) - Number(a.ms)) || (Number(b.cpuMs ?? 0) - Number(a.cpuMs ?? 0)) || String(a.step).localeCompare(String(b.step)))
    .slice(0, n);
}

export function summarizeRows(rows) {
  const list = rows ?? [];
  const wall = list.reduce((sum, row) => sum + (Number(row.ms) || 0), 0);
  const cpu = list.reduce((sum, row) => sum + (Number(row.cpuMs) || 0), 0);
  const failed = list.filter((row) => row.ok === false).length;
  const concurrent = list.filter((row) => row.parallel === true).length;
  return { steps: list.length, wallMs: wall, cpuMs: cpu, failed, concurrent, wallSeconds: Math.round(wall / 1000) };
}

/** A human table of the top `n` steps; the report's numbers come from here, not from memory. */
export function formatTopTable(rows, { n = 10, title = "top steps by wall time" } = {}) {
  const top = topByWall(rows, n);
  if (top.length === 0) return `pre-push timings: ${title} — no recorded steps`;
  const lines = [`pre-push timings: ${title} (${top.length} of ${summarizeRows(rows).steps} steps)`];
  const header = ["#", "wall", "cpu", "par", "step"];
  lines.push(header.map((cell, i) => (i === 0 ? cell.padStart(2) : i < 4 ? cell.padStart(6) : cell)).join("  "));
  top.forEach((row, index) => {
    lines.push([
      String(index + 1).padStart(2),
      `${(Number(row.ms) / 1000).toFixed(1)}s`.padStart(6),
      (row.cpuMs === null || row.cpuMs === undefined ? "n/a" : `${(Number(row.cpuMs) / 1000).toFixed(1)}s`).padStart(6),
      (row.parallel ? "yes" : "no").padStart(6),
      String(row.step),
    ].join("  "));
  });
  const summary = summarizeRows(rows);
  lines.push(
    `pre-push timings: ${summary.steps} step(s) · wall ${(summary.wallMs / 1000).toFixed(1)}s (sum of steps) · cpu ${(summary.cpuMs / 1000).toFixed(1)}s · ${summary.failed} failed · ${summary.concurrent} concurrent`,
  );
  return lines.join("\n");
}

/**
 * CPU accounting from `/proc/self/stat` (see the header comment): own utime/stime plus reaped-children
 * cutime/cstime, in clock ticks. Missing `/proc` (non-Linux) yields null and the caller records cpuMs null.
 */
export const CLOCK_TICKS_PER_SECOND = 100;

export function procCpuSnapshot() {
  try {
    const stat = readFileSync("/proc/self/stat", "utf8");
    // The comm field can contain spaces and parentheses; everything after the last ')' is positional.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const utime = Number(fields[11]);
    const stime = Number(fields[12]);
    const cutime = Number(fields[13]);
    const cstime = Number(fields[14]);
    if ([utime, stime, cutime, cstime].some((value) => !Number.isFinite(value))) return null;
    return { utime, stime, cutime, cstime, total: utime + stime + cutime + cstime };
  } catch {
    return null;
  }
}

/** CPU milliseconds between two snapshots, or null when either snapshot failed. */
export function cpuDeltaMs(before, after) {
  if (!before || !after) return null;
  return ((after.total - before.total) * 1000) / CLOCK_TICKS_PER_SECOND;
}

/* ---------------------------------------------------------------------------------------------------------
 * Recovery: a captured `ci-local` stdout log already names every step and its whole seconds — that is how the
 * 2026-12-31 "before" rows were rebuilt (489 steps, 861 s summed). The parser is here, not in a one-off script,
 * so the next night's log can be turned into the same evidence with one command.
 * ------------------------------------------------------------------------------------------------------ */

/**
 * Parse a `ci-local` log into step records: `  ok    <label> (<n>s)` and `  FAIL  <label>` lines, in order.
 * Seconds are whole numbers in that output; milliseconds are therefore multiples of 1000 and `secondsOnly`
 * says so, rather than implying a precision the log never had.
 */
export function recoverLogRows(text, { sha = null, treeSha = null, at = null, runId = null, source = "ci-local-log" } = {}) {
  const rows = [];
  for (const line of String(text ?? "").split("\n")) {
    const match = /^\s+(ok|FAIL)\s+(.*?)\s*$/.exec(line);
    if (!match) continue;
    const rest = match[2];
    const withSeconds = /^(.*?)\s+\((\d+)s\)(?:\s+—.*)?$/.exec(rest);
    const label = withSeconds ? withSeconds[1].trim() : rest.replace(/\s+—.*$/, "").trim();
    if (!label) continue;
    rows.push({
      schema: TIMINGS_SCHEMA_VERSION,
      at,
      runId,
      sha,
      treeSha,
      step: label,
      ms: withSeconds ? Number(withSeconds[2]) * 1000 : 0,
      cpuMs: null,
      cpuMeasured: false,
      ok: match[1] === "ok",
      parallel: false,
      mode: "sequential",
      source,
      recovered: true,
      secondsOnly: withSeconds !== null,
    });
  }
  return rows;
}

/** Append recovered rows as-is (they carry their own provenance fields). */
export function appendRecoveredRows(root, rows, { env = process.env, log = (line) => console.log(line) } = {}) {
  const path = timingsPath(root, env);
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : ""));
    return { written: rows.length, path };
  } catch (error) {
    log(`pre-push timings: could not append recovered rows (${String(error?.message ?? error).slice(0, 120)})`);
    return { written: 0, path };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const valueOf = (name, fallback = null) => {
    const index = argv.indexOf(name);
    return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
  };
  if (argv.includes("--recover")) {
    const logFile = valueOf("--recover");
    if (!logFile || !existsSync(logFile)) {
      console.error(`pre-push timings: --recover needs a readable ci-local log (got ${logFile ?? "nothing"})`);
      process.exit(2);
    }
    let text = null;
    try {
      text = readFileSync(logFile, "utf8");
    } catch (error) {
      console.error(`pre-push timings: ${logFile} is unreadable (${String(error?.message ?? error).slice(0, 120)})`);
      process.exit(2);
    }
    const rows = recoverLogRows(text, {
      sha: valueOf("--sha"),
      treeSha: valueOf("--tree"),
      at: valueOf("--at", new Date().toISOString()),
      runId: valueOf("--run-id", `recovered-${new Date().toISOString().slice(0, 10)}`),
      source: valueOf("--source", "ci-local-log"),
    });
    if (rows.length === 0) {
      console.error(`pre-push timings: no ok/FAIL step lines in ${logFile} — nothing recovered`);
      process.exit(1);
    }
    const env = { ...process.env };
    const out = valueOf("--out");
    if (out) env.PAYSTAGE_PREPUSH_TIMINGS = out;
    else delete env.PAYSTAGE_PREPUSH_TIMINGS;
    const result = appendRecoveredRows(valueOf("--root", process.cwd()), rows, { env });
    const summary = summarizeRows(rows);
    console.log(`pre-push timings: recovered ${result.written} step(s) from ${logFile} → ${result.path} · wall ${summary.wallSeconds}s summed · ${summary.failed} failed`);
    process.exit(0);
  }
  console.log("pre-push timings: usage — node scripts/lib/pre-push-timings.mjs --recover <ci-local.log> [--sha <sha>] [--tree <tree>] [--root <checkout>] [--out <ledger>]");
  process.exit(0);
}

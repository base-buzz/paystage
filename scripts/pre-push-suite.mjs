#!/usr/bin/env node
/**
 * The rich pre-push suite runner (2026-12-31).
 *
 * `.githooks/pre-push` keeps the destructive guards (force-push, merge window, push identity); this file runs
 * the checks. It exists because the hook used to run them one after another in bash and hand the expensive
 * part to one `node scripts/ci-local.mjs` process, which ran 489 steps sequentially — 861 s of CPU standing in
 * line on a 36-thread box.
 *
 * Three things changed here, and none of them removed a check:
 *
 *   - **A bounded pool.** The cheap guards are independent of each other and of the suite, so they run
 *     concurrently (`PAYSTAGE_PREPUSH_CONCURRENCY`, default `min(8, cores/2)`). `check-claims` still runs first
 *     and alone, because it is the check that fails in a second and used to stop the hook there.
 *   - **Scope, fail-safe.** Steps that only a code change can break (the suite, `npm run typecheck`, the wrangler
 *     dry run) are skipped for a docs-only push — the hook has done that since 2026-12-03, using the same
 *     changed-path rules. When the base or the diff cannot be read, **everything runs**: a scope that cannot be
 *     determined is not a licence to skip a check.
 *   - **A record.** Every step's wall/CPU time goes to the main checkout's `docs/state/pre-push-timings.jsonl`,
 *     and a green full run records a tree-keyed pass for the next push of the same tree.
 *
 * Sequential rollback: `PAYSTAGE_PREPUSH_SEQUENTIAL=1` runs every step one at a time in the pre-2026-12-31
 * order, with no reuse, no preflight, no pool and no scoping — `ci-local`'s own `--changed` scoping stays, as it
 * was — and says so on the first line.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import {
  cpuDeltaMs, formatTopTable, newRunId, procCpuSnapshot, readTimings, recordStepTiming, runRows, summarizeRows,
} from "./lib/pre-push-timings.mjs";
import { mainCheckout, recordTreePass, scopeFingerprint } from "./lib/pre-push-reuse.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name, fallback = null) => {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const SEQUENTIAL = process.env.PAYSTAGE_PREPUSH_SEQUENTIAL === "1";
const MAIN_ROOT = mainCheckout(ROOT);

/** Default `min(8, cores/2)`: the box has 36 threads, but lanes run here too — eight leaves room for the gate. */
function concurrencyFromEnv() {
  const raw = Number(process.env.PAYSTAGE_PREPUSH_CONCURRENCY);
  if (Number.isFinite(raw) && raw >= 1) return Math.min(32, Math.floor(raw));
  return Math.max(1, Math.min(8, Math.floor(cpus().length / 2)));
}
const CONCURRENCY = SEQUENTIAL ? 1 : concurrencyFromEnv();
const VITEST_WORKERS = (() => {
  const raw = Number(process.env.PAYSTAGE_PREPUSH_VITEST_WORKERS);
  if (Number.isFinite(raw) && raw >= 1) return Math.min(32, Math.floor(raw));
  return CONCURRENCY;
})();

const note = (line) => console.log(`pre-push: ${line}`);

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/* --------------------------------------------------------------------------------------------------------
 * --timings: print the top ten of the latest recorded run, and stop. No gate, no checks.
 * ----------------------------------------------------------------------------------------------------- */

if (flag("--timings")) {
  const { path, rows, missing, unreadable } = readTimings(MAIN_ROOT);
  if (missing) {
    console.log(`pre-push timings: no ledger at ${path} — nothing recorded yet`);
    process.exit(0);
  }
  if (unreadable) {
    console.log(`pre-push timings: ${path} is unreadable (${unreadable}) — refusing to invent a table`);
    process.exit(2);
  }
  const rowsForRun = runRows(rows, value("--run"));
  console.log(formatTopTable(rowsForRun, { n: 10, title: `latest run (${path})` }));
  process.exit(0);
}

/* --------------------------------------------------------------------------------------------------------
 * Identity
 * ----------------------------------------------------------------------------------------------------- */

const IDENT = (() => {
  const sha = value("--sha") || (() => {
    try { return git(["rev-parse", "HEAD"]); } catch { return null; }
  })();
  const tree = value("--tree") || (() => {
    if (!sha) return null;
    try { return git(["rev-parse", "--verify", `${sha}^{tree}`]); } catch { return null; }
  })();
  return { sha, tree, shortSha: sha ? sha.slice(0, 8) : "unknown", shortTree: tree ? tree.slice(0, 12) : "unknown" };
})();

/* --------------------------------------------------------------------------------------------------------
 * Scope: changed files against the base. Unknown is "run everything", never "skip".
 * -------------------------------------------------------------------------------------------------------- */

const BUILD_AFFECTING = /^(apps|packages|scripts|bin)\/.*\.(ts|tsx|js|mjs|json|css|html)$|^(package-lock\.json|package\.json|apps\/[^/]+\/package(-lock)?\.json|\.github\/workflows\/)/;
const TYPESCRIPT_AFFECTING = /^(packages|apps)\/.*\.(ts|tsx)$/;
const WORKER_AFFECTING = /^apps\/(hosted|console)\//;

function resolveBase() {
  const explicit = value("--base");
  if (explicit) return explicit;
  try {
    return git(["merge-base", "HEAD", "origin/main"]);
  } catch {
    return "";
  }
}
const BASE = resolveBase();

function changedFiles(base) {
  if (!base) return { known: false, files: [], why: "no merge-base with origin/main" };
  try {
    // The pushed commit, not whatever HEAD happens to be: the scope decides which steps run, and the pass
    // record names the scope in its reason, so both must describe the same diff.
    return { known: true, files: git(["diff", "--name-only", base, IDENT.sha || "HEAD"]).split("\n").filter(Boolean) };
  } catch (error) {
    return { known: false, files: [], why: `git diff failed (${String(error?.message ?? error).split("\n")[0].slice(0, 100)})` };
  }
}
const CHANGED = changedFiles(BASE);
const SCOPE = scopeFingerprint({ repoRoot: ROOT, sha: IDENT.sha, base: BASE || null });

function anyMatch(pattern) {
  return CHANGED.files.some((file) => pattern.test(file));
}

/** The reason a scoped step runs, or null when the changed files cannot affect it. Unknown scope runs it. */
function scopeWhy(pattern, subject) {
  if (!CHANGED.known) return `scope unknown (${CHANGED.why}) — running everything`;
  if (anyMatch(pattern)) return `${subject}: changed files can affect it`;
  return null;
}

function commandPresent(name) {
  try {
    execFileSync("which", [name], { stdio: ["ignore", "pipe", "pipe"], timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------------------------------------------------
 * The plan: every command the hook ran before this change, as data.
 * -------------------------------------------------------------------------------------------------------- */

let sequence = 0;
function step({ id, label, command, args, cwd = ROOT, refusal = "", tail = 8, grep = null, kind = "cheap", always = false, heavy = false, run = true, why = "", allowExit2 = false, timeoutMs = 900_000 }) {
  return { id, label, command, args, cwd, refusal, tail, grep, kind, always, heavy, run, why, allowExit2, timeoutMs, order: sequence++ };
}

/** The suite is one step that runs hundreds of things; the old hook gave it no ceiling at all. An hour is
 *  a bound, not a limit anyone reaches — 900 s killed a legitimate sequential run on 2026-12-31. */
const SUITE_TIMEOUT_MS = 60 * 60 * 1000;

/**
 * The cheap guards. `check-claims` is the always-on safety set's fast half (the rewrite/force guard is in the
 * hook's bash half, and secret hygiene is `check-security`); it runs first and alone, as it always has.
 */
const CHEAP_STEPS = [
  step({ id: "claims", label: "check-claims.mjs", command: "node", args: ["scripts/check-claims.mjs"], refusal: "copy claims drifted from the code", tail: 40, always: true }),
  step({ id: "manifests", label: "check-manifests.mjs", command: "node", args: ["scripts/check-manifests.mjs"], refusal: "manifests failed — a package would ship untyped", tail: 12 }),
  step({ id: "tools", label: "sync-tool-docs.mjs --check", command: "node", args: ["scripts/sync-tool-docs.mjs", "--check"], refusal: "a tool table is stale — run: node scripts/sync-tool-docs.mjs --write", grep: "DRIFT" }),
  step({ id: "examples", label: "examples/run.mjs", command: "node", args: ["examples/run.mjs"], refusal: "examples/run.mjs no longer matches the product", tail: 6 }),
  step({ id: "contrast", label: "check-contrast.mjs", command: "node", args: ["scripts/check-contrast.mjs"], refusal: "a text token fails WCAG AA", grep: "FAIL" }),
  step({ id: "glossary", label: "sync-glossary.mjs --check", command: "node", args: ["scripts/sync-glossary.mjs", "--check"], refusal: "the glossary's generated copy is stale — run: node scripts/sync-glossary.mjs --write" }),
  step({ id: "privacy", label: "check-privacy.mjs", command: "node", args: ["scripts/check-privacy.mjs"], refusal: "the privacy page no longer matches telemetry", grep: "DRIFT" }),
  step({ id: "listings", label: "check-listing-copy.mjs", command: "node", args: ["scripts/check-listing-copy.mjs"], refusal: "where-we-are-listed drifted — README and the lander name different destinations", grep: "DRIFT" }),
  step({ id: "copy", label: "check-copy.mjs", command: "node", args: ["scripts/check-copy.mjs"], refusal: "copy check failed — a README names a stale version or a dead link", tail: 6 }),
  step({ id: "doc-links", label: "check-doc-links.mjs", command: "node", args: ["scripts/check-doc-links.mjs"], refusal: "internal doc links are broken — see output above" }),
  step({ id: "version-parity", label: "check-version-parity.mjs", command: "node", args: ["scripts/check-version-parity.mjs"], refusal: "version parity failed — a manifest describes a version nobody can install", tail: 6 }),
  step({ id: "route-docs", label: "check-route-docs.mjs", command: "node", args: ["scripts/check-route-docs.mjs"], refusal: "route documentation drifted — an endpoint an agent cannot find does not exist for it" }),
  step({ id: "hosted-deps", label: "check-hosted-deps.mjs", command: "node", args: ["scripts/check-hosted-deps.mjs"], refusal: "apps/hosted dependency drift — the deploy will fail on an unresolved import" }),
  // After the suite in the old order; order no longer matters once the pool exists.
  step({ id: "openapi", label: "check-openapi-contract.mjs", command: "node", args: ["scripts/check-openapi-contract.mjs"], refusal: "the agent-facing OpenAPI document lost its contract details" }),
  step({ id: "security", label: "check-security.mjs", command: "node", args: ["scripts/check-security.mjs"], refusal: "a security boundary is crossed — see above", always: true }),
  step({ id: "agent-discovery", label: "check-agent-discovery.mjs", command: "node", args: ["scripts/check-agent-discovery.mjs"], refusal: "agent discovery surfaces drifted" }),
];

const SUITE_STEPS = [
  step({
    id: "ci-local", label: "ci-local suite", command: "node", args: ["scripts/ci-local.mjs"], kind: "suite", heavy: true,
    run: scopeWhy(BUILD_AFFECTING, "ci-local") !== null,
    why: scopeWhy(BUILD_AFFECTING, "ci-local") ?? "no build-affecting change",
    refusal: "ci-local failed", timeoutMs: SUITE_TIMEOUT_MS,
  }),
  step({
    id: "typecheck", label: "npm run typecheck", command: "npm", args: ["run", "typecheck"], kind: "suite", heavy: true, tail: 5,
    run: scopeWhy(TYPESCRIPT_AFFECTING, "typecheck") !== null,
    why: scopeWhy(TYPESCRIPT_AFFECTING, "typecheck") ?? "no packages/apps TypeScript change",
    refusal: "typecheck failed", timeoutMs: SUITE_TIMEOUT_MS,
  }),
];

/**
 * The wrangler dry run: cheap, best-effort, and only meaningful when a Worker bundle changed. With no wrangler
 * binary it says so rather than pretending — the hook's wording since 2026-11-25.
 */
const WRANGLER_PRESENT = existsSync(join(ROOT, "node_modules", ".bin", "wrangler")) && commandPresent("npx");
const WRANGLER_STEP = (() => {
  const envWhy = WRANGLER_PRESENT ? null : (existsSync(join(ROOT, "node_modules", ".bin", "wrangler")) ? "npx missing" : "no wrangler binary");
  const why = envWhy ?? scopeWhy(WORKER_AFFECTING, "wrangler dry run");
  return step({
    id: "wrangler", label: "wrangler deploy --dry-run", command: "npx",
    args: ["wrangler", "deploy", "--dry-run", "--outdir", "/tmp/prepush-worker", "--config", "apps/hosted/wrangler.toml"],
    kind: "suite", tail: 5, run: why !== null, why: why ?? "no apps/ change", refusal: "wrangler dry run failed",
  });
})();

/**
 * Dependencies added by this push are scored before they land (the hook has done this since 2026-11-20). A push
 * whose diff cannot be read is not scored — there is no dependency to name — and the output says so rather than
 * pretending it passed. The suite's `check-deps-budget` still covers footprint.
 */
const DEP_STEPS = (() => {
  if (!BASE) return [];
  let added = [];
  try {
    added = execFileSync("git", ["diff", BASE, "HEAD", "--", "packages/*/package.json", "package.json"], { cwd: ROOT, encoding: "utf8", timeout: 120_000 })
      .split("\n")
      .filter((line) => /^\+\s+"[^"]+":\s+"[\^~0-9]/.test(line))
      .map((line) => line.replace(/^\+\s+"([^"]+)".*/, "$1"))
      .filter((name) => !name.startsWith("@paystage/"))
      .filter((name) => !["version", "name", "private", "license", "main", "types", "module", "exports", "files", "engines", "description", "keywords", "author", "repository", "homepage", "scripts", "dependencies", "devDependencies", "peerDependencies", "optionalDependencies", "publishConfig", "bin"].includes(name));
  } catch {
    return [];
  }
  return [...new Set(added.filter(Boolean))].map((dep) => step({
    id: `dep:${dep}`, label: `npm-check ${dep}`, command: "node", args: ["scripts/npm-check.mjs", dep], kind: "suite",
    why: "added by this push", refusal: `dependency ${dep} scored a hard fail`, tail: 10, allowExit2: true,
  }));
})();

/* --------------------------------------------------------------------------------------------------------
 * Execution + timing
 * -------------------------------------------------------------------------------------------------------- */

const RUN_ID = newRunId();

function record({ entry, result, parallel }) {
  recordStepTiming({
    root: MAIN_ROOT, sha: IDENT.sha, treeSha: IDENT.tree, step: entry.label, ms: result.ms, cpuMs: result.cpuMs,
    ok: result.ok, parallel, mode: SEQUENTIAL ? "sequential" : "pool", runId: RUN_ID, source: "hook",
    log: (line) => console.log(line),
  });
}

function stepEnv() {
  // The suite's own step records must name the commit and tree this run is gating, and the run id that
  // groups them with the hook's rows — a timing line without a commit cannot be compared with anything.
  return {
    ...process.env,
    PAYSTAGE_PREPUSH_RUN_ID: RUN_ID,
    PAYSTAGE_PREPUSH_VITEST_WORKERS: String(VITEST_WORKERS),
    PAYSTAGE_PREPUSH_SHA: IDENT.sha ?? "",
    PAYSTAGE_PREPUSH_TREE: IDENT.tree ?? "",
  };
}

function allowed(entry, status) {
  if (entry.allowExit2 && status === 2) return true;
  return status === 0;
}

/** One synchronous step: accurate CPU from `/proc/self/stat` (own + reaped children, see the timings header). */
function runSync(entry) {
  const before = procCpuSnapshot();
  const started = process.hrtime.bigint();
  const result = spawnSync(entry.command, entry.args, {
    cwd: entry.cwd, encoding: "utf8", timeout: entry.timeoutMs ?? 900_000, stdio: ["ignore", "pipe", "pipe"], env: stepEnv(), maxBuffer: 64 * 1024 * 1024,
  });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const cpuMs = cpuDeltaMs(before, procCpuSnapshot());
  return {
    ok: allowed(entry, result.status), status: result.status, signal: result.signal ?? null,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`, ms, cpuMs,
  };
}

/** One pooled step. CPU is not attributable inside a concurrent pool, so cpuMs is null and the record says so. */
function runAsync(entry) {
  return new Promise((resolveRun) => {
    const started = process.hrtime.bigint();
    let settled = false;
    let output = "";
    const child = spawn(entry.command, entry.args, { cwd: entry.cwd, env: stepEnv(), stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } }, entry.timeoutMs ?? 900_000);
    child.stdout?.on("data", (chunk) => { output += chunk; });
    child.stderr?.on("data", (chunk) => { output += chunk; });
    const finish = (status, signal, extra = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      resolveRun({ ok: allowed(entry, status), status, signal: signal ?? null, output: `${output}${extra}`, ms, cpuMs: null });
    };
    child.on("error", (error) => finish(2, error.signal ?? null, `${error.message ?? error}`));
    child.on("close", (code, signal) => finish(code, signal));
  });
}

let failed = false;
const failureCount = { value: 0 };

function reportFailure(entry, result) {
  failed = true;
  failureCount.value += 1;
  const file = `/tmp/prepush-${entry.id.replace(/[^a-z0-9.-]/gi, "_")}.txt`;
  try { writeFileSync(file, result.output ?? ""); } catch { /* the note below still names the path */ }
  if (result.signal === "SIGKILL" || result.status === 137) {
    note(`${entry.refusal} — the process was SIGKILLed (exit 137): memory pressure, not a code failure`);
  } else if (result.signal) {
    note(`${entry.refusal} — the process was killed by ${result.signal} at the ${Math.round((entry.timeoutMs ?? 900_000) / 1000)}s step ceiling (a ceiling, not a failed check)`);
  } else {
    note(`${entry.refusal} (exit ${result.status})`);
  }
  const grepped = entry.grep ? String(result.output).split("\n").filter((line) => line.includes(entry.grep)) : [];
  const shown = grepped.length ? grepped : String(result.output ?? "").split("\n").slice(-(entry.tail ?? 8));
  for (const line of shown.filter(Boolean)) console.log(`    ${line}`);
  console.log(`    full output: ${file}`);
}

function reportOk(entry, result) {
  console.log(`pre-push:    ok    ${entry.label} (${(result.ms / 1000).toFixed(1)}s)`);
}

async function runOne(entry, { parallel }) {
  const result = parallel ? await runAsync(entry) : runSync(entry);
  record({ entry, result, parallel });
  if (!result.ok) reportFailure(entry, result);
  else reportOk(entry, result);
  return result.ok;
}

async function runPool(entries) {
  if (entries.length === 0) return;
  let index = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, entries.length) }, async () => {
    while (index < entries.length) {
      const entry = entries[index++];
      await runOne(entry, { parallel: true });
    }
  });
  await Promise.all(workers);
}

/* --------------------------------------------------------------------------------------------------------
 * Main
 * -------------------------------------------------------------------------------------------------------- */

if (SEQUENTIAL) {
  note("sequential mode: PAYSTAGE_PREPUSH_SEQUENTIAL=1 — no tree-keyed reuse, no dependency preflight, no pool, no changed-file scoping; every step runs one at a time in the pre-2026-12-31 order");
} else {
  note(`pool: ${CONCURRENCY} concurrent step(s) (PAYSTAGE_PREPUSH_CONCURRENCY, default min(8, cores/2)); vitest --maxWorkers ${VITEST_WORKERS}`);
}

const CHEAP_ALWAYS = CHEAP_STEPS.filter((entry) => entry.id === "claims");
const CHEAP_REST = CHEAP_STEPS.filter((entry) => entry.id !== "claims");

// The always-on safety set runs first: claims alone, then everything else. A claims failure still stops here.
for (const entry of CHEAP_ALWAYS) {
  const ok = await runOne(entry, { parallel: false });
  if (!ok) {
    note("blocked before the rest of the hook ran (the early exit the hook has always had for this check)");
    process.exit(1);
  }
}

const SUITE_ALL = [...SUITE_STEPS, WRANGLER_STEP];
const scopedOut = SUITE_ALL.filter((entry) => entry.run !== true);

if (!CHANGED.known) {
  note(`changed-file scope unknown (${CHANGED.why}) — running every scoped step (fail safe, not fail open)`);
}

// Print every skip with its reason: a silent skip is how a scoping bug becomes a green push.
for (const entry of scopedOut) {
  note(entry.id === "wrangler" ? `wrangler dry run skipped (${entry.why})` : `${entry.label} skipped (${entry.why})`);
}
if (!BASE) note("dependency scoring skipped (no diff base — no added dependency can be named); nothing is scored, and that is not a pass for one");
if (DEP_STEPS.length === 0 && BASE) note("dependency scoring: no dependency added by this push");

if (SEQUENTIAL) {
  // The pre-2026-12-31 order, one step at a time: the cheap guards, the suite, the three checks the old
  // hook ran after it (openapi, security, agent-discovery), then dependency scoring, typecheck and wrangler.
  const LAST_AFTER_SUITE = new Set(["openapi", "security", "agent-discovery"]);
  const beforeSuite = CHEAP_REST.filter((entry) => !LAST_AFTER_SUITE.has(entry.id));
  const afterSuite = CHEAP_REST.filter((entry) => LAST_AFTER_SUITE.has(entry.id));
  for (const entry of beforeSuite) await runOne(entry, { parallel: false });
  for (const entry of SUITE_ALL.filter((candidate) => ["ci-local", "typecheck", "wrangler"].includes(candidate.id))) {
    if (entry.run === true) await runOne(entry, { parallel: false });
  }
  for (const entry of afterSuite) await runOne(entry, { parallel: false });
  for (const entry of DEP_STEPS) await runOne(entry, { parallel: false });
} else {
  await runPool([...CHEAP_REST, ...SUITE_ALL.filter((entry) => entry.run === true), ...DEP_STEPS]);
}

const scopedByDesign = CHANGED.known && CHANGED.files.length >= 0;
const ciLocalRan = SUITE_STEPS.find((entry) => entry.id === "ci-local")?.run === true;

if (failed) {
  note(`blocked: ${failureCount.value} check(s) failed. Fix above, or push with --no-verify and say why.`);
  process.exit(1);
}

if (SEQUENTIAL) {
  // The rollback is the pre-2026-12-31 hook: no reuse, no preflight, no pool, no scoping — and it did not write a
  // pass record either. A sequential run stays silent on purpose, so a rollback cannot quietly reseed the fast path.
  note("tree-keyed pass not recorded — sequential rollback mode writes no pass record");
} else if (ciLocalRan && scopedByDesign && SCOPE.known && IDENT.sha && IDENT.tree) {
  // The record names the scope it ran under (`[scope-<fingerprint>]` in the reason), so a later push of the
  // same tree is only fast when its changed paths — and therefore its scoped steps — are the same. A scoped
  // step is skipped by the changed-path rules, not omitted, and the record says which scope that was.
  const recorded = await recordTreePass({
    repoRoot: ROOT, sha: IDENT.sha, treeSha: IDENT.tree, base: BASE || null, scopeFp: SCOPE.fp,
    env: process.env, log: (line) => console.log(line),
  });
  note(recorded.written
    ? `tree-keyed pass recorded for ${IDENT.shortSha} (tree ${IDENT.shortTree}, scope ${SCOPE.fp}) → ${recorded.path} — the next push of this exact tree and scope exits in about a second`
    : `tree-keyed pass not recorded — ${recorded.why}`);
} else {
  note(`tree-keyed pass not recorded (${!ciLocalRan ? "the suite was scoped out by the changed files" : !SCOPE.known ? `the changed paths are unreadable (${SCOPE.why})` : "nothing to record"})`);
}

// The top ten, so the wall time is visible at the end of every push instead of in a nightly post-mortem.
try {
  const rows = runRows(readTimings(MAIN_ROOT).rows ?? [], RUN_ID);
  console.log("");
  console.log(formatTopTable(rows, { n: 10, title: "this run" }));
  note("the \"ci-local suite\" line is the whole suite; the [shared]/test lines beneath it are its own steps");
  const summary = summarizeRows(rows);
  note(`this run: ${summary.steps} step(s), ${summary.wallSeconds}s summed wall, ${summary.concurrent} concurrent`);
} catch (error) {
  note(`timings table unavailable (${String(error?.message ?? error).slice(0, 120)})`);
}

note("ok");
process.exit(0);

/**
 * The fast pre-push path (2026-12-31): tree-keyed reuse, the dependency preflight, the timing record.
 *
 * What these fixtures are for — each one is a way the fast path could pass something it has not earned:
 *
 *   - a ledger that is missing, malformed or unreadable must never read as a pass;
 *   - a pass for a *different* tree, a *changed* check set or a *different* hook must not be reused;
 *   - a pass that a later failure for the same tree supersedes must not be reused;
 *   - a missing `node_modules`, a changed lockfile, or a marker that cannot be verified must refuse, in the
 *     shape the hook prints, so the reader gets the command that fixes it — and both cache environments are
 *     covered from fixtures: the restore command appears only when the lockfile-keyed entry exists, while
 *     `npm ci --ignore-scripts` is always named (2026-12-31: a test asserted the restore line and passed only
 *     on the machine that had the cache);
 *   - `--timings` must never be a gate, and must not invent a table from an unreadable ledger.
 *
 *   node --test scripts/pre-push-fast.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  checkSetFingerprintAt, findTreePass, hookShaAt, ledgerPath, mainCheckout, opsGateModule, recordTreePass, readLedger, scopeFingerprint, scopeTag,
} from "./lib/pre-push-reuse.mjs";
import {
  checkTree, formatRefusal, installedSetMatchesLock, preflight, PREFLIGHT_BUDGET_MS,
} from "./lib/pre-push-preflight.mjs";
import {
  cpuDeltaMs, formatTopTable, procCpuSnapshot, readTimings, recordStepTiming, recoverLogRows, runRows, summarizeRows, timingsPath, topByWall,
} from "./lib/pre-push-timings.mjs";
import { withVitestWorkers } from "./lib/ci-checks.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = join(ROOT, ".githooks", "pre-push");
const tempDirs = [];
function tempDir(prefix = "pre-push-fast-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function git(cwd, args) {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** A throwaway repository whose HEAD is a commit of `files`, with a branch `main` and an `origin/main` ref. */
function fixtureRepo({ files = {}, hook = null, message = "fixture" } = {}) {
  const dir = tempDir("pre-push-repo-");
  git(dir, ["init", "-q", "-b", "main"]);
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, ".githooks"), { recursive: true });
  writeFileSync(join(dir, "scripts", "ci-local.mjs"), "// suite v1\n");
  writeFileSync(join(dir, ".githooks", "pre-push"), hook ?? readFileSync(HOOK, "utf8"));
  for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", message]);
  git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  return { dir, sha: git(dir, ["rev-parse", "HEAD"]), tree: git(dir, ["rev-parse", "HEAD^{tree}"]) };
}

function passRecord({ sha, treeSha, checkSet, scope = null, at = "2026-12-31T00:00:00.000Z", gate = "pass", repo = "paystage", source = "pre-push-hook" }) {
  return JSON.stringify({
    at, sha, branch: null, repo, pusher: "fixture", gate,
    reason: `fixture full pass${scope ? ` ${scopeTag(scope)}` : ""}`,
    source, checks: [], fault: null, mainSha: null, mainChecks: [], checkSet, treeSha,
  });
}

/** The scope a fixture's HEAD runs under: changed paths against its own origin/main ref. */
function fixtureScope(repo) {
  const fingerprint = scopeFingerprint({ repoRoot: repo.dir, sha: repo.sha });
  return fingerprint.fp;
}

function writeLedger(lines) {
  const path = join(tempDir("pre-push-ledger-"), "push-gate-ledger.jsonl");
  writeFileSync(path, `${lines.join("\n")}${lines.length ? "\n" : ""}`);
  return path;
}

/* --------------------------------------------------------------------------------------------------------
 * Tree-keyed reuse: every mismatch is a refusal
 * -------------------------------------------------------------------------------------------------------- */

test("reuse: a recorded pass for the same tree, check set and hook is the only thing that exits early", () => {
  const repo = fixtureRepo();
  const hookFile = join(repo.dir, ".githooks", "pre-push");
  const checkSet = checkSetFingerprintAt({ repoRoot: repo.dir, sha: repo.sha });
  assert.ok(checkSet?.startsWith("paystage:"), "the check-set fingerprint uses the ops gate's own shape");

  const hit = findTreePass({
    repoRoot: repo.dir, sha: repo.sha, treeSha: repo.tree, hookFile,
    ledgerOverride: writeLedger([passRecord({ sha: repo.sha, treeSha: repo.tree, checkSet, scope: fixtureScope(repo) })]),
  });
  assert.equal(hit.reuse, true, hit.why);
  assert.match(hit.why, /already passed ci-local/);
});

test("reuse: a pass recorded under a different changed-path scope is not reusable", () => {
  const repo = fixtureRepo();
  const hookFile = join(repo.dir, ".githooks", "pre-push");
  const checkSet = checkSetFingerprintAt({ repoRoot: repo.dir, sha: repo.sha });
  const otherScope = "0000000000000000";
  const verdict = findTreePass({
    repoRoot: repo.dir, sha: repo.sha, treeSha: repo.tree, hookFile,
    ledgerOverride: writeLedger([passRecord({ sha: repo.sha, treeSha: repo.tree, checkSet, scope: otherScope })]),
  });
  assert.equal(verdict.reuse, false, "same tree, same check set, different scoped steps: refuse");
  assert.match(verdict.why, /no recorded pass/);
  assert.equal(scopeFingerprint({ repoRoot: repo.dir, sha: repo.sha }).known, true, "the fixture can compute its own scope");
});

test("reuse: fail closed — missing ledger, wrong tree, changed check set, changed hook, later failure, malformed line", () => {
  const repo = fixtureRepo();
  const hookFile = join(repo.dir, ".githooks", "pre-push");
  const checkSet = checkSetFingerprintAt({ repoRoot: repo.dir, sha: repo.sha });

  const missing = findTreePass({ repoRoot: repo.dir, sha: repo.sha, treeSha: repo.tree, hookFile, ledgerOverride: join(tempDir(), "nope.jsonl") });
  assert.equal(missing.reuse, false);
  assert.match(missing.why, /no gate ledger/);

  const otherTree = findTreePass({
    repoRoot: repo.dir, sha: repo.sha, treeSha: "0".repeat(39) + "1", hookFile,
    ledgerOverride: writeLedger([passRecord({ sha: repo.sha, treeSha: repo.tree, checkSet, scope: fixtureScope(repo) })]),
  });
  assert.equal(otherTree.reuse, false);
  assert.match(otherTree.why, /no recorded pass/);

  // A changed suite is a changed check set, even for an identical tree.
  const changedSuite = fixtureRepo({ files: { "scripts/ci-local.mjs": "// suite v2\n" } });
  const staleAcrossSuite = findTreePass({
    repoRoot: changedSuite.dir, sha: changedSuite.sha, treeSha: changedSuite.tree, hookFile: join(changedSuite.dir, ".githooks", "pre-push"),
    ledgerOverride: writeLedger([passRecord({ sha: changedSuite.sha, treeSha: changedSuite.tree, checkSet, scope: fixtureScope(changedSuite) })]),
  });
  assert.equal(staleAcrossSuite.reuse, false, "a pass recorded under an older ci-local.mjs must not be reused after it changes");
  assert.match(staleAcrossSuite.why, /no recorded pass/);

  // A different hook (fewer checks) is not this hook.
  const otherHook = fixtureRepo({ hook: "#!/usr/bin/env bash\nexit 0\n" });
  const hookMismatch = findTreePass({
    repoRoot: otherHook.dir, sha: otherHook.sha, treeSha: otherHook.tree, hookFile,
    ledgerOverride: writeLedger([passRecord({ sha: otherHook.sha, treeSha: otherHook.tree, checkSet: checkSetFingerprintAt({ repoRoot: otherHook.dir, sha: otherHook.sha }), scope: fixtureScope(otherHook) })]),
  });
  assert.equal(hookMismatch.reuse, false);
  assert.match(hookMismatch.why, /not the hook running here/);

  // A pass followed by a failure for the same tree is a failure.
  const superseded = findTreePass({
    repoRoot: repo.dir, sha: repo.sha, treeSha: repo.tree, hookFile,
    ledgerOverride: writeLedger([
      passRecord({ sha: repo.sha, treeSha: repo.tree, checkSet, scope: fixtureScope(repo) }),
      passRecord({ sha: repo.sha, treeSha: repo.tree, checkSet, scope: fixtureScope(repo), gate: "fail", at: "2026-12-31T01:00:00.000Z" }),
    ]),
  });
  assert.equal(superseded.reuse, false);
  assert.match(superseded.why, /is "fail", not a pass/);

  // A malformed line cannot hide a pass: it is not a pass either.
  const malformed = findTreePass({
    repoRoot: repo.dir, sha: repo.sha, treeSha: repo.tree, hookFile,
    ledgerOverride: writeLedger(["{not json", passRecord({ sha: repo.sha, treeSha: repo.tree, checkSet, scope: fixtureScope(repo) }).replace('"pass"', '"main-fix"')]),
  });
  assert.equal(malformed.reuse, false, "main-fix is an exemption, not a recorded pass for this tree");

  // No tree, no check set, no hook: all refuse rather than guess.
  assert.equal(findTreePass({ repoRoot: repo.dir, sha: repo.sha, treeSha: null, hookFile }).reuse, false);
  assert.equal(findTreePass({ repoRoot: repo.dir, sha: "deadbeef", treeSha: repo.tree, hookFile }).reuse, false);
  assert.equal(hookShaAt({ repoRoot: repo.dir, sha: repo.sha }) !== null, true, "the fixture commit carries the hook");
});

test("reuse: an unreadable ledger is a refusal, not a pass", (t) => {
  if (process.getuid?.() === 0) return t.skip("running as root: chmod 000 does not make a file unreadable");
  const repo = fixtureRepo();
  const ledger = writeLedger([passRecord({ sha: repo.sha, treeSha: repo.tree, checkSet: checkSetFingerprintAt({ repoRoot: repo.dir, sha: repo.sha }), scope: fixtureScope(repo) })]);
  try {
    chmodSync(ledger, 0o000);
    const verdict = findTreePass({ repoRoot: repo.dir, sha: repo.sha, treeSha: repo.tree, hookFile: join(repo.dir, ".githooks", "pre-push"), ledgerOverride: ledger });
    assert.equal(verdict.reuse, false);
    assert.match(verdict.why, /unreadable|no gate ledger/);
  } finally {
    try { chmodSync(ledger, 0o600); } catch { /* temp dir */ }
  }
});

test("reuse: the pass record written after a full run carries treeSha and is accepted by the ops validator", async () => {
  const repo = fixtureRepo();
  const ledger = join(tempDir(), "ledger.jsonl");
  const env = { ...process.env, PUSH_GATE_LEDGER: ledger };
  const recorded = await recordTreePass({ repoRoot: repo.dir, sha: repo.sha, treeSha: repo.tree, env, reason: "fixture full pass" });
  assert.equal(recorded.written, true, recorded.why);
  const rows = readLedger(ledger).rows.filter((row) => !row.malformed);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.gate, "pass");
  assert.equal(row.source, "pre-push-hook");
  assert.equal(row.treeSha, repo.tree);
  assert.match(String(row.checkSet), /^paystage:/);
  assert.match(String(row.reason), /\[scope-[0-9a-f]{16}\]/, "the record names the changed-path scope it ran under");
  const opsModule = opsGateModule({ ...process.env, PAYSTAGE_OPS_GATE_MODULE: null });
  if (opsModule) {
    const ops = await import(new URL(`file://${opsModule}`).href);
    assert.equal(typeof ops.validateGateRecord, "function");
    assert.deepEqual(ops.validateGateRecord(row), { ok: true, why: "" }, "the record must satisfy the ops gate's own schema");
  }
});

/* --------------------------------------------------------------------------------------------------------
 * Dependency preflight: missing and stale are named, with the command that fixes them
 * -------------------------------------------------------------------------------------------------------- */

function lockfile(packages = {}) {
  return JSON.stringify({ name: "fixture", version: "1.0.0", lockfileVersion: 3, packages });
}

function treeOnDisk({ locks = {}, installed = {} } = {}) {
  const dir = tempDir("pre-push-tree-");
  for (const [rel, { lock, hidden, hiddenRaw }] of Object.entries(locks)) {
    const base = join(dir, rel === "." ? "" : rel);
    mkdirSync(base, { recursive: true });
    writeFileSync(join(base, "package-lock.json"), lock);
    if (hidden !== undefined || hiddenRaw !== undefined) {
      mkdirSync(join(base, "node_modules"), { recursive: true });
      writeFileSync(join(base, "node_modules", ".package-lock.json"), hiddenRaw ?? JSON.stringify(hidden));
    }
  }
  for (const [rel, marker] of Object.entries(installed)) {
    const base = join(dir, rel === "." ? "" : rel, "node_modules");
    mkdirSync(base, { recursive: true });
    if (marker !== null) writeFileSync(join(base, ".paystage-preflight.json"), marker);
  }
  return dir;
}

test("preflight: a matching marker passes; a missing tree, a stale marker and an unprovable tree refuse", () => {
  const lock = lockfile({ "node_modules/left-pad": { version: "1.0.0" } });
  const hash = shaOf(lock);

  const matching = treeOnDisk({
    locks: { ".": { lock } },
    installed: { ".": JSON.stringify({ schema: 1, lockfile: "package-lock.json", lockHash: shaOf(lock), at: "2026-12-31T00:00:00Z" }) },
  });
  assert.equal(checkTree({ worktree: matching, treeRel: "." }).state, "ok");

  const stale = treeOnDisk({
    locks: { ".": { lock: lockfile({ "node_modules/left-pad": { version: "2.0.0" } }) } },
    installed: { ".": JSON.stringify({ schema: 1, lockfile: "package-lock.json", lockHash: hash }) },
  });
  const staleVerdict = checkTree({ worktree: stale, treeRel: "." });
  assert.equal(staleVerdict.state, "stale");
  assert.match(staleVerdict.why, /lockfile changed since install/);

  const missing = treeOnDisk({ locks: { ".": { lock } } });
  assert.equal(checkTree({ worktree: missing, treeRel: "." }).state, "missing");

  const unprovable = treeOnDisk({ locks: { ".": { lock } }, installed: { ".": null } });
  assert.equal(checkTree({ worktree: unprovable, treeRel: "." }).state, "unverified");
});

test("preflight: a prepared checkout with no marker heals from node_modules/.package-lock.json", () => {
  const lock = lockfile({ "node_modules/left-pad": { version: "1.0.0", optional: true }, "node_modules/right-pad": { version: "3.0.0" } });
  const dir = treeOnDisk({
    locks: { ".": { lock, hidden: { name: "fixture", packages: { "node_modules/right-pad": { version: "3.0.0" } } } } },
  });
  const verdict = checkTree({ worktree: dir, treeRel: "." });
  assert.equal(verdict.state, "ok");
  assert.equal(verdict.verified, "healed", "an optional package for another platform is not a missing install");
  assert.equal(readFileSync(join(dir, "node_modules", ".paystage-preflight.json"), "utf8").includes(verdict.lockHash), true);
});

/**
 * A stand-in for the ops gate module. The refusal only needs a real path to name the restore command, so the
 * fixture supplies one and the test never depends on the machine having /work/ops.
 */
function fixtureOpsModule() {
  const dir = tempDir("pre-push-ops-module-");
  const path = join(dir, "ci-gate.mjs");
  writeFileSync(path, "export function restoreDependencyCache() {}\n");
  return path;
}

/**
 * A lockfile-keyed dependency cache entry, laid out exactly as the ops gate's `dependencyCacheEntry` writes it:
 * `<cacheRoot>/node_modules/<repoKey>/<treeKey>/<lockHash16>/{marker.json,node_modules}`.
 */
function cacheEntry({ cacheRoot, repoKey, treeRel, lockHash, marker = {} }) {
  const treeKey = treeRel === "." ? "root" : treeRel.replaceAll("/", "__");
  const entry = join(cacheRoot, "node_modules", repoKey, treeKey, lockHash.slice(0, 16));
  mkdirSync(join(entry, "node_modules"), { recursive: true });
  writeFileSync(join(entry, "marker.json"), `${JSON.stringify({
    repo: repoKey, rel: treeRel, lockfile: "package-lock.json", lockHash, savedAt: "2026-12-31T00:00:00.000Z", ...marker,
  }, null, 1)}\n`);
  return entry;
}

/** The stale installed set: the lockfile wants `a` and `b`, the hidden lockfile proves only `a` is installed. */
function staleTree() {
  const lock = lockfile({ "node_modules/a": { version: "1.0.0" }, "node_modules/b": { version: "1.0.0" } });
  const dir = treeOnDisk({ locks: { ".": { lock, hidden: { packages: { "node_modules/a": { version: "1.0.0" } } } } } });
  return { dir, hash: shaOf(lock) };
}

/*
 * Both environments, neither from ambient state. The 2026-12-31 red on GitHub was one test that asserted the
 * restore line and passed only on the machine that happened to have the cache — a machine-local condition
 * dressed as a property. The cache root and the ops module path are fixture parameters now, so the two cases
 * differ in exactly one thing: whether the lockfile-keyed entry exists.
 */

test("preflight case A: with the lockfile-keyed cache entry, the refusal names the restore command and the reinstall command", () => {
  const { dir, hash } = staleTree();
  const cacheRoot = tempDir("pre-push-cache-present-");
  const repoKey = "fixture-repo";
  const entry = cacheEntry({ cacheRoot, repoKey, treeRel: ".", lockHash: hash });
  assert.equal(existsSync(join(entry, "marker.json")), true, "the fixture writes the marker the ops gate requires");
  const result = preflight({ worktree: dir, cacheRoot, repoKey, opsModule: fixtureOpsModule(), trees: ["."] });
  assert.equal(result.ok, false);
  assert.equal(result.refused.length, 1);
  assert.equal(result.refused[0].state, "stale");
  assert.match(result.refused[0].why, /missing from node_modules: node_modules\/b/);
  assert.deepEqual(result.cacheMisses, [], "the entry is there, so no miss is reported");
  assert.equal(result.restores.length, 1);
  const printed = formatRefusal(result);
  assert.match(printed, /fix \(restore the lockfile-keyed dependency cache\)/);
  assert.match(printed, /restoreDependencyCache\(\{worktree:/);
  assert.match(printed, /npm ci --ignore-scripts/);
  assert.match(printed, /missing from node_modules: node_modules\/b/, "the reason is named whether or not the cache exists");
  assert.ok(result.elapsedMs < PREFLIGHT_BUDGET_MS, `preflight took ${result.elapsedMs}ms`);
});

test("preflight case B: with no cache (a clean runner), the refusal still refuses, names the reinstall and never claims a restore", () => {
  const { dir } = staleTree();
  const cacheRoot = tempDir("pre-push-cache-absent-");
  assert.equal(readdirSync(cacheRoot).length, 0, "the fixture cache root is empty, not the machine's cache");
  // The ops module is supplied, so the only thing missing is the cache entry: that isolates the bug.
  const result = preflight({ worktree: dir, cacheRoot, repoKey: "fixture-repo", opsModule: fixtureOpsModule(), trees: ["."] });
  assert.equal(result.ok, false, "stale dependencies are refused with no cache too");
  assert.equal(result.refused[0].state, "stale");
  assert.match(result.refused[0].why, /missing from node_modules: node_modules\/b/);
  assert.deepEqual(result.restores, [], "no restore command is offered where the entry does not exist");
  assert.deepEqual(result.cacheMisses, ["."]);
  const printed = formatRefusal(result);
  assert.doesNotMatch(printed, /restoreDependencyCache/, "a command that would miss must not be printed");
  assert.doesNotMatch(printed, /restore the lockfile-keyed dependency cache/);
  assert.match(printed, /npm ci --ignore-scripts/, "the reinstall always works and is always named");
  assert.match(printed, /no lockfile-keyed cache entry under .* for root/);
  assert.ok(result.elapsedMs < PREFLIGHT_BUDGET_MS, `preflight took ${result.elapsedMs}ms`);
});

test("preflight: the restore command is scoped to the trees with a cache entry; a tree without one gets only the reinstall", () => {
  const rootLock = lockfile({ "node_modules/a": { version: "1.0.0" } });
  const consoleLock = lockfile({ "node_modules/apps-only": { version: "1.0.0" } });
  const dir = treeOnDisk({ locks: { ".": { lock: rootLock }, "apps/console": { lock: consoleLock } } });
  const cacheRoot = tempDir("pre-push-cache-mixed-");
  const repoKey = "fixture-repo";
  cacheEntry({ cacheRoot, repoKey, treeRel: ".", lockHash: shaOf(rootLock) });
  const result = preflight({ worktree: dir, cacheRoot, repoKey, opsModule: fixtureOpsModule(), trees: [".", "apps/console"] });
  assert.equal(result.refused.length, 2);
  assert.equal(result.refused[0].state, "missing");
  assert.equal(result.refused[1].state, "missing");
  assert.deepEqual(result.restores.map((restore) => restore.tree), ["."], "console has no entry, so it gets no restore");
  assert.deepEqual(result.cacheMisses, ["apps/console"]);
  const printed = formatRefusal(result);
  assert.match(printed, /fix \(restore the lockfile-keyed dependency cache for root\):/);
  assert.equal(printed.match(/restoreDependencyCache\(\{worktree:/g).length, 1, "one command, not one per tree");
  assert.match(printed, /reinstall each refused tree:/);
  assert.match(printed, /cd apps\/console && npm ci --ignore-scripts/);
  assert.match(printed, /no lockfile-keyed cache entry under .* for apps\/console/);
});

test("preflight: a cache entry whose marker or hash disagrees with this lockfile is not a restore hit", () => {
  const { dir, hash } = staleTree();
  const cacheRoot = tempDir("pre-push-cache-mismatch-");
  const repoKey = "fixture-repo";
  // The entry exists at the right path, but its marker belongs to another lockfile: the ops gate would miss it.
  cacheEntry({ cacheRoot, repoKey, treeRel: ".", lockHash: hash, marker: { lockHash: "0".repeat(64) } });
  // A well-formed marker filed under another hash: same result.
  cacheEntry({ cacheRoot, repoKey, treeRel: ".", lockHash: "1".repeat(64) });
  const result = preflight({ worktree: dir, cacheRoot, repoKey, opsModule: fixtureOpsModule(), trees: ["."] });
  assert.equal(result.refused[0].state, "stale");
  assert.deepEqual(result.restores, []);
  const printed = formatRefusal(result);
  assert.doesNotMatch(printed, /restoreDependencyCache/);
  assert.match(printed, /npm ci --ignore-scripts/);
});

test("preflight: the installed set comparison refuses an extra package and a version drift", () => {
  const lock = lockfile({ "node_modules/a": { version: "1.0.0" } });
  const extra = installedSetMatchesLock(JSON.parse(lock), { packages: { "node_modules/a": { version: "1.0.0" }, "node_modules/ghost": { version: "9.0.0" } } });
  assert.equal(extra.ok, false);
  assert.match(extra.problems[0], /installed but not in the lockfile/);
  const drift = installedSetMatchesLock(JSON.parse(lock), { packages: { "node_modules/a": { version: "1.5.0" } } });
  assert.equal(drift.ok, false);
  assert.match(drift.problems[0], /version mismatch/);
});

/* --------------------------------------------------------------------------------------------------------
 * Timings: recorded, readable, ordered; the recovered "before" rows parse the ci-local log
 * -------------------------------------------------------------------------------------------------------- */

test("timings: one JSON line per step, grouped by run, top ten by wall time", () => {
  const root = tempDir("pre-push-timings-");
  const env = { PAYSTAGE_PREPUSH_TIMINGS: join(root, "timings.jsonl") };
  const runId = "run-fixture";
  recordStepTiming({ root, sha: "a".repeat(40), treeSha: "b".repeat(40), step: "cheap", ms: 120, cpuMs: 90, ok: true, runId, env, source: "hook" });
  recordStepTiming({ root, sha: "a".repeat(40), treeSha: "b".repeat(40), step: "ci-local suite", ms: 640_000, cpuMs: null, ok: true, runId, env, source: "hook", parallel: true });
  recordStepTiming({ root, sha: "a".repeat(40), treeSha: "b".repeat(40), step: "failed check", ms: 20, cpuMs: 10, ok: false, runId, env, source: "hook" });
  const ledger = readTimings(root, env);
  assert.equal(ledger.rows.length, 3);
  assert.equal(ledger.rows[1].cpuMeasured, false);
  assert.equal(ledger.rows[1].parallel, true);
  const rows = runRows(ledger.rows, runId);
  assert.equal(topByWall(rows, 1)[0].step, "ci-local suite");
  const table = formatTopTable(rows, { n: 10 });
  assert.match(table, /ci-local suite/);
  assert.match(table, /640\.0s/);
  const summary = summarizeRows(rows);
  assert.equal(summary.steps, 3);
  assert.equal(summary.failed, 1);
  assert.equal(summary.concurrent, 1);
  assert.ok(timingsPath(root, env).endsWith("timings.jsonl"));
});

test("timings: the hook's --timings is a report, not a gate", () => {
  const env = { ...process.env, PAYSTAGE_PREPUSH_TIMINGS: join(tempDir(), "empty.jsonl") };
  const result = spawnSync("bash", [HOOK, "--timings"], { encoding: "utf8", env, timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /no ledger .* nothing recorded yet/);
});

test("timings: CPU accounting reads /proc/self/stat, and recovery parses the 2026-12-31 ci-local log", () => {
  const before = procCpuSnapshot();
  assert.ok(before === null || Number.isFinite(before.total), "a snapshot is either usable or null");
  assert.equal(cpuDeltaMs(null, before), null);
  const log = [
    "ci-local: no clean-install trigger — running the fast pass (build + tests)",
    "  ok    test scripts/check-env-vars (1s)",
    "  ok    [shared] console-opennext (187s)",
    "  FAIL  check-claims.mjs",
    "  ok    [shared] console-build (154s) — exit 0 allowed",
  ].join("\n");
  const rows = recoverLogRows(log, { sha: "c".repeat(40), treeSha: "d".repeat(40), at: "2026-12-31T09:36:00Z", runId: "recovered" });
  assert.equal(rows.length, 4, "the FAIL line has no (Ns) and still parses");
  assert.deepEqual(rows.map((row) => row.step), [
    "test scripts/check-env-vars", "[shared] console-opennext", "check-claims.mjs", "[shared] console-build",
  ]);
  assert.equal(rows[1].ms, 187_000);
  assert.equal(rows[2].ok, false);
  assert.equal(rows[2].secondsOnly, false);
  assert.equal(summarizeRows(rows).wallSeconds, 342);
  assert.equal(topByWall(rows, 1)[0].step, "[shared] console-opennext");
});

/* --------------------------------------------------------------------------------------------------------
 * Piecework: vitest workers and the main-checkout ledger rule
 * -------------------------------------------------------------------------------------------------------- */

test("vitest: the app test runner gets a worker count, the root chain is left alone", () => {
  assert.equal(withVitestWorkers("npx vitest run", "apps/console", 8), "npx vitest run --maxWorkers=8");
  assert.equal(withVitestWorkers("npm test", "apps/hosted", 6), "npm test -- --maxWorkers=6");
  assert.equal(withVitestWorkers("npm run test", ".", 8), "npm run test", "a root workspace chain must not take an appended flag");
  assert.equal(withVitestWorkers("node scripts/check-claims.mjs", ".", 8), "node scripts/check-claims.mjs");
  assert.equal(withVitestWorkers("npx vitest run --maxWorkers=2", "apps/console", 8), "npx vitest run --maxWorkers=2");
});

test("timings and reuse both write to the main checkout, never to the lane worktree", () => {
  // The fixture repo has no worktrees; mainCheckout() must still resolve to a real directory and the ledger
  // path must be inside it, not inside whatever checkout asked.
  const repo = fixtureRepo();
  assert.equal(mainCheckout(repo.dir), repo.dir);
  assert.equal(ledgerPath(repo.dir, { ...process.env, PUSH_GATE_LEDGER: undefined }), join(repo.dir, "docs/state/push-gate-ledger.jsonl"));
  assert.equal(ledgerPath(repo.dir, { ...process.env, PUSH_GATE_LEDGER: "/tmp/x.jsonl" }), "/tmp/x.jsonl");
  mkdirSync(join(repo.dir, "apps", "console"), { recursive: true });
  assert.equal(ledgerPath(join(repo.dir, "apps", "console"), {}), join(repo.dir, "docs/state/push-gate-ledger.jsonl"), "a lane worktree's state belongs to the main checkout");
});

function shaOf(text) {
  return execFileSync(process.execPath, ["-e", "const c=require('crypto').createHash('sha256');process.stdout.write(c.update(process.argv[1]).digest('hex'))", text], { encoding: "utf8" });
}

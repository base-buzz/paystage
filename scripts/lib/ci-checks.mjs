/**
 * One machine-readable check list for local CI and the push/PR workflows (#2098).
 *
 * `ci/checks.json` is the single source of truth: `scripts/ci-local.mjs` selects checks from it for the
 * changed paths, and `.github/workflows/{ci,console-ci,deploy-console}.yml` run their sets through
 * `scripts/run-ci-checks.mjs`. The parity guard in `scripts/check-ci-parity.mjs` proves that every
 * workflow check is runnable locally and every local-only check carries a documented reason.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classify } from "../classify-ci-scope.mjs";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const MANIFEST_RELATIVE_PATH = "ci/checks.json";
export const WORKFLOW_FILES = ["ci.yml", "console-ci.yml", "deploy-console.yml"];

/** The list of check ids assigned to a workflow, in declaration order (sets first, then literal steps). */
export function workflowCheckIds(manifest, workflowFile) {
  const meta = manifest?.workflows?.[workflowFile];
  if (!meta) return [];
  const ids = [];
  const add = (id) => {
    if (!ids.includes(id)) ids.push(id);
  };
  for (const set of Object.values(meta.sets ?? {})) {
    for (const id of set ?? []) add(id);
  }
  for (const id of meta.literalChecks ?? []) add(id);
  return ids;
}

/** Every check id referenced by at least one of the three workflows. */
export function allWorkflowCheckIds(manifest) {
  const ids = [];
  for (const workflow of WORKFLOW_FILES) {
    for (const id of workflowCheckIds(manifest, workflow)) if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Validate the machine-readable list. Returns a list of problems; an empty array means it is usable.
 * The schema is deliberately small so a fixture can be written inline in a test.
 */
export function validateManifest(manifest) {
  const problems = [];
  if (!manifest || typeof manifest !== "object") return ["ci/checks.json is not a JSON object"];
  if (manifest.version !== 1) problems.push(`ci/checks.json version must be 1, got ${JSON.stringify(manifest.version)}`);
  if (!Array.isArray(manifest.checks)) problems.push("ci/checks.json checks must be an array");
  if (!manifest.workflows || typeof manifest.workflows !== "object") problems.push("ci/checks.json workflows must be an object");
  if (problems.length) return problems;

  const ids = new Set();
  const keys = new Map();
  for (const check of manifest.checks) {
    if (!check || typeof check !== "object") {
      problems.push("ci/checks.json contains a non-object check");
      continue;
    }
    if (typeof check.id !== "string" || !check.id.trim()) problems.push(`check has no id: ${JSON.stringify(check)}`);
    if (typeof check.run !== "string" || !check.run.trim()) problems.push(`check ${check.id} has no run command`);
    if (typeof check.cwd !== "string" || !check.cwd.trim()) problems.push(`check ${check.id} has no cwd`);
    if (typeof check.run === "string" && check.run.includes("\n")) problems.push(`check ${check.id} run must be a single command line`);
    if (typeof check.cwd === "string" && (check.cwd.startsWith("/") || check.cwd.split("/").includes(".."))) {
      problems.push(`check ${check.id} cwd must stay inside the repo: ${check.cwd}`);
    }
    if (check.localOnlyReason !== undefined && (typeof check.localOnlyReason !== "string" || !check.localOnlyReason.trim())) {
      problems.push(`check ${check.id} localOnlyReason must be a non-empty sentence when present`);
    }
    /**
     * `needs` names checks that must have run before this one — the build-order dependencies the
     * scoped selection used to drop (#2367 follow-up). The schema keeps the same shape as every other
     * optional field: an array of check ids, resolved after all ids are known.
     */
    if (check.needs !== undefined) {
      if (!Array.isArray(check.needs) || check.needs.some((id) => typeof id !== "string" || !id.trim())) {
        problems.push(`check ${check.id} needs must be an array of check ids`);
      }
    }
    if (typeof check.id === "string") {
      if (ids.has(check.id)) problems.push(`duplicate check id: ${check.id}`);
      ids.add(check.id);
      const key = `${check.cwd}|${check.run}`;
      if (typeof check.cwd === "string" && typeof check.run === "string") {
        if (keys.has(key)) problems.push(`checks ${keys.get(key)} and ${check.id} run the same command from ${check.cwd}: ${check.run}`);
        else keys.set(key, check.id);
      }
    }
  }

  /**
   * `needs` must point at a real check, must not name itself and must not form a cycle: a dependency
   * the selector cannot order is a manifest error, not something to discover at run time.
   */
  const needsOf = new Map();
  for (const check of manifest.checks) {
    if (!check || typeof check !== "object" || typeof check.id !== "string") continue;
    const needs = Array.isArray(check.needs) ? check.needs.filter((id) => typeof id === "string") : [];
    needsOf.set(check.id, needs);
    for (const need of needs) {
      if (need === check.id) problems.push(`check ${check.id} needs itself`);
      else if (!ids.has(need)) problems.push(`check ${check.id} needs unknown check ${need}`);
    }
  }
  const mark = new Map();
  const cycles = new Set();
  const walk = (id, trail) => {
    if (mark.get(id) === 2) return;
    if (mark.get(id) === 1) {
      const start = trail.indexOf(id);
      const cycle = [...(start >= 0 ? trail.slice(start) : trail), id];
      const key = [...new Set(cycle)].sort().join("|");
      if (!cycles.has(key)) {
        cycles.add(key);
        problems.push(`check dependency cycle: ${cycle.join(" → ")}`);
      }
      return;
    }
    mark.set(id, 1);
    for (const need of needsOf.get(id) ?? []) if (needsOf.has(need)) walk(need, [...trail, id]);
    mark.set(id, 2);
  };
  for (const id of needsOf.keys()) walk(id, []);

  for (const [workflow, meta] of Object.entries(manifest.workflows)) {
    if (!meta || typeof meta !== "object") {
      problems.push(`workflow ${workflow} metadata must be an object`);
      continue;
    }
    if (!Array.isArray(meta.triggers) || meta.triggers.length === 0) problems.push(`workflow ${workflow} has no triggers`);
    if (!Array.isArray(meta.paths) || meta.paths.length === 0) problems.push(`workflow ${workflow} has no trigger paths`);
    if (!meta.sets || typeof meta.sets !== "object" || Array.isArray(meta.sets)) problems.push(`workflow ${workflow} has no sets object`);
    if (meta.fastSets !== undefined && !Array.isArray(meta.fastSets)) problems.push(`workflow ${workflow} fastSets must be an array`);
    if (meta.literalChecks !== undefined && !Array.isArray(meta.literalChecks)) problems.push(`workflow ${workflow} literalChecks must be an array`);
    for (const [setName, setIds] of Object.entries(meta.sets ?? {})) {
      if (!Array.isArray(setIds)) {
        problems.push(`workflow ${workflow} set ${setName} must be an array`);
        continue;
      }
      for (const id of setIds) if (!ids.has(id)) problems.push(`workflow ${workflow} set ${setName} references unknown check ${id}`);
    }
    for (const id of meta.literalChecks ?? []) if (!ids.has(id)) problems.push(`workflow ${workflow} literalChecks references unknown check ${id}`);
    for (const setName of meta.fastSets ?? []) {
      if (!meta.sets || !(setName in meta.sets)) problems.push(`workflow ${workflow} fastSets names unknown set ${setName}`);
    }
  }
  return problems;
}

export function readManifest(root = REPO_ROOT) {
  const path = join(root, MANIFEST_RELATIVE_PATH);
  if (!existsSync(path)) throw new Error(`shared check list missing at ${MANIFEST_RELATIVE_PATH}`);
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  const problems = validateManifest(manifest);
  if (problems.length) throw new Error(`shared check list invalid: ${problems.join("; ")}`);
  return manifest;
}

export function checkById(manifest) {
  return new Map((manifest.checks ?? []).map((check) => [check.id, check]));
}

/** Glob matcher for the small subset of GitHub path filters these workflows use (`**`, `*`, `?`). */
export function globToRegExp(pattern) {
  const text = String(pattern).trim();
  let source = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "*") {
      if (text[i + 1] === "*") {
        // `**/` means zero or more directories; a bare `**` means anything.
        if (text[i + 2] === "/") {
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
      } else {
        source += "[^/]*";
      }
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += ch.replace(/[.*+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

export function pathMatches(pattern, path) {
  return globToRegExp(pattern).test(String(path).replace(/^\.\//, ""));
}

export function pathsMatch(patterns, paths) {
  return (paths ?? []).some((path) => (patterns ?? []).some((pattern) => pathMatches(pattern, path)));
}

/** A concrete sample path for a trigger glob — used by the path-scope tests and fixtures. */
export function samplePathForGlob(pattern) {
  return String(pattern)
    .replace(/\*\*\/$/, "sample/file.txt")
    .replace(/\*\*/g, "sample/file.txt")
    .replace(/\*/g, "sample")
    .replace(/\?/g, "x");
}

function orderedChecksForWorkflow(manifest, workflowFile) {
  const meta = manifest.workflows?.[workflowFile];
  if (!meta) return [];
  const byId = checkById(manifest);
  const ids = [];
  const add = (id) => {
    if (!ids.includes(id)) ids.push(id);
  };
  // Every set of a triggered workflow is selected, never a narrowed fast subset: a lane branch is a
  // new branch, so GitHub has no usable base and runs the heavy set even for a docs-only change.
  // Local CI must not run fewer blocking checks than GitHub (gb 2026-12-28).
  for (const setName of Object.keys(meta.sets ?? {})) for (const id of meta.sets?.[setName] ?? []) add(id);
  for (const id of meta.literalChecks ?? []) add(id);
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

function allChecks(manifest) {
  const ids = allWorkflowCheckIds(manifest);
  const byId = checkById(manifest);
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

/**
 * Close a selection under the manifest's `needs` edges and order every need before its consumer.
 *
 * The scoped selection picks the checks of the workflows a change triggers; a consumer can be in that
 * selection while the build it reads was never selected (the failure that refused the fixes-main
 * landing eight times). Adding the needs transitively makes the selection self-contained. Order is
 * stable: a dependency that already precedes its consumer keeps its place, so the full set's order is
 * unchanged. A need that is already selected is emitted once, before the first consumer that needs it.
 */
export function checksWithNeeds(manifest, checks) {
  const byId = checkById(manifest);
  const ordered = [];
  const done = new Set();
  const visiting = new Set();
  const visit = (id) => {
    if (done.has(id) || visiting.has(id)) return;
    const check = byId.get(id);
    if (!check) return;
    visiting.add(id);
    for (const need of Array.isArray(check.needs) ? check.needs : []) visit(need);
    visiting.delete(id);
    done.add(id);
    ordered.push(check);
  };
  for (const check of checks) visit(check.id);
  return ordered;
}

/**
 * Which checks must local CI run for this change?
 *
 * - A path that triggers a workflow triggers all of its checks, never a narrowed fast subset:
 *   local CI must run every blocking check GitHub can run for that change (gb 2026-12-28).
 * - A workflow whose trigger paths cannot be read, an empty/absent path list, a malformed manifest,
 *   or `--full` falls back to the full union of every workflow's checks — never to a smaller set.
 */
export function selectChecksForPaths(manifest, changedPaths, { full = false } = {}) {
  const problems = validateManifest(manifest);
  if (problems.length) {
    const checks = checksWithNeeds(manifest, allChecks(manifest));
    return { checks, ids: checks.map((c) => c.id), workflows: [...WORKFLOW_FILES], scope: "full", reason: `manifest invalid — full set (${problems[0]})`, fullFallback: true };
  }
  if (full) {
    const checks = checksWithNeeds(manifest, allChecks(manifest));
    return { checks, ids: checks.map((c) => c.id), workflows: [...WORKFLOW_FILES], scope: "full", reason: "requested full set", fullFallback: true };
  }
  const paths = (changedPaths ?? []).map((p) => String(p).trim()).filter(Boolean);
  if (paths.length === 0) {
    const checks = checksWithNeeds(manifest, allChecks(manifest));
    return { checks, ids: checks.map((c) => c.id), workflows: [...WORKFLOW_FILES], scope: "full", reason: "no changed paths — absence of evidence falls back to the full set", fullFallback: true };
  }

  const { scope } = classify(paths);
  const selected = [];
  const seen = new Set();
  const triggeredWorkflows = [];
  for (const workflow of WORKFLOW_FILES) {
    const meta = manifest.workflows?.[workflow];
    if (!meta) continue;
    const patterns = Array.isArray(meta.paths) && meta.paths.length > 0 ? meta.paths : ["**"];
    const triggered = patterns.includes("**") || pathsMatch(patterns, paths);
    if (!triggered) continue;
    triggeredWorkflows.push(workflow);
    for (const check of orderedChecksForWorkflow(manifest, workflow)) {
      if (seen.has(check.id)) continue;
      seen.add(check.id);
      selected.push(check);
    }
  }
  if (selected.length === 0) {
    const checks = checksWithNeeds(manifest, allChecks(manifest));
    return { checks, ids: checks.map((c) => c.id), workflows: [...WORKFLOW_FILES], scope: "full", reason: "no workflow matched the changed paths — fell back to the full set", fullFallback: true };
  }
  const checks = checksWithNeeds(manifest, selected);
  return {
    checks,
    ids: checks.map((c) => c.id),
    workflows: triggeredWorkflows,
    scope: triggeredWorkflows.length === 1 && triggeredWorkflows[0] === "ci.yml" ? scope : "heavy",
    reason: `paths triggered ${triggeredWorkflows.join(", ")} (${scope})`,
    fullFallback: false,
  };
}

/** Normalized command signature so a legacy ci-local invocation and a shared-list entry can be deduped. */
export function commandSignature(cwd, command, args = []) {
  const dir = String(cwd ?? ".").replace(/^\.\//, "").replace(/\/$/, "") || ".";
  let text = [command, ...args].join(" ").replace(/\s+/g, " ").trim();
  text = text.replace(/\s+--silent\b/g, "");
  if ((dir === "apps/console" || dir === "apps/hosted") && (text === "npm test" || text === "npm run test")) {
    text = "npx vitest run";
  }
  return `${dir}|${text}`;
}

/** Run one check from the list in a child shell; returns the child's exit status and output. */
export function spawnCheck(root, check, { timeout = 900_000 } = {}) {
  const cwd = resolve(root, check.cwd);
  const result = spawnSync("sh", ["-c", check.run], {
    cwd,
    encoding: "utf8",
    timeout,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    return { status: 2, output: `${result.error.message ?? result.error}`, signal: result.signal ?? null };
  }
  return { status: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}`, signal: result.signal ?? null };
}

/**
 * **A concurrent runner for the shared check list (2026-12-31).** `spawnCheck` blocks, so a 178-check list ran
 * one check at a time; on a 36-thread box that is how a one-commit push reached 861 s. This is the same check,
 * the same shell and the same cwd — only the waiting is concurrent.
 */
export function spawnCheckAsync(root, check, { timeout = 900_000, env = process.env } = {}) {
  return new Promise((resolveRun) => {
    const cwd = resolve(root, check.cwd);
    const started = process.hrtime.bigint();
    let settled = false;
    let output = "";
    const child = spawn("sh", ["-c", check.run], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } }, timeout);
    child.stdout?.on("data", (chunk) => { output += chunk; });
    child.stderr?.on("data", (chunk) => { output += chunk; });
    const finish = (status, signal, extra = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveRun({ status, signal: signal ?? null, output: `${output}${extra}`, ms: Number(process.hrtime.bigint() - started) / 1e6 });
    };
    child.on("error", (error) => finish(2, error.signal ?? null, `${error.message ?? error}`));
    child.on("close", (code, signal) => finish(code, signal));
  });
}

/**
 * Give the test runner its workers explicitly (`vitest --maxWorkers`). Vitest otherwise derives its worker
 * count from `os.cpus()` — which is the host's 36 threads inside a container — so the suite either starves or
 * is killed for memory while a build runs beside it. Only commands that actually invoke vitest are touched;
 * a root `npm run test` chain is left alone because an appended flag would land on whichever workspace npm
 * forwards it to.
 */
export function withVitestWorkers(command, cwd, workers) {
  const n = Number(workers);
  if (!Number.isFinite(n) || n < 1) return command;
  const text = String(command);
  if (text.includes("--maxWorkers")) return text;
  const dir = String(cwd ?? ".");
  if (/^npx (?:-y )?vitest(?: run)?$/.test(text) || /^vitest(?: run)?$/.test(text)) {
    return `${text} --maxWorkers=${Math.floor(n)}`;
  }
  if ((dir === "apps/console" || dir === "apps/hosted") && /^(npm|pnpm|yarn) (?:run )?test$/.test(text.trim())) {
    return `${text} -- --maxWorkers=${Math.floor(n)}`;
  }
  return text;
}

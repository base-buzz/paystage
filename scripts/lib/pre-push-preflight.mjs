/**
 * Dependency preflight for the rich pre-push hook (2026-12-31).
 *
 * The 8-minute-per-retry failure: the worktree had an almost-empty `apps/console/node_modules`, so
 * `ci-local` spent minutes failing inside the suite, and every retry paid it again. This module answers the
 * question in under five seconds instead: **is every dependency tree installed from the lockfile it has now?**
 *
 * The rule is a marker file, `node_modules/.paystage-preflight.json`, recording the sha256 of the lockfile
 * that produced the tree. A tree with no marker is not trusted — but a tree whose installed set provably
 * matches its lockfile (`node_modules/.package-lock.json`, which `npm ci` writes) heals its own marker, so a
 * prepared checkout is not refused on the first run. A lockfile whose contents the installed set does not
 * match is **stale**, and the refusal names the tree and the exact two commands that fix it.
 *
 * Fail closed: an unreadable marker, an unreadable lockfile or an unparsable hidden lockfile is a refusal,
 * never a pass. The refused trees are printed before the hook exits non-zero.
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MARKER_NAME = ".paystage-preflight.json";
export const MARKER_SCHEMA = 1;
export const PREFLIGHT_BUDGET_MS = 5_000;
export const DEFAULT_CACHE_ROOT = "/work/.ci-gate/deps-cache";
export const DEFAULT_REPO_ROOT = "/work/paystage";

/** Trees the hook gates by name: the root workspace and the two app installs with their own lockfiles. */
export const NAMED_TREES = [".", "apps/console", "apps/hosted"];

/** Candidate locations of the ops gate module, for the exact restore command in the refusal. */
export const OPS_GATE_CANDIDATES = ["/work/.wt/ops-run/bin/lib/ci-gate.mjs", "/work/ops/bin/lib/ci-gate.mjs"];

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** The exact restore command from the operator's brief, with real paths interpolated. */
export function restoreCommand({ worktree, cacheRoot = DEFAULT_CACHE_ROOT, repoRoot = DEFAULT_REPO_ROOT, opsModule = null }) {
  const module = opsModule ?? firstExisting(OPS_GATE_CANDIDATES);
  if (!module) return null;
  return `node -e "import('${module}').then(m=>m.restoreDependencyCache({worktree:'${worktree}',cacheRoot:'${cacheRoot}',repoRoot:'${repoRoot}',log:console.log}))"`;
}

function firstExisting(paths) {
  for (const path of paths) if (existsSync(path)) return path;
  return null;
}

function installCommand(treeRel) {
  return treeRel === "." ? "npm ci --ignore-scripts" : `cd ${treeRel} && npm ci --ignore-scripts`;
}

/**
 * Does the installed set in `node_modules/.package-lock.json` match the lockfile?
 *
 * npm's hidden lockfile lists what is actually on disk; the lockfile lists what should be. A package in the
 * lockfile but absent from disk is a miss — except a package the lockfile itself marks `optional` for another
 * platform (npm skips those by design: `@img/sharp-win32-*` on Linux is not a missing install). A package on
 * disk but not in the lockfile is stale. Versions must agree where both sides name the package.
 */
export function installedSetMatchesLock(lock, hidden) {
  const lockPackages = lock?.packages ?? {};
  const hiddenPackages = hidden?.packages ?? {};
  const problems = [];
  if (!lock?.packages || typeof lockPackages !== "object") problems.push("lockfile has no packages object");
  if (!hidden?.packages || typeof hiddenPackages !== "object") problems.push("node_modules/.package-lock.json has no packages object");
  if (problems.length) return { ok: false, problems };
  for (const [key, want] of Object.entries(lockPackages)) {
    if (!key || key === "node_modules/.bin") continue;
    const have = hiddenPackages[key];
    if (!have) {
      // `optional` is the lockfile's own flag for a platform-specific package npm may legitimately skip.
      if (want?.optional === true) continue;
      // Workspace links (`packages/foo`) live outside node_modules; npm records the symlinked entry instead.
      if (want?.link === true && !key.includes("node_modules/")) continue;
      problems.push(`missing from node_modules: ${key}`);
      if (problems.length >= 5) break;
      continue;
    }
    if (want?.version && have?.version && want.version !== have.version) {
      problems.push(`version mismatch at ${key}: lockfile ${want.version}, installed ${have.version}`);
      if (problems.length >= 5) break;
    }
  }
  for (const key of Object.keys(hiddenPackages)) {
    if (!key || key === "node_modules/.bin") continue;
    if (!lockPackages[key]) {
      problems.push(`installed but not in the lockfile: ${key}`);
      if (problems.length >= 5) break;
    }
  }
  return { ok: problems.length === 0, problems };
}

/**
 * One tree: installed, stale or missing. `verified` says how the verdict was reached.
 *   marker    — marker file matched the current lockfile hash (fast path)
 *   healed    — no marker, but the installed set matched the lockfile; the marker was written
 *   missing   — no node_modules at all
 *   stale     — marker hash mismatch, or the installed set disagrees with the lockfile
 *   unverified— nothing proves the tree matches (unreadable/unparsable marker or hidden lockfile)
 */
export function checkTree({ worktree, treeRel }) {
  const dir = join(worktree, treeRel);
  const lockPath = join(dir, "package-lock.json");
  if (!existsSync(lockPath)) return { tree: treeRel, skip: true, state: "no-lockfile" };
  let lockHash;
  try {
    lockHash = sha256File(lockPath);
  } catch (error) {
    return { tree: treeRel, state: "unverified", why: `lockfile unreadable: ${String(error?.message ?? error).slice(0, 120)}`, lockHash: null };
  }
  const nodeModules = join(dir, "node_modules");
  if (!existsSync(nodeModules)) {
    return { tree: treeRel, state: "missing", lockHash, why: "node_modules is missing" };
  }
  const markerPath = join(nodeModules, MARKER_NAME);
  if (existsSync(markerPath)) {
    let marker = null;
    try {
      marker = readJson(markerPath);
    } catch (error) {
      return { tree: treeRel, state: "unverified", lockHash, why: `marker unreadable: ${String(error?.message ?? error).slice(0, 120)}`, markerPath };
    }
    if (marker?.schema !== MARKER_SCHEMA || !marker?.lockHash) {
      return { tree: treeRel, state: "unverified", lockHash, why: "marker is not a preflight record", markerPath };
    }
    if (marker.lockHash !== lockHash) {
      return {
        tree: treeRel, state: "stale", lockHash, markerHash: marker.lockHash, markerPath,
        why: `lockfile changed since install (installed for ${String(marker.lockHash).slice(0, 12)}, now ${lockHash.slice(0, 12)})`,
      };
    }
    return { tree: treeRel, state: "ok", verified: "marker", lockHash, at: marker.at ?? null };
  }
  // No marker: prove the tree from its own hidden lockfile, then heal the marker.
  const hiddenPath = join(nodeModules, ".package-lock.json");
  if (!existsSync(hiddenPath)) {
    return { tree: treeRel, state: "unverified", lockHash, why: "no marker and no node_modules/.package-lock.json", markerPath };
  }
  let lock = null;
  let hidden = null;
  try {
    lock = readJson(lockPath);
    hidden = readJson(hiddenPath);
  } catch (error) {
    return { tree: treeRel, state: "unverified", lockHash, why: `could not read lockfile or hidden lockfile: ${String(error?.message ?? error).slice(0, 120)}` };
  }
  const match = installedSetMatchesLock(lock, hidden);
  if (!match.ok) {
    return { tree: treeRel, state: "stale", lockHash, why: `installed set disagrees with the lockfile (${match.problems[0]})`, details: match.problems, markerPath };
  }
  const marker = { schema: MARKER_SCHEMA, lockfile: "package-lock.json", lockHash, at: new Date().toISOString(), verifiedBy: "node_modules/.package-lock.json" };
  try {
    writeFileSync(markerPath, `${JSON.stringify(marker)}\n`);
    return { tree: treeRel, state: "ok", verified: "healed", lockHash, markerPath, at: marker.at };
  } catch (error) {
    // Verified is verified; the missing marker only means the next run pays the same sub-second check again.
    return { tree: treeRel, state: "ok", verified: "hidden-lockfile", lockHash, markerPath, markerWriteError: String(error?.message ?? error).slice(0, 120) };
  }
}

/**
 * Run the preflight for every named tree. Returns:
 *   ok            true only when every tree is installed from its current lockfile
 *   trees         one verdict per tree
 *   refused       the trees to name in the refusal
 *   elapsedMs     the measured cost; the brief is five seconds, and the caller prints the number
 */
export function preflight({ worktree, cacheRoot = DEFAULT_CACHE_ROOT, repoRoot = DEFAULT_REPO_ROOT, env = process.env, trees = NAMED_TREES } = {}) {
  const started = process.hrtime.bigint();
  const results = [];
  for (const treeRel of trees) results.push(checkTree({ worktree, treeRel }));
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const active = results.filter((result) => !result.skip);
  const refused = active.filter((result) => result.state !== "ok");
  const restore = restoreCommand({ worktree, cacheRoot, repoRoot, opsModule: env.PAYSTAGE_OPS_GATE_MODULE ?? null });
  return {
    ok: refused.length === 0,
    worktree,
    cacheRoot,
    repoRoot,
    trees: active,
    skipped: results.filter((result) => result.skip).map((result) => result.tree),
    refused,
    elapsedMs,
    overBudget: elapsedMs > PREFLIGHT_BUDGET_MS,
    restoreCommand: restore,
  };
}

/** Human lines for a refusal: which tree, why, and the exact commands that fix it. */
export function formatRefusal(result) {
  const lines = [];
  for (const tree of result.refused) {
    lines.push(`  ${tree.tree === "." ? "root" : tree.tree}: ${tree.state} — ${tree.why ?? "does not match the lockfile"}`);
  }
  if (result.restoreCommand) lines.push(`  fix (restore the lockfile-keyed dependency cache):`);
  if (result.restoreCommand) lines.push(`    ${result.restoreCommand}`);
  const trees = result.refused.map((tree) => tree.tree);
  if (trees.length === 1) {
    lines.push(`  or reinstall this tree: ${installCommand(trees[0])}`);
  } else {
    lines.push("  or reinstall each refused tree:");
    for (const tree of trees) lines.push(`    ${installCommand(tree)}`);
  }
  return lines.join("\n");
}

/** A one-line green summary naming how each tree verified. */
export function formatPreflightOk(result) {
  const parts = result.trees.map((tree) => `${tree.tree === "." ? "root" : tree.tree}=${tree.verified}${tree.at ? "" : ""}`);
  return `dependency preflight ok (${Math.round(result.elapsedMs)}ms): ${parts.join(", ")}`;
}

/* ---------------------------------------------------------------------------------------------------------
 * CLI: the hook runs `--worktree <pwd>`; exit 0 only when every tree is installed from its current lockfile.
 * ------------------------------------------------------------------------------------------------------ */

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const valueOf = (name, fallback = null) => {
    const index = argv.indexOf(name);
    return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
  };
  const worktree = valueOf("--worktree", process.cwd());
  const cacheRoot = valueOf("--cache-root", process.env.PAYSTAGE_DEPS_CACHE ?? DEFAULT_CACHE_ROOT);
  const repoRoot = valueOf("--repo-root", process.env.PAYSTAGE_REPO_ROOT ?? DEFAULT_REPO_ROOT);
  const result = preflight({ worktree, cacheRoot, repoRoot });
  if (argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 1));
  } else if (result.ok) {
    console.log(formatPreflightOk(result));
  } else {
    console.log(`dependency preflight REFUSED (${Math.round(result.elapsedMs)}ms) — the suite would spend minutes failing on this:`);
    console.log(formatRefusal(result));
  }
  if (result.overBudget) {
    console.log(`dependency preflight: ${Math.round(result.elapsedMs)}ms is over the ${PREFLIGHT_BUDGET_MS}ms budget — the check is slower than the brief allows`);
  }
  process.exit(result.ok ? 0 : 1);
}

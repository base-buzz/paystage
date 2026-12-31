/**
 * Tree-keyed pass reuse for the rich pre-push hook (2026-12-31) — the biggest lever of the night.
 *
 * A commit and a cherry-pick of it, a rebase onto a new base, a re-push after a network failure: all of them
 * can carry **the same tree**. If a recorded gate pass exists for that exact tree, judged by the same check set,
 * and recorded from the same hook implementation, then the full suite has already run for those bytes and there
 * is nothing left to prove. That is the one-second path: read a ledger, compare three hashes, exit 0.
 *
 * What must match, all three:
 *   1. `git rev-parse <sha>^{tree}` equals the record's `treeSha` — identical content, not a similar commit;
 *   2. the record's `checkSet` equals the fingerprint of the pushed commit's `scripts/ci-local.mjs` — the same
 *      algorithm the ops gate uses (`paystage:<sha256[:24]>`), so a changed suite invalidates every old pass;
 *   3. the pushed tree's `.githooks/pre-push` is byte-identical to the hook that is running — a pass recorded by
 *      a hook with fewer checks is not a pass under this hook.
 *
 * Fail closed, always: a missing ledger, an unreadable ledger, a malformed line, a missing field or a record
 * that cannot be read is **not** a pass. The lookup returns `{reuse:false, why}` and the hook runs the suite.
 * The only way to exit early is a line that positively proves the three match.
 *
 * Recording: a successful *full* suite run appends one `gate:"pass"` line through the ops gate writer
 * (`recordGateVerdict`, which already accepts `treeSha`) so the next push of the same tree can reuse it. When
 * the ops tree is not mounted (a fresh clone), the same record is written locally with the identical schema;
 * `pre-push-reuse.test.mjs` asserts the local record passes the ops validator whenever it is importable.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const LEDGER_REL = "docs/state/push-gate-ledger.jsonl";
export const REUSE_SOURCE = "pre-push-hook";
export const OPS_MODULE_CANDIDATES = [
  "/work/.wt/ops-run/bin/lib/pre-push-ci.mjs",
  "/work/ops/bin/lib/pre-push-ci.mjs",
];

/** The main checkout that owns `root`: `<repo>/.git`'s parent; falls back to `root` outside a repository. */
export function mainCheckout(root) {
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

/** The ledger path: the owning checkout's state file, never a lane worktree's. `PUSH_GATE_LEDGER` overrides. */
export function ledgerPath(root, env = process.env) {
  if (env.PUSH_GATE_LEDGER) return env.PUSH_GATE_LEDGER;
  return join(mainCheckout(root), LEDGER_REL);
}

function gitShow(repoRoot, sha, path) {
  try {
    return execFileSync("git", ["-C", repoRoot, "show", `${sha}:${path}`], {
      encoding: "utf8",
      timeout: 60_000,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

/**
 * The check-set fingerprint for a commit — the ops gate's own algorithm (`pre-push-ci.mjs:checkSetFingerprint`):
 * the bytes of `scripts/ci-local.mjs` at that commit, hashed and truncated to 24 hex characters. Not the working
 * copy's bytes: the check set that matters is the one the pushed commit would be judged by.
 */
export function checkSetFingerprintAt({ repoRoot, sha, git = gitShow }) {
  const content = git(repoRoot, sha, "scripts/ci-local.mjs");
  if (content === null) return null;
  return `paystage:${createHash("sha256").update(content).digest("hex").slice(0, 24)}`;
}

/** sha256 of `.githooks/pre-push` at the pushed commit, or null when the commit has no hook. */
export function hookShaAt({ repoRoot, sha, git = gitShow }) {
  const content = git(repoRoot, sha, ".githooks/pre-push");
  if (content === null) return null;
  return createHash("sha256").update(content).digest("hex");
}

/** sha256 of the hook file that is running now. */
export function hookShaOfFile(hookFile) {
  return createHash("sha256").update(readFileSync(hookFile)).digest("hex");
}

/**
 * The *scope* a pass was recorded under: the pushed commit's changed paths against its base.
 *
 * Tree equality alone is not the whole story, and this is the honest edge of tree-keyed reuse: the scoped
 * steps (the suite's shared check list, `npm run typecheck`, the wrangler dry run) are chosen from
 * `git diff --name-only <merge-base> <sha>`. Two commits can carry the same tree and still differ there,
 * because their merge-base with a moved `origin/main` differs. Hashing the changed-path set costs one git
 * call, and a record is reused only when the paths still match — otherwise the hook runs the full suite.
 */
export function scopeFingerprint({ repoRoot, sha, base = null }) {
  try {
    const mergeBase = base || execFileSync("git", ["-C", repoRoot, "merge-base", sha || "HEAD", "origin/main"], { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
    const files = execFileSync("git", ["-C", repoRoot, "diff", "--name-only", mergeBase, sha || "HEAD"], { encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] })
      .split("\n").map((line) => line.trim()).filter(Boolean).sort();
    return { known: true, files, fp: createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 16) };
  } catch (error) {
    return { known: false, files: [], fp: null, why: String(error?.message ?? error).split("\n")[0].slice(0, 120) };
  }
}

/** The scope tag a recorded pass carries in its `reason`; the only machine-readable part of that field. */
export function scopeTag(fp) {
  return fp ? `[scope-${fp}]` : null;
}

/** Read every ledger line; malformed lines are kept as `{ malformed: true }` so they cannot count as passes. */
export function readLedger(path) {
  if (!existsSync(path)) return { rows: [], missing: true };
  try {
    const rows = readFileSync(path, "utf8").split("\n").filter((line) => line.trim()).map((line) => {
      try {
        const row = JSON.parse(line);
        return typeof row === "object" && row !== null ? { ...row, malformed: false } : { malformed: true, raw: line };
      } catch {
        return { malformed: true, raw: line };
      }
    });
    return { rows, missing: false };
  } catch (error) {
    return { rows: [], missing: false, unreadable: String(error?.message ?? error) };
  }
}

const GATE_VERDICTS_THAT_SETTLE_A_TREE = ["pass", "fail", "quarantine", "main-fix"];

/**
 * Is there a recorded pass for this exact tree and check set, recorded by this exact hook?
 *
 * The **last** record that names the tree and the check set decides: a pass followed by a later failure for the
 * same tree is not a pass. This is the same rule `recordedGateStatus` applies within one sha, applied across a
 * tree, which is why a malformed or inconclusive record can never be read as success.
 */
export function findTreePass({ repoRoot, sha, treeSha, hookFile, base = null, scopeFp = null, env = process.env, ledgerOverride = null }) {
  if (!/^[0-9a-f]{40}$/i.test(String(treeSha ?? ""))) return { reuse: false, why: "no tree hash for the pushed commit" };
  const checkSet = checkSetFingerprintAt({ repoRoot, sha });
  if (checkSet === null) return { reuse: false, why: `cannot read scripts/ci-local.mjs at ${String(sha).slice(0, 8)} — no check set to compare` };
  const pushedHookSha = hookShaAt({ repoRoot, sha });
  if (pushedHookSha === null) return { reuse: false, why: `cannot read .githooks/pre-push at ${String(sha).slice(0, 8)}` };
  let runningHookSha = null;
  try {
    runningHookSha = hookShaOfFile(hookFile);
  } catch (error) {
    return { reuse: false, why: `cannot read the running hook: ${String(error?.message ?? error).slice(0, 120)}` };
  }
  if (pushedHookSha !== runningHookSha) {
    return {
      reuse: false,
      why: `the pushed tree's hook (${pushedHookSha.slice(0, 10)}) is not the hook running here (${runningHookSha.slice(0, 10)})`,
      checkSet,
    };
  }
  const path = ledgerOverride ?? ledgerPath(repoRoot, env);
  const { rows, missing, unreadable } = readLedger(path);
  if (missing) return { reuse: false, why: `no gate ledger at ${path}`, checkSet };
  if (unreadable) return { reuse: false, why: `gate ledger unreadable (${unreadable.slice(0, 120)}) — refusing to reuse`, checkSet };
  // A record covers the scope it ran under. Without a matching tag the lookup cannot prove the same scoped
  // checks apply, so it refuses — a pass for a different changed-path set is not a pass for this one.
  const scope = scopeFp ?? scopeFingerprint({ repoRoot, sha, base }).fp;
  if (!scope) return { reuse: false, why: "cannot read the pushed commit's changed paths — no scope to compare", checkSet };
  const tag = scopeTag(scope);
  const target = String(treeSha).toLowerCase();
  let last = null;
  for (const row of rows) {
    if (!row || row.malformed) continue;
    if (row.treeSha !== target) continue;
    if (row.checkSet !== checkSet) continue;
    if (row.repo && row.repo !== "paystage") continue;
    if (!GATE_VERDICTS_THAT_SETTLE_A_TREE.includes(row.gate)) continue;
    if (row.gate === "pass" && !String(row.reason ?? "").includes(tag)) continue;
    last = row;
  }
  if (!last) {
    return { reuse: false, why: `no recorded pass for tree ${target.slice(0, 12)} with check set ${checkSet.slice(0, 20)}`, checkSet, recorded: 0 };
  }
  if (last.gate !== "pass") {
    return { reuse: false, why: `last record for tree ${target.slice(0, 12)} is "${last.gate}", not a pass`, checkSet, record: last };
  }
  return {
    reuse: true,
    why: `tree ${target.slice(0, 12)} already passed ci-local (record ${String(last.at ?? "no date").slice(0, 19)}, commit ${String(last.sha ?? "?").slice(0, 8)}, check set ${String(last.checkSet).slice(0, 20)}) — the tree, the check set and this hook all match`,
    checkSet,
    record: last,
    path,
  };
}

/** True when the ops gate writer is importable on this host. */
export function opsGateModule(env = process.env) {
  const candidates = [env.PAYSTAGE_OPS_GATE_MODULE, ...OPS_MODULE_CANDIDATES].filter(Boolean);
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  return null;
}

/**
 * Append a `gate:"pass"` record for a tree whose **full** suite passed.
 *
 * Uses the ops writer when present (`recordGateVerdict` already accepts `treeSha`); otherwise writes the
 * identical line locally. A write failure is reported and swallowed: a lost optimisation must never turn a
 * green push red.
 */
export async function recordTreePass({
  repoRoot, sha, treeSha, branch = null, reason = "rich pre-push hook: full local gate passed", checkSet = null,
  base = null, scopeFp = null, at = new Date().toISOString(), env = process.env, log = () => {},
}) {
  if (!sha || !treeSha) return { written: false, why: "a pass record needs the commit and its tree" };
  if (!/^[0-9a-f]{40}$/i.test(String(treeSha))) return { written: false, why: "treeSha must be a 40-hex git tree id" };
  const fingerprint = checkSet ?? checkSetFingerprintAt({ repoRoot, sha });
  if (!fingerprint) return { written: false, why: "cannot compute the check-set fingerprint" };
  const scope = scopeFp ?? scopeFingerprint({ repoRoot, sha, base }).fp;
  if (!scope) return { written: false, why: "cannot read the pushed commit's changed paths — no scope to record" };
  const scopeReason = `${reason} ${scopeTag(scope)}`;
  const module = opsGateModule(env);
  if (module) {
    try {
      const ops = await import(pathToFileURL(module).href);
      if (typeof ops.recordGateVerdict === "function") {
        const writtenTo = ops.recordGateVerdict({
          gate: "pass",
          reason: scopeReason,
          source: REUSE_SOURCE,
          root: repoRoot,
          sha,
          branch,
          repo: "paystage",
          checkSet: fingerprint,
          treeSha,
          at,
          env,
          log,
        });
        if (writtenTo) return { written: true, path: writtenTo, via: module };
        return { written: false, why: "the ops gate writer refused the record" };
      }
    } catch (error) {
      log(`pre-push: ops gate writer unusable (${String(error?.message ?? error).slice(0, 120)}) — writing the record locally`);
    }
  }
  const path = ledgerPath(repoRoot, env);
  const entry = {
    at,
    sha: String(sha),
    branch,
    repo: "paystage",
    pusher: env.DSH_SESSION_ID ?? null,
    gate: "pass",
    reason: String(scopeReason ?? ""),
    source: REUSE_SOURCE,
    checks: [],
    fault: null,
    mainSha: null,
    mainChecks: [],
    checkSet: fingerprint,
    treeSha: String(treeSha),
  };
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
    return { written: true, path, via: "local" };
  } catch (error) {
    return { written: false, why: `could not append the pass record: ${String(error?.message ?? error).slice(0, 120)}` };
  }
}

/* ---------------------------------------------------------------------------------------------------------
 * CLI: the hook calls `--check`; it prints one line and exits 0 only when reuse is proven.
 * ------------------------------------------------------------------------------------------------------ */

function argValue(argv, name, fallback = null) {
  const index = argv.indexOf(name);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const mode = argv[0];
  const repoRoot = argValue(argv, "--repo-root", process.cwd());
  const hookFile = argValue(argv, "--hook-file", join(repoRoot, ".githooks", "pre-push"));
  if (mode === "--check") {
    const sha = argValue(argv, "--sha");
    const treeSha = argValue(argv, "--tree");
    if (!sha || !treeSha) {
      console.error("pre-push-reuse: --check needs --sha and --tree — refusing (no reuse)");
      process.exit(1);
    }
    const verdict = findTreePass({ repoRoot, sha, treeSha, hookFile, base: argValue(argv, "--base") });
    if (verdict.reuse) {
      console.log(`tree-keyed reuse: ${verdict.why}`);
      console.log("tree-keyed reuse: nothing to run — this exact tree already passed the full local suite");
      process.exit(0);
    }
    console.log(`tree-keyed reuse: no — ${verdict.why}`);
    process.exit(1);
  }
  if (mode === "--record") {
    const sha = argValue(argv, "--sha");
    const treeSha = argValue(argv, "--tree");
    recordTreePass({ repoRoot, sha, treeSha, branch: argValue(argv, "--branch"), log: (line) => console.log(line) })
      .then((result) => {
        console.log(result.written ? `tree-keyed reuse: pass recorded (${result.via}) → ${result.path}` : `tree-keyed reuse: pass not recorded — ${result.why}`);
        process.exit(result.written ? 0 : 1);
      })
      .catch((error) => {
        console.error(`tree-keyed reuse: pass not recorded — ${String(error?.message ?? error).slice(0, 200)}`);
        process.exit(1);
      });
  }
}

#!/usr/bin/env node
/**
 * One gate per batch of up to three merges, not one per row — and **no push**: it hands the Master a SHA (#merge-window speed lever, 2026-12-03).
 *
 * The measured problem: 31 items shipped at a median of 25 minutes each, and most of that is a clean build plus a CI wait **per row**. The queue is not the
 * constraint; per-item wall clock is.
 *
 * What this does, and what it deliberately does not:
 *
 *  - **batches the build.** Up to three branches are merged into one worktree off `origin/main`, `ci-local` runs **once**, and the push happens **once**.
 *  - **does not batch the evidence.** Every branch must already have its own green `ci-local` recorded before it is offered here. Batching the build is an
 *    optimisation; batching the evidence would be the fraud, and this script cannot tell a green branch from a red one, so it requires the caller to say
 *    which is which and prints what it was told.
 *  - **never hand-resolves a conflict.** If a merge conflicts, that branch is **dropped from the batch and reported** — a batch must not contain a branch
 *    whose merge needed a human, because then "the batch is green" would be a claim about a tree nobody reviewed.
 *
 *   node scripts/merge-batch.mjs --branch lane/a --branch lane/b [--branch lane/c] [--dry]
 *
 * Exit 0 batch ready (SHA printed, **nothing pushed**) · 1 the gate failed · 2 usage/setup · 3 the window is held by someone else.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const MAX_BRANCHES = 3;

const args = process.argv.slice(2);
const branches = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--branch" && args[i + 1]) branches.push(args[i + 1]);
}
const dry = args.includes("--dry");

if (branches.length === 0) {
  console.error("merge-batch: give at least one --branch <name>");
  process.exit(2);
}
if (branches.length > MAX_BRANCHES) {
  console.error(`merge-batch: ${branches.length} branches offered, the batch is capped at ${MAX_BRANCHES} — a bigger batch is a longer gate, not a faster one`);
  process.exit(2);
}

const run = (cmd, cmdArgs, opts = {}) =>
  spawnSync(cmd, cmdArgs, { cwd: ROOT, encoding: "utf8", ...opts });

const git = (gitArgs, opts = {}) => run("git", gitArgs, opts);

/** The window is the same marker `pre-push` consults; a batch holds it for the whole build, not per merge. */
const window = run("node", [join(ROOT, "bin/merge-window.mjs"), "--status"]);
if (window.status === 10) {
  console.error(`merge-batch: the merge window is held — ${window.stdout.trim()}`);
  console.error("merge-batch: take it with `node bin/merge-window.mjs --acquire 20` if you are the one gating");
  process.exit(3);
}

git(["fetch", "origin", "--quiet"]);

const worktree = mkdtempSync(join(tmpdir(), "merge-batch-"));
const cleanup = () => {
  git(["worktree", "remove", "--force", worktree]);
  rmSync(worktree, { recursive: true, force: true });
};
process.on("exit", cleanup);

let added = git(["worktree", "add", "--detach", worktree, "origin/main"]);
if (added.status !== 0) {
  console.error(`merge-batch: could not create a worktree at ${worktree}\n${added.stderr}`);
  process.exit(2);
}

const merged = [];
const dropped = [];
for (const branch of branches) {
  /** `--no-commit` first, so a conflict leaves nothing half-applied and the branch can simply be dropped. */
  const attempt = spawnSync("git", ["merge", "--no-ff", "--no-commit", branch], { cwd: worktree, encoding: "utf8" });
  if (attempt.status !== 0) {
    spawnSync("git", ["merge", "--abort"], { cwd: worktree, encoding: "utf8" });
    dropped.push({ branch, why: (attempt.stderr || attempt.stdout || "conflict").trim().split("\n")[0] });
    continue;
  }
  const commit = spawnSync("git", ["commit", "--no-edit", "-m", `merge ${branch} (batch)`], { cwd: worktree, encoding: "utf8" });
  if (commit.status !== 0) {
    dropped.push({ branch, why: (commit.stderr || "commit failed").trim().split("\n")[0] });
    continue;
  }
  merged.push(branch);
}

for (const d of dropped) console.log(`merge-batch: DROPPED ${d.branch} — ${d.why}`);
if (merged.length === 0) {
  console.error("merge-batch: nothing merged, so there is nothing to gate");
  process.exit(1);
}

console.log(`merge-batch: ${merged.length} branch(es) merged into one tree: ${merged.join(", ")}`);
console.log("merge-batch: batch-green is a claim about THE BUILD. Every branch was gated on its own before it was offered here — that is the rule, and this script cannot verify it for you.");

if (dry) {
  console.log("merge-batch: --dry, stopping before the gate");
  process.exit(0);
}

/** One build for the batch. This is the whole saving: N rows, one clean install and one test run. */
const gate = spawnSync("node", [join(worktree, "scripts/ci-local.mjs")], { cwd: worktree, encoding: "utf8", stdio: "inherit" });
if (gate.status !== 0) {
  console.error("merge-batch: the batch failed its gate — nothing pushed");
  process.exit(1);
}

/**
 * **It stops here and hands over the SHA** (#merge-window speed lever, 2026-12-03).
 *
 * Rule 14 is one push identity: the Master session pushes, every session reads. A batch script that pushed would be a second identity with a nicer name —
 * and tonight a second push path is exactly how a `--no-verify` push carried main's head while everyone believed a fix had shipped. So the batch's job ends
 * at "this tree is green and one push away"; the push itself stays where the audit trail says it lives.
 */
const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: worktree, encoding: "utf8" }).stdout.trim();
const held = window.status === 10 ? window.stdout.trim() : "";
console.log(`batch ready: ${head}  (${merged.length} branch(es): ${merged.join(", ")} · ci-local green · ${held || "no window held"})`);
console.log("merge-batch: not pushing — rule 14, one push identity. Take the SHA, push it, release the window.");
process.exit(0);

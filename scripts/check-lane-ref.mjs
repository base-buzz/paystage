#!/usr/bin/env node
/**
 * A SHA without a ref is not a deliverable (#lane-ref, 2026-12-03).
 *
 * Twice in one day work was reported as a SHA that no branch the pusher could see contained — `lane-8` in the morning, and the gate-speed work in the
 * evening, which had been committed onto a different lane's branch entirely. A worktree is not a handoff: a detached HEAD or a mis-aimed commit is work
 * that exists, is green, and cannot be fetched.
 *
 *   node scripts/check-lane-ref.mjs <sha> [<sha> …]     # exit 0 every sha is on a branch · 1 one is not
 *   node scripts/check-lane-ref.mjs --self                                 # the current HEAD
 *
 * The rule it enforces, for the lane brief: **a lane is complete only when its branch exists by name, its commits are reachable from that ref, and the
 * report names the ref.**
 */
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const self = args.includes("--self");
const shas = self ? ["HEAD"] : args.filter((arg) => !arg.startsWith("--"));

if (shas.length === 0) {
  console.error("check-lane-ref: give a sha, or --self for the current HEAD");
  process.exit(2);
}

const git = (...gitArgs) => spawnSync("git", gitArgs, { encoding: "utf8" });

let failed = 0;
for (const sha of shas) {
  const resolved = git("rev-parse", "--short", `${sha}^{commit}`);
  if (resolved.status !== 0) {
    console.error(`check-lane-ref: ${sha} is not a commit`);
    failed = 1;
    continue;
  }
  const short = resolved.stdout.trim();
  const branches = git("branch", "--contains", `${sha}^{commit}`, "--format=%(refname:short)")
    .stdout.split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line !== "(HEAD detached at)" && !line.startsWith("("));

  if (branches.length === 0) {
    console.error(`check-lane-ref: ${short} is on NO branch — a worktree or detached HEAD is not a handoff`);
    failed = 1;
    continue;
  }
  console.log(`check-lane-ref: ${short} is on ${branches.join(", ")}`);
}

process.exit(failed);

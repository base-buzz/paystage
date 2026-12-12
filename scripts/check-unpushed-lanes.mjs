#!/usr/bin/env node
/**
 * A lane worktree can hold commits that exist on no remote branch, and then nothing sees them (#980).
 *
 * On 2026-12-12 `/work/wt-980` held two commits with **no remote branch at all**, so the store showed the row as
 * `taken` while nothing was on origin: the mirror, `check-closures` and the merge queue were all blind to it at the
 * same time. A lane is expected to be short-lived. When it stops being pushed, the only signal was somebody noticing.
 *
 * This is that signal. It scans the lane worktrees under `LANE_ROOT` (default `/work`), keeps the ones whose branch
 * matches `lane/*`, asks git how many commits are not contained in any remote branch, and takes the age of the branch
 * tip. A lane with at least one uncontained commit whose newest commit is older than the threshold is a finding.
 *
 *   node scripts/check-unpushed-lanes.mjs
 *   node scripts/check-unpushed-lanes.mjs --json
 *   node scripts/check-unpushed-lanes.mjs --max-age-minutes 600
 *   LANE_ROOT=/tmp/fixture node scripts/check-unpushed-lanes.mjs
 *
 * **The orphan case is part of the check, not an exception to it.** A `wt-*` directory can exist with no `.git` at
 * all (an interrupted `git worktree add`, a directory copied from elsewhere). It is reported by name as an orphan
 * rather than skipped or thrown: a lane that cannot prove what it holds is exactly what this check exists for.
 *
 * Exit 0 no stale unpushed lane · 1 finding (stale unpushed lane, orphan, or unreadable worktree) · 2 cannot run.
 * A missing `LANE_ROOT` is **not** a failure: a CI runner has no lanes, so it passes there.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const flag = (name, fallback) => {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) {
    console.error(`unpushed-lanes: ${name} needs a value`);
    process.exit(2);
  }
  return value;
};

const laneRoot = flag("--lane-root", process.env.LANE_ROOT ?? "/work");
const thresholdRaw = flag("--max-age-minutes", process.env.LANE_MAX_AGE_MINUTES ?? "30");
const thresholdMinutes = Number(thresholdRaw);
if (!Number.isFinite(thresholdMinutes) || thresholdMinutes <= 0) {
  console.error(`unpushed-lanes: --max-age-minutes must be a positive number, got ${thresholdRaw}`);
  process.exit(2);
}
const json = has("--json");
const now = Date.now();

/** A runner has no lane root, and that is a pass — there is no lane there that could be stranded. */
if (!existsSync(laneRoot)) {
  if (json) console.log("[]");
  else console.log(`unpushed-lanes: no lane root at ${laneRoot} — a runner has none, nothing to check`);
  process.exit(0);
}

let entries;
try {
  entries = readdirSync(laneRoot, { withFileTypes: true });
} catch (error) {
  console.error(`unpushed-lanes: cannot read ${laneRoot} (${error?.code ?? "unknown error"})`);
  process.exit(2);
}

/** The lane convention is `wt-*`; scanning the directory is what lets an orphan (no `.git`) be seen at all. */
const candidates = entries
  .filter((entry) => entry.name.startsWith("wt-") && entry.isDirectory())
  .map((entry) => join(laneRoot, entry.name))
  .sort();

const git = (cwd, argv) =>
  execFileSync("git", ["-C", cwd, ...argv], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 }).trim();

const findings = [];
let readableLanes = 0;

for (const worktree of candidates) {
  if (!existsSync(join(worktree, ".git"))) {
    findings.push({
      kind: "orphan",
      worktree,
      name: worktree.slice(laneRoot.length).replace(/^\/+/, ""),
      reason: "no .git, so it cannot prove anything it holds is on a remote",
    });
    continue;
  }

  let branch;
  try {
    branch = git(worktree, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch (error) {
    findings.push({
      kind: "unreadable",
      worktree,
      reason: `git could not read the worktree (${String(error?.stderr ?? error?.message ?? "unknown").trim() || "unknown"})`,
    });
    continue;
  }
  /** `/work` also holds the main checkout and scratch worktrees; only a lane branch is this check's business. */
  if (!branch.startsWith("lane/")) continue;
  readableLanes += 1;

  const laneName = branch.slice("lane/".length);
  const rowMatch = /^(\d+)/.exec(laneName);
  const rowId = rowMatch ? `#${rowMatch[1]}` : null;

  let commits;
  let tipSeconds;
  try {
    commits = Number(git(worktree, ["rev-list", "--count", branch, "--not", "--remotes"]));
    tipSeconds = Number(git(worktree, ["log", "-1", "--format=%ct", branch]));
  } catch (error) {
    findings.push({
      kind: "unreadable",
      worktree,
      branch,
      rowId,
      reason: `git could not count unpushed commits (${String(error?.stderr ?? error?.message ?? "unknown").trim() || "unknown"})`,
    });
    continue;
  }
  if (!Number.isFinite(commits) || !Number.isFinite(tipSeconds)) {
    findings.push({ kind: "unreadable", worktree, branch, rowId, reason: "git returned a non-numeric commit count or timestamp" });
    continue;
  }
  if (commits === 0) continue;

  const ageMinutes = Math.max(0, (now - tipSeconds * 1000) / 60_000);
  if (ageMinutes > thresholdMinutes) {
    findings.push({
      kind: "unpushed",
      rowId,
      branch,
      worktree,
      commits,
      ageMinutes: Math.floor(ageMinutes),
      thresholdMinutes,
    });
  }
}

if (findings.length === 0) {
  if (json) console.log("[]");
  else {
    console.log(
      `unpushed-lanes: ${readableLanes} lane worktree(s) under ${laneRoot}; no lane holds a commit older than ${thresholdMinutes} min that is on no remote`,
    );
  }
  process.exit(0);
}

if (json) {
  console.log(JSON.stringify(findings, null, 2));
} else {
  console.error(`unpushed-lanes: ${findings.length} lane worktree(s) under ${laneRoot} need attention`);
  for (const finding of findings) {
    if (finding.kind === "unpushed") {
      const label = finding.rowId ?? "(no row id in branch)";
      console.error(
        `  ${label}  ${finding.branch}  ${finding.commits} commit(s) not on any remote branch · newest ${finding.ageMinutes} min old (limit ${thresholdMinutes}) · ${finding.worktree}`,
      );
    } else if (finding.kind === "orphan") {
      console.error(`  orphan  ${finding.name}  ${finding.worktree} — ${finding.reason}`);
    } else {
      console.error(`  unreadable  ${finding.branch ?? finding.worktree}  ${finding.worktree} — ${finding.reason}`);
    }
  }
  console.error("  An unpushed lane is invisible to the mirror, check-closures and the merge queue at once: push it or remove the worktree.");
}
process.exit(1);

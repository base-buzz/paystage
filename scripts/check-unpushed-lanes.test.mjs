/**
 * The four verdicts `check-unpushed-lanes.mjs` must keep (#980):
 *
 *   1. a fresh unpushed commit is **green** — a lane is allowed to be ahead of origin while it works;
 *   2. an unpushed commit older than the threshold is **red**, and the finding names the row id from the branch;
 *   3. a lane whose commits are all on a remote branch is **green**, however old they are;
 *   4. the threshold is an argument, so a test can move it and the verdict follows;
 *   5. a `wt-*` directory with no `.git` is reported as an **orphan**, never thrown.
 *
 * Everything is a temp git repo plus a temp lane root: no network, and no dependency on the real `/work` tree.
 *
 *   node --test scripts/check-unpushed-lanes.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const SCRIPT = fileURLToPath(new URL("./check-unpushed-lanes.mjs", import.meta.url));

const git = (cwd, argv, env = {}) =>
  execFileSync("git", argv, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/** Runs the check as a child process, so the exit code is the real one rather than a thrown assertion. */
function run(laneRoot, extra = []) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...extra], {
      env: { ...process.env, LANE_ROOT: laneRoot },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (error) {
    return { code: error.status ?? -1, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

/**
 * One repo with an `origin` bare remote and `main` pushed, so a lane commit starts from a commit that is already on a
 * remote — the same shape as a real lane cut from `origin/main`.
 */
function makeRepo(t) {
  const tmp = mkdtempSync(join(tmpdir(), "unpushed-lanes-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const origin = join(tmp, "origin.git");
  const repo = join(tmp, "repo");
  git(tmp, ["init", "--bare", "-b", "main", origin]);
  git(tmp, ["init", "-b", "main", repo]);
  git(repo, ["config", "user.email", "lane-test@example.invalid"]);
  git(repo, ["config", "user.name", "lane test"]);
  writeFileSync(join(repo, "README.md"), "base\n");
  git(repo, ["add", "README.md"]);
  git(repo, ["commit", "-m", "base"]);
  git(repo, ["remote", "add", "origin", origin]);
  git(repo, ["push", "-u", "origin", "main"]);
  return { tmp, repo };
}

/**
 * Adds a worktree on a new lane branch with one commit. `ageMinutes` backdates both author and committer dates, which
 * is how a stale lane is produced without waiting for the clock or faking the check's own `Date.now()`.
 */
function addLane(repo, worktree, branch, { ageMinutes = 0 } = {}) {
  mkdirSync(join(worktree, ".."), { recursive: true });
  git(repo, ["worktree", "add", "-b", branch, worktree]);
  writeFileSync(join(worktree, `${branch.replaceAll("/", "-")}.txt`), "lane\n");
  git(worktree, ["add", "."]);
  const date = new Date(Date.now() - ageMinutes * 60_000).toISOString();
  git(worktree, ["commit", "-m", `work on ${branch}`], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

test("a fresh unpushed lane is green", (t) => {
  const { repo } = makeRepo(t);
  const laneRoot = join(repo, "..", "lanes-fresh");
  addLane(repo, join(laneRoot, "wt-980-fresh"), "lane/980-fresh");
  const result = run(laneRoot);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /no lane holds a commit older than 30 min/);
});

test("a stale unpushed lane exits 1 and names the row id from the branch", (t) => {
  const { repo } = makeRepo(t);
  const laneRoot = join(repo, "..", "lanes-stale");
  addLane(repo, join(laneRoot, "wt-1049-missing-api"), "lane/1049-missing-api", { ageMinutes: 120 });

  const text = run(laneRoot);
  assert.equal(text.code, 1, "a stale unpushed lane must be a finding");
  assert.match(text.stderr, /#1049/);
  assert.match(text.stderr, /lane\/1049-missing-api/);
  assert.match(text.stderr, /120 min old|119 min old/);
  assert.match(text.stderr, /1 commit\(s\) not on any remote branch/);

  const json = run(laneRoot, ["--json"]);
  assert.equal(json.code, 1);
  const findings = JSON.parse(json.stdout);
  assert.equal(findings.length, 1);
  assert.deepEqual(
    { kind: findings[0].kind, rowId: findings[0].rowId, branch: findings[0].branch, commits: findings[0].commits },
    { kind: "unpushed", rowId: "#1049", branch: "lane/1049-missing-api", commits: 1 },
  );
  assert.ok(findings[0].ageMinutes >= 119, `age was ${findings[0].ageMinutes}`);
  assert.equal(findings[0].thresholdMinutes, 30);
});

test("a lane whose commits are all on a remote branch is green even when the commit is old", (t) => {
  const { repo } = makeRepo(t);
  const laneRoot = join(repo, "..", "lanes-pushed");
  const worktree = join(laneRoot, "wt-436-pushed");
  addLane(repo, worktree, "lane/436-pushed", { ageMinutes: 300 });
  git(worktree, ["push", "origin", "lane/436-pushed"]);

  const result = run(laneRoot);
  assert.equal(result.code, 0, result.stderr);
  const json = run(laneRoot, ["--json"]);
  assert.equal(json.code, 0);
  assert.deepEqual(JSON.parse(json.stdout), []);
});

test("the timestamp threshold is an argument: the same lane is red at 30 minutes and green at 180", (t) => {
  const { repo } = makeRepo(t);
  const laneRoot = join(repo, "..", "lanes-threshold");
  addLane(repo, join(laneRoot, "wt-777-threshold"), "lane/777-threshold", { ageMinutes: 90 });

  const strict = run(laneRoot);
  assert.equal(strict.code, 1);
  assert.match(strict.stderr, /#777/);

  const relaxed = run(laneRoot, ["--max-age-minutes", "180"]);
  assert.equal(relaxed.code, 0, relaxed.stderr);
  assert.match(relaxed.stdout, /180 min/);

  const tighter = run(laneRoot, ["--max-age-minutes", "60"]);
  assert.equal(tighter.code, 1);
  assert.match(tighter.stderr, /60/);
});

test("a wt-* directory with no .git is reported as an orphan, not thrown", (t) => {
  const { repo } = makeRepo(t);
  const laneRoot = join(repo, "..", "lanes-orphan");
  const orphan = join(laneRoot, "wt-976b-orphan");
  mkdirSync(orphan, { recursive: true });
  writeFileSync(join(orphan, "left-behind.txt"), "an interrupted worktree\n");

  const text = run(laneRoot);
  assert.equal(text.code, 1, "an orphan must be a finding, not a crash");
  assert.match(text.stderr, /orphan/);
  assert.match(text.stderr, /wt-976b-orphan/);

  const json = run(laneRoot, ["--json"]);
  assert.equal(json.code, 1);
  const findings = JSON.parse(json.stdout);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "orphan");
  assert.equal(findings[0].name, "wt-976b-orphan");
});

test("a missing lane root is a pass: a runner has no lanes", (t) => {
  const { repo } = makeRepo(t);
  const absent = join(repo, "..", "no-such-lane-root");
  const result = run(absent);
  assert.equal(result.code, 0);
  assert.match(result.stdout, /nothing to check/);
});

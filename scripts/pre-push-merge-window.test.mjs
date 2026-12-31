/**
 * The merge-window guard in `.githooks/pre-push` (#merge-window, 2026-12-03).
 *
 * The regression this pins (2026-12-31): the hook parsed `held by <holder> until` only, while
 * `merge-window --acquire` records `worktree` and `--status` prints
 * `merge-window: held by <holder> from <worktree> until <expiresAt>`. The narrow pattern matched nothing,
 * extracted no holder, and the refusal was skipped for every marker a session actually acquires — a guard that
 * did nothing. These fixtures run the real hook against markers `--acquire` really wrote, both marker spellings
 * (with and without a `from <worktree>` field), and the holder's own window so the guard is not simply always
 * refusing.
 *
 *   node --test scripts/pre-push-merge-window.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = join(ROOT, ".githooks", "pre-push");
const MERGE_WINDOW = join(ROOT, "bin", "merge-window.mjs");

const tempDirs = [];
function tempDir(prefix = "pre-push-merge-window-") {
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

/**
 * A throwaway repository the real hook can run in: the real hook, the real `bin/merge-window.mjs`, and a suite
 * stub. The suite is not under test here — the guard refuses before it, and a holder's own window must reach it.
 */
function fixtureRepo() {
  const dir = tempDir("pre-push-mw-repo-");
  git(dir, ["init", "-q", "-b", "main"]);
  mkdirSync(join(dir, ".githooks"), { recursive: true });
  mkdirSync(join(dir, "bin"), { recursive: true });
  mkdirSync(join(dir, "scripts"), { recursive: true });
  writeFileSync(join(dir, ".githooks", "pre-push"), readFileSync(HOOK, "utf8"));
  cpSync(join(ROOT, ".githooks", "lib"), join(dir, ".githooks", "lib"), { recursive: true });
  writeFileSync(join(dir, "bin", "merge-window.mjs"), readFileSync(MERGE_WINDOW, "utf8"));
  writeFileSync(join(dir, "scripts", "pre-push-suite.mjs"), "process.exit(0);\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "fixture"]);
  git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  const opsState = join(dir, "ops-state");
  mkdirSync(opsState, { recursive: true });
  return { dir, sha: git(dir, ["rev-parse", "HEAD"]), marker: join(dir, "merge-window"), opsState };
}

const baseEnv = (repo, session, extra = {}) => ({
  ...process.env,
  DSH_SESSION_ID: session,
  MERGE_WINDOW_FILE: repo.marker,
  OPS_STATE_DIR: repo.opsState,
  PAYSTAGE_PREPUSH_SEQUENTIAL: "1",
  ...extra,
});

/** Take the window the way a session really does, so the marker is written by `--acquire`, not by a fixture. */
function acquire(repo, session) {
  execFileSync(process.execPath, [join(repo.dir, "bin", "merge-window.mjs"), "--acquire", "10"], {
    cwd: repo.dir, env: baseEnv(repo, session), encoding: "utf8",
  });
}

/** Exactly the bytes the hook reads: `merge-window --status` from the pushed checkout (exit 10 when held). */
function status(repo, session) {
  const r = spawnSync(process.execPath, [join(repo.dir, "bin", "merge-window.mjs"), "--status"], {
    cwd: repo.dir, env: baseEnv(repo, session), encoding: "utf8",
  });
  return `${r.stdout ?? ""}`.trim();
}

/** Run the real hook for a plain (non-rewriting) push of `main` at the fixture commit. */
function runHook(repo, session, extra = {}) {
  return spawnSync("/bin/bash", [join(repo.dir, ".githooks", "pre-push")], {
    cwd: repo.dir,
    input: `refs/heads/main ${repo.sha} refs/heads/main ${repo.sha}\n`,
    encoding: "utf8",
    timeout: 120_000,
    env: baseEnv(repo, session, extra),
  });
}

const output = (r) => `${r.stdout}${r.stderr}`;

test("merge-window: a marker `--acquire` wrote (from <worktree> until) refuses another session", () => {
  const repo = fixtureRepo();
  acquire(repo, "session-deadbeef");
  const printed = status(repo, "session-deadbeef");
  assert.match(printed, new RegExp(`held by session-deadbeef from ${repo.dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} until`), "the real marker carries from <worktree> until");

  const r = runHook(repo, "session-1111aaaa");
  assert.equal(r.status, 1, output(r));
  assert.match(output(r), /the merge window is held by session-deadbeef/);
});

test("merge-window: a marker with no worktree field (held by <holder> until) refuses too", () => {
  const repo = fixtureRepo();
  const expiresAt = new Date(Date.now() + 600_000).toISOString();
  writeFileSync(repo.marker, `${JSON.stringify({ holder: "session-deadbeef", owner: "session-deadbeef", acquiredAt: new Date().toISOString(), expiresAt, minutes: 10 })}\n`);
  const printed = status(repo, "session-deadbeef");
  assert.match(printed, /held by session-deadbeef until/);
  assert.doesNotMatch(printed, / from /, "no worktree field means no from <worktree>");

  const r = runHook(repo, "session-1111aaaa");
  assert.equal(r.status, 1, output(r));
  assert.match(output(r), /the merge window is held by session-deadbeef/);
});

test("merge-window: the holder's own window is not refused", () => {
  const repo = fixtureRepo();
  acquire(repo, "session-attended");
  const r = runHook(repo, "session-attended");
  assert.equal(r.status, 0, output(r));
  assert.doesNotMatch(output(r), /the merge window is held by/);
});

test("merge-window: a held window whose holder cannot be read is refused, not skipped", () => {
  const repo = fixtureRepo();
  const expiresAt = new Date(Date.now() + 600_000).toISOString();
  writeFileSync(repo.marker, `${JSON.stringify({ expiresAt, minutes: 10 })}\n`);
  const printed = status(repo, "session-1111aaaa");
  assert.match(printed, /held by an unnamed session until/);

  const r = runHook(repo, "session-1111aaaa");
  assert.equal(r.status, 1, output(r));
  assert.match(output(r), /the merge window is held but its holder could not be read/);
});

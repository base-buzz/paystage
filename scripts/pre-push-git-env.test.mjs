/**
 * #2126: the pre-push hook must not leak the pushed repository's git environment into its checks.
 *
 * On 2026-12-27 a push inherited GIT_DIR, the hook ran `node scripts/ci-local.mjs`, and
 * bin/close-shipped.test.mjs's throwaway-repo commit landed as 00fad49b8 (a stray file.txt) on the
 * pushed branch and main. The hook now sources `.githooks/lib/scrub-git-env.sh` after it finds its
 * own root, and these tests pin both halves:
 *
 *   1. with the repo-location variables poisoned, the scrub makes a temp-repo `git -C <tmp> commit`
 *      land in the temp repo and leaves the enclosing repo's HEAD, branch and index untouched;
 *   2. the same commit without the scrub moves the enclosing repo's HEAD — the poison is real, so
 *      test 1 fails if the unset line disappears;
 *   3. a real `git push` (poisoned, hook sourced from the repo root) runs the hook's own
 *      `git rev-parse`, `git merge-base`, `git diff` and `git status` successfully after the scrub;
 *   4. source assertions require the hook to source the scrub after its root/cwd and the helper to
 *      unset the four required variables (plus the object/quarantine pointers).
 *
 *   node --test scripts/pre-push-git-env.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = join(ROOT, ".githooks", "pre-push");
const SCRUB = join(ROOT, ".githooks", "lib", "scrub-git-env.sh");

const REQUIRED_VARS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"];
const EXTRA_VARS = ["GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_QUARANTINE_PATH"];
const SCRUBBED_VARS = [...REQUIRED_VARS, ...EXTRA_VARS];

/** The box's TMPDIR may be unwritable in a lane; fall back to an ignored temp dir under the worktree. */
function scratch(prefix) {
  try {
    return mkdtempSync(join(tmpdir(), prefix));
  } catch {
    return mkdtempSync(join(ROOT, "scripts", "fixtures", `.tmp-${prefix}`));
  }
}

/** The guard itself must not be poisoned by a leaked env while it sets up throwaway repos. */
function cleanGitEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return { ...env, ...extra };
}

const shellQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

function git(repo, args, options = {}) {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    env: cleanGitEnv(options.env),
  }).trim();
}

function initRepo(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q"]);
  git(dir, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  git(dir, ["config", "user.email", "guard@example.com"]);
  git(dir, ["config", "user.name", "guard"]);
  git(dir, ["config", "commit.gpgsign", "false"]);
}

function commitFile(dir, name, contents, message) {
  writeFileSync(join(dir, name), contents);
  git(dir, ["add", name]);
  git(dir, ["commit", "-q", "-m", message]);
}

/**
 * What a caller's environment holds when git runs a pre-push hook: git preserves the repository
 * location it was invoked with. The default push below has none; the occurrences here are the
 * ones the 2026-12-27 push leaked into ci-local.
 */
function poisonedEnv(outer, extra = {}) {
  return cleanGitEnv({
    GIT_DIR: join(outer, ".git"),
    GIT_WORK_TREE: outer,
    GIT_INDEX_FILE: join(outer, ".git", "index"),
    GIT_COMMON_DIR: join(outer, ".git"),
    GIT_OBJECT_DIRECTORY: join(outer, ".git", "objects"),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(outer, ".git", "objects"),
    ...extra,
  });
}

test("the hook's scrub keeps a temp-repo commit out of the enclosing repo", () => {
  const dir = scratch("pre-push-git-env-");
  try {
    const outer = join(dir, "outer");
    const inner = join(dir, "inner");
    initRepo(outer);
    commitFile(outer, "outer.txt", "outer\n", "outer init");
    initRepo(inner);
    writeFileSync(join(inner, "file.txt"), "inside temp repo\n");

    const headBefore = git(outer, ["rev-parse", "HEAD"]);
    const branchBefore = git(outer, ["symbolic-ref", "--short", "HEAD"]);
    const treeBefore = git(outer, ["ls-tree", "-r", "--name-only", "HEAD"]);

    const script = [
      "set -euo pipefail",
      `. ${shellQuote(SCRUB)}`,
      'git -C "$INNER" add file.txt',
      'git -C "$INNER" commit -q -m "commit from temp repo"',
    ].join("\n");

    const result = spawnSync("bash", ["-c", script], {
      // git runs a pre-push hook from the root of the pushed working tree.
      cwd: outer,
      env: poisonedEnv(outer, { INNER: inner }),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `scrubbed git failed: ${result.stderr}`);

    // The commit exists in the throwaway repo.
    assert.equal(git(inner, ["log", "-1", "--format=%s"]), "commit from temp repo");
    assert.equal(git(inner, ["rev-parse", "--abbrev-ref", "HEAD"]), "main");
    assert.match(git(inner, ["show", "--name-only", "--format=", "HEAD"]), /file\.txt/);

    // Nothing moved in the repo that passed the poisoned environment down.
    assert.equal(git(outer, ["rev-parse", "HEAD"]), headBefore, "the enclosing repo HEAD must not move");
    assert.equal(git(outer, ["symbolic-ref", "--short", "HEAD"]), branchBefore, "the enclosing branch must not move");
    assert.equal(git(outer, ["ls-tree", "-r", "--name-only", "HEAD"]), treeBefore, "no stray file may land in the enclosing tree");
    assert.equal(git(outer, ["status", "--porcelain"]), "", "the enclosing index/worktree must stay clean");

    // Every repo-location pointer is gone from the shell that went on to run the commit.
    const envResult = spawnSync("bash", ["-c", `. ${shellQuote(SCRUB)}; env`], {
      cwd: outer,
      // pre-push has no quarantine of its own, but the scrub still removes the pointer if
      // an enclosing receive-pack exported it.
      env: poisonedEnv(outer, { GIT_QUARANTINE_PATH: join(outer, ".git", "quarantine") }),
      encoding: "utf8",
    });
    assert.equal(envResult.status, 0, envResult.stderr);
    const stillSet = envResult.stdout
      .split("\n")
      .filter((line) => SCRUBBED_VARS.some((name) => line.startsWith(`${name}=`)));
    assert.deepEqual(stillSet, [], "the scrub must unset every repo-location variable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("control: the same poison moves the enclosing repo when the scrub is not applied", () => {
  const dir = scratch("pre-push-git-env-control-");
  try {
    const outer = join(dir, "outer");
    const inner = join(dir, "inner");
    initRepo(outer);
    commitFile(outer, "outer.txt", "outer\n", "outer init");
    initRepo(inner);
    const headBefore = git(outer, ["rev-parse", "HEAD"]);

    const result = spawnSync("bash", ["-c", 'git -C "$INNER" commit -q --allow-empty -m "leaked commit"'], {
      cwd: outer,
      env: poisonedEnv(outer, { INNER: inner }),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);

    assert.notEqual(
      git(outer, ["rev-parse", "HEAD"]),
      headBefore,
      "the poisoned env must be able to move the enclosing HEAD, or test 1 proves nothing",
    );
    assert.match(git(outer, ["log", "-1", "--format=%s"]), /leaked commit/);
    const innerHead = spawnSync("git", ["-C", inner, "rev-parse", "--verify", "HEAD"], {
      env: cleanGitEnv(),
      encoding: "utf8",
    });
    assert.notEqual(innerHead.status, 0, "the leaked commit must not land in the temp repo");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the hook's own git commands still work from cwd after the scrub under a real git push", () => {
  const dir = scratch("pre-push-git-env-push-");
  try {
    const remote = join(dir, "remote.git");
    const local = join(dir, "local");
    execFileSync("git", ["init", "-q", "--bare", remote], { env: cleanGitEnv() });
    initRepo(local);
    commitFile(local, "one.txt", "one\n", "first");
    git(local, ["remote", "add", "origin", remote]);
    git(local, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    const base = git(local, ["rev-parse", "HEAD"]);
    commitFile(local, "two.txt", "two\n", "second");
    const head = git(local, ["rev-parse", "HEAD"]);

    // The hook uses the same order as .githooks/pre-push: resolve root, cd, source the scrub, then
    // the git commands the real hook uses. A failure in any of them exits non-zero and fails the push.
    const out = join(dir, "hook-git.txt");
    const hookScript = [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'root=$(git rev-parse --show-toplevel)',
      'cd "$root" || exit 1',
      `. ${shellQuote(SCRUB)}`,
      `printf 'toplevel=%s\\n' "$(git rev-parse --show-toplevel)" > ${shellQuote(out)}`,
      `printf 'merge-base=%s\\n' "$(git merge-base HEAD origin/main)" >> ${shellQuote(out)}`,
      `git diff --name-only "$(git merge-base HEAD origin/main)" HEAD >> ${shellQuote(out)}`,
      `printf 'status=%s\\n' "$(git status --porcelain)" >> ${shellQuote(out)}`,
      `printf 'git-path=%s\\n' "$(git rev-parse --git-path MERGE_HEAD)" >> ${shellQuote(out)}`,
    ].join("\n");
    const hooksDir = join(local, ".git", "hooks");
    mkdirSync(hooksDir, { recursive: true });
    const hookPath = join(hooksDir, "pre-push");
    writeFileSync(hookPath, `${hookScript}\n`);
    chmodSync(hookPath, 0o755);

    const push = spawnSync("git", ["-C", local, "push", "origin", "HEAD:refs/heads/main"], {
      env: poisonedEnv(local),
      encoding: "utf8",
    });
    assert.equal(push.status, 0, `real git push failed: ${push.stderr}`);

    const lines = readFileSync(out, "utf8").split("\n").filter(Boolean);
    const expectedTop = git(local, ["rev-parse", "--show-toplevel"]);
    assert.ok(lines.includes(`toplevel=${expectedTop}`), `unexpected toplevel: ${lines.join(" | ")}`);
    assert.ok(lines.includes(`merge-base=${base}`), `unexpected merge-base: ${lines.join(" | ")}`);
    assert.ok(lines.includes("two.txt"), `diff did not see the new commit: ${lines.join(" | ")}`);
    assert.ok(lines.some((line) => line === "status=" || line.startsWith("status=")), "git status must run");
    assert.ok(lines.some((line) => line.startsWith("git-path=") && line.endsWith("MERGE_HEAD")), "git rev-parse --git-path must run");
    assert.equal(git(remote, ["rev-parse", "refs/heads/main"]), head, "the push must have landed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("source: the hook sources the scrub after its root, and the scrub unsets the repo-location variables", () => {
  const hook = readFileSync(HOOK, "utf8");
  const helper = readFileSync(SCRUB, "utf8");
  const lines = hook.split("\n");

  const rootIndex = lines.findIndex((line) => /^root=\$\(git rev-parse --show-toplevel\)\s*$/.test(line));
  const cdIndex = lines.findIndex((line) => /^cd "\$root" \|\| exit 1\s*$/.test(line));
  const sourceIndex = lines.findIndex(
    (line) => !/^\s*#/.test(line) && /^(?:if\s+!\s+)?\.\s+"?\$hook_dir\/lib\/scrub-git-env\.sh"?/.test(line),
  );

  assert.ok(rootIndex >= 0, ".githooks/pre-push must compute its root before the scrub");
  assert.ok(cdIndex > rootIndex, ".githooks/pre-push must cd to its root before the scrub");
  assert.ok(sourceIndex > cdIndex, ".githooks/pre-push must source the scrub after computing root/cwd");
  const beforeScrub = lines.slice(cdIndex + 1, sourceIndex).filter((line) => !/^\s*#/.test(line));
  assert.deepEqual(
    beforeScrub.filter((line) => /\b(?:node|git)\b/.test(line)),
    [],
    "no check or test may run before the git environment is scrubbed",
  );

  for (const name of SCRUBBED_VARS) {
    assert.match(
      helper,
      new RegExp(`^unset\\b[^\\n]*\\b${name}\\b`, "m"),
      `the pre-push scrub must unset ${name}`,
    );
  }
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

/**
 * #936: the closure path refuses to strike without a pass PIR, and a fail verdict leaves the row in the queue
 * with its remedial printed. These drive the real script against a throwaway git repo and a fixture backlog, so
 * the assertion is the strike (or its absence), not a mock.
 */
const ROOT = new URL("..", import.meta.url).pathname;
const DONE = "the thing is true and the check proves it";

function fixture(pir) {
  return [
    "936. Make closure pass a PIR",
    `    - done when: ${DONE}`,
    ...(pir ? [`    - PIR: ${JSON.stringify(pir)}`] : []),
    "",
  ].join("\n");
}

function repoWithCommit() {
  const dir = mkdtempSync(join(tmpdir(), "close-shipped-"));
  const repo = join(dir, "repo");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "config", "user.email", "lane@example.com"]);
  execFileSync("git", ["-C", repo, "config", "user.name", "lane"]);
  writeFileSync(join(repo, "file.txt"), "x\n");
  execFileSync("git", ["-C", repo, "add", "file.txt"]);
  execFileSync("git", ["-C", repo, "commit", "-q", "-m", "feat: close with a PIR (#936)", "-m", "Verified: node scripts/check-closure-pir.mjs"]);
  const backlog = join(dir, "backlog.md");
  return { dir, repo, backlog };
}

function run(repo, backlog) {
  return spawnSync(process.execPath, ["bin/close-shipped.mjs", "--repo", repo, "--backlog", backlog, "--since", "2 days ago", "--write"], {
    cwd: ROOT,
    encoding: "utf8",
  });
}

test("no PIR: the row is not struck", () => {
  const { backlog, repo } = repoWithCommit();
  writeFileSync(backlog, fixture(null));
  const result = run(repo, backlog);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no PIR record/);
  assert.match(readFileSync(backlog, "utf8"), /^936\. Make closure pass a PIR/);
});

test("pass PIR: the row is struck and the record stays in its block", () => {
  const { backlog, repo } = repoWithCommit();
  writeFileSync(backlog, fixture({
    done_when: DONE,
    evidence: ["#936"],
    verdict: "pass",
    reviewed_at: "2026-12-14T08:00:00.000Z",
    reviewer: "session-test",
  }));
  const result = run(repo, backlog);
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(backlog, "utf8");
  assert.match(text, /^936\. ~~Make closure pass a PIR~~/);
  assert.match(text, /"verdict":"pass"/);
});

test("fail PIR: the row stays in the queue and the remedial is printed", () => {
  const { backlog, repo } = repoWithCommit();
  writeFileSync(backlog, fixture({
    done_when: DONE,
    evidence: ["#936"],
    verdict: "fail",
    reviewed_at: "2026-12-14T08:00:00.000Z",
    reviewer: "session-test",
    remedial: "run the check against current main",
  }));
  const result = run(repo, backlog);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /returning it to the queue with the remedial: run the check against current main/);
  assert.match(readFileSync(backlog, "utf8"), /^936\. Make closure pass a PIR/);
});

test("a stale done-when is not a review of this row", () => {
  const { backlog, repo } = repoWithCommit();
  writeFileSync(backlog, fixture({
    done_when: "the condition the row used to have",
    evidence: ["#936"],
    verdict: "pass",
    reviewed_at: "2026-12-14T08:00:00.000Z",
    reviewer: "session-test",
  }));
  const result = run(repo, backlog);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not match the row's current done-when/);
  assert.match(readFileSync(backlog, "utf8"), /^936\. Make closure pass a PIR/);
});

test("an already-struck row is not struck a second time by a re-run", () => {
  const { backlog, repo } = repoWithCommit();
  writeFileSync(backlog, fixture({
    done_when: DONE,
    evidence: ["#936"],
    verdict: "pass",
    reviewed_at: "2026-12-14T08:00:00.000Z",
    reviewer: "session-test",
  }));
  const first = run(repo, backlog);
  assert.equal(first.status, 0, first.stderr);
  const once = readFileSync(backlog, "utf8");
  assert.match(once, /^936\. ~~Make closure pass a PIR~~/);

  // The same commit is still inside --since on a second pass. A closed row must be a no-op, not a double strike.
  const second = run(repo, backlog);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(readFileSync(backlog, "utf8"), once);
  assert.doesNotMatch(readFileSync(backlog, "utf8"), /~~~~/);
});

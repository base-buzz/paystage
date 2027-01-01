#!/usr/bin/env node
/**
 * Tests for `scripts/check-fixture-dates.mjs` — the guard added after a hardcoded live-pass expiry
 * (`expiresAt: "2027-01-01T00:00:00.000Z"`) passed on 2027-01-01 and made seven hosted assertions read as
 * `pass_expired` instead of the cap/allowlist refusal they pin.
 *
 *   node --test scripts/check-fixture-dates.test.mjs
 *
 * The point of these cases is that the guard is tripped: a planted future date must fail with file:line, a
 * computed date must pass, and a date in prose must not count. The scan date is passed with `--at` so these
 * fixtures never age into the failure they describe.
 *
 * Exit 0 all cases pass · 1 one failed (node:test's own code).
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(REPO_ROOT, "scripts", "check-fixture-dates.mjs");
const ANCHOR = "2027-01-01T00:00:00.000Z";

function fixtureRoot(files) {
  const root = mkdtempSync(join(tmpdir(), "fixture-dates-"));
  mkdirSync(join(root, "apps", "hosted", "tests"), { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    const path = join(root, "apps", "hosted", "tests", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  return root;
}

function run(args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", cwd: REPO_ROOT });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function scan(files, extra = []) {
  const root = fixtureRoot(files);
  try {
    return run(["--root", root, "--at", ANCHOR, ...extra]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("fails a future-dated fixture inside the horizon and names the file and line", () => {
  const body = [
    'import { describe, it } from "vitest";',
    "",
    'const PATH = "not-a-date";',
    'const expiresAt = "2027-04-01T00:00:00.000Z";',
    "",
  ].join("\n");
  const result = scan({ "future.test.ts": body });
  assert.equal(result.status, 1, `expected exit 1, got ${result.status}\n${result.stdout}${result.stderr}`);
  assert.match(result.stderr, /apps\/hosted\/tests\/future\.test\.ts:4/);
  assert.match(result.stderr, /2027-04-01T00:00:00\.000Z/);
  assert.match(result.stderr, /FAIL/);
});

test("flags every floor of future dates inside the horizon, including nested files", () => {
  const result = scan({
    "a.test.ts": 'const at = "2027-01-20T00:00:00.000Z";\n',
    "nested/b.test.ts": 'const at = "2027-02-01";\n',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /apps\/hosted\/tests\/a\.test\.ts:1/);
  assert.match(result.stderr, /apps\/hosted\/tests\/nested\/b\.test\.ts:1/);
});

test("passes a date computed from the run — the fix, not a bumped literal", () => {
  const body = 'const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();\n';
  const result = scan({ "computed.test.ts": body });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ok/);
});

test("passes a date computed from a fixture that pins its own clock", () => {
  const body = [
    'const NOW = new Date("2026-12-15T12:00:00.000Z");',
    "const expiresAt = new Date(NOW.getTime() + 30 * 86_400_000).toISOString();",
    "",
  ].join("\n");
  const result = scan({ "pinned.test.ts": body });
  assert.equal(result.status, 0, result.stderr);
});

test("does not flag a literal already in the past: an expired fixture is a scenario, not a fuse", () => {
  const body = 'const store = pass({ expiresAt: "2020-01-01T00:00:00.000Z" });\n';
  const result = scan({ "past.test.ts": body });
  assert.equal(result.status, 0, result.stderr);
});

test("does not flag a date that only appears in prose", () => {
  const body = [
    "// Measured 2027-02-01: the ceiling moved and the reason is recorded here.",
    "/* as_of 2027-03-01 remains a static snapshot label */",
    'const label = "measured elsewhere";',
    "",
  ].join("\n");
  const result = scan({ "prose.test.ts": body });
  assert.equal(result.status, 0, result.stderr);
});

test("a // inside a string is a string, not a comment that hides the next literal", () => {
  const body = 'const url = "https://example.test/x";\nconst expiresAt = "2027-03-01T00:00:00.000Z";\n';
  const result = scan({ "string-slash.test.ts": body });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /string-slash\.test\.ts:2/);
});

test("boundary: exactly the horizon fails, one day beyond passes", () => {
  // 2027-01-01 + 90 days = 2027-04-01.
  const atEdge = scan({ "edge.test.ts": 'const at = "2027-04-01T00:00:00.000Z";\n' });
  assert.equal(atEdge.status, 1, atEdge.stderr);
  const beyond = scan({ "beyond.test.ts": 'const at = "2027-04-02T00:00:00.000Z";\n' });
  assert.equal(beyond.status, 0, beyond.stderr);
  const narrow = scan({ "narrow.test.ts": 'const at = "2027-01-20T00:00:00.000Z";\n' }, ["--horizon-days", "10"]);
  assert.equal(narrow.status, 0, narrow.stderr);
});

test("date-only fixtures: today is not a fuse, tomorrow is", () => {
  const today = scan({ "today.test.ts": 'const snapshot = "2027-01-01";\n' });
  assert.equal(today.status, 0, today.stderr);
  const tomorrow = scan({ "tomorrow.test.ts": 'const snapshot = "2027-01-02";\n' });
  assert.equal(tomorrow.status, 1, tomorrow.stderr);
});

test("the historical bug is caught before it passes", () => {
  // The run date of the last merge on main, 28 minutes before the fixture expired.
  const root = fixtureRoot({
    "intel402-like.test.ts": 'const pass = { expiresAt: "2027-01-01T00:00:00.000Z" };\n',
  });
  try {
    const result = run(["--root", root, "--at", "2026-12-31T23:31:37.000Z"]);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /passes in 1 day/);
    assert.match(result.stderr, /apps\/hosted\/tests\/intel402-like\.test\.ts:1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an unreadable test directory is exit 2, never a clean scan", () => {
  const root = mkdtempSync(join(tmpdir(), "fixture-dates-empty-"));
  try {
    const result = run(["--root", root, "--at", ANCHOR]);
    assert.equal(result.status, 2, `expected exit 2, got ${result.status}`);
    assert.match(result.stderr, /no test directory/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("bad arguments are exit 2", () => {
  const badAt = run(["--at", "not-a-date"]);
  assert.equal(badAt.status, 2);
  assert.match(badAt.stderr, /--at/);
  const badHorizon = run(["--horizon-days", "-1"]);
  assert.equal(badHorizon.status, 2);
  assert.match(badHorizon.stderr, /--horizon-days/);
});

test("the repository itself is clean at the run date", () => {
  const result = run([]);
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
});

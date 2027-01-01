#!/usr/bin/env node
/**
 * #2367: ci-local retries only the console build, and only once.
 *
 * The measured failure: in a fresh gate worktree the first `console-build` (`npm run build` in
 * `apps/console`) fails with `ENOENT ... apps/console/.next/server/pages-manifest.json`, while a
 * second build in the same worktree succeeds. These fixtures pin the retry boundary:
 *
 *   1. one ENOENT failure then success — the check passes and the retry is logged;
 *   2. two failures — the check still fails, after exactly one retry;
 *   3. another check failing once — never retried;
 *   4. a successful console build — never retried.
 *
 *   node --test scripts/ci-local.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { consoleBuildFailureReason, runCheckWithConsoleBuildRetry } from "./lib/ci-local-retry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENOENT = [
  "> Build error occurred",
  "[Error: ENOENT: no such file or directory, open '/tmp/ci-local-fresh/apps/console/.next/server/pages-manifest.json']",
].join("\n");

function recorder(results) {
  const calls = [];
  const runOnce = async (check) => {
    calls.push(check.id);
    const next = results.shift();
    if (!next) throw new Error("fixture ran out of results");
    return next;
  };
  return { calls, runOnce };
}

test("console-build fails once (ENOENT) then succeeds: the check passes and the retry is logged", async () => {
  const logs = [];
  const { calls, runOnce } = recorder([
    { status: 1, output: ENOENT },
    { status: 0, output: "Compiled successfully" },
  ]);
  const outcome = await runCheckWithConsoleBuildRetry({ id: "console-build" }, runOnce, { log: (line) => logs.push(line) });
  assert.equal(outcome.retried, true);
  assert.equal(outcome.firstResult.status, 1);
  assert.equal(outcome.result.status, 0, "the successful retry is the result the run records");
  assert.equal(calls.length, 2);
  const text = logs.join("\n");
  assert.match(text, /console-build failed \(ENOENT pages-manifest\.json\) — retrying once/);
  assert.match(text, /console-build retry succeeded/);
});

test("console-build fails twice: the run still fails after exactly one retry", async () => {
  const logs = [];
  const { calls, runOnce } = recorder([
    { status: 1, output: ENOENT },
    { status: 1, output: ENOENT },
  ]);
  const outcome = await runCheckWithConsoleBuildRetry({ id: "console-build" }, runOnce, { log: (line) => logs.push(line) });
  assert.equal(outcome.retried, true);
  assert.equal(outcome.result.status, 1, "the second failure is still a failure");
  assert.equal(calls.length, 2, "one retry, not a loop");
  assert.match(logs.join("\n"), /console-build retry failed \(ENOENT pages-manifest\.json\)/);
});

test("the retry does not apply to other checks", async () => {
  const logs = [];
  const { calls, runOnce } = recorder([{ status: 1, output: ENOENT }]);
  const outcome = await runCheckWithConsoleBuildRetry({ id: "root-test" }, runOnce, { log: (line) => logs.push(line) });
  assert.equal(outcome.retried, false);
  assert.equal(outcome.result.status, 1);
  assert.equal(calls.length, 1, "only console-build may be retried");
  assert.deepEqual(logs, []);
});

test("a successful console-build is not retried", async () => {
  const logs = [];
  const { calls, runOnce } = recorder([{ status: 0, output: "Compiled successfully" }]);
  const outcome = await runCheckWithConsoleBuildRetry({ id: "console-build" }, runOnce, { log: (line) => logs.push(line) });
  assert.equal(outcome.retried, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(logs, []);
});

test("the retry reason names the measured ENOENT and falls back to the exit status", () => {
  assert.equal(consoleBuildFailureReason({ status: 1, output: ENOENT }), "ENOENT pages-manifest.json");
  assert.match(consoleBuildFailureReason({ status: 2, output: "Type error" }), /exit 2: Type error/);
});

test("ci-local wires the retry and waits for the build before checking its surfaces", () => {
  const source = readFileSync(join(ROOT, "scripts", "ci-local.mjs"), "utf8");
  assert.match(source, /runCheckWithConsoleBuildRetry\(check, runOnce/);
  assert.match(source, /CONSOLE_BUILD_DEPENDENTS = new Set\(\[[^\]]*"check-console-surfaces"/);
});

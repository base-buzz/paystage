/**
 * **The guard on #985's paid smoke.**
 *
 * A smoke that can silently drop a stage is worse than no smoke: it prints green while the part it
 * stopped exercising goes untested. These tests run the actual command — not a re-implementation —
 * and assert the stage names, their order, that one line is printed per stage, and that a
 * deliberately broken facilitator exits non-zero naming the stage that broke.
 *
 * Offline by construction: the smoke injects a mock facilitator and replaces `fetch` with a
 * thrower, so nothing here touches a network or a real key.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(ROOT, "scripts", "smoke-paid.mjs");
const STAGE_ORDER = ["challenge", "sign", "upfront", "settle", "receipt", "replay"];

function runSmoke(args = []) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [SCRIPT, ...args],
      {
        cwd: ROOT,
        timeout: 180_000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === "number" ? error.code : 1) : 0,
          stdout,
          stderr,
        });
      },
    );
  });
}

function stageLines(stdout) {
  return stdout
    .split("\n")
    .filter((line) => /^\d+ [a-z]+ · /.test(line));
}

function assertStageOrder(lines) {
  assert.equal(lines.length, STAGE_ORDER.length, `expected ${STAGE_ORDER.length} stage lines, got ${lines.length}`);
  for (const [index, name] of STAGE_ORDER.entries()) {
    const prefix = `${index + 1} ${name} · `;
    assert.ok(
      lines[index].startsWith(prefix),
      `stage ${index + 1} should start with "${prefix}", got "${lines[index]}"`,
    );
  }
}

test("the paid smoke runs all six stages in order and prints one line per stage", { timeout: 240_000 }, async () => {
  const { code, stdout, stderr } = await runSmoke();
  assert.equal(code, 0, `smoke exited ${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`);

  const lines = stdout.trimEnd().split("\n");
  const stages = stageLines(stdout);
  assertStageOrder(stages);
  // One stage line per stage, plus exactly one summary line. A silent stage cannot pass this.
  assert.equal(lines.length, STAGE_ORDER.length + 1, `unexpected report lines:\n${stdout}`);
  assert.equal(lines.at(-1), "smoke: 6/6 stages ok");
});

test("the upfront route never calls verify, so --break=verify still passes", { timeout: 240_000 }, async () => {
  const { code, stdout, stderr } = await runSmoke(["--break=verify"]);
  assert.equal(code, 0, `expected exit 0\nstdout:\n${stdout}\nstderr:\n${stderr}`);
  const lines = stageLines(stdout);
  assertStageOrder(lines);
  assert.ok(lines[2].includes("verify=0"), `stage 3 did not prove verify was skipped: ${lines[2]}`);
  assert.match(stdout, /^smoke: 6\/6 stages ok$/m);
});

test("a facilitator settle failure exits 1 and names stage 4, not stage 3", { timeout: 240_000 }, async () => {
  const { code, stdout } = await runSmoke(["--break=settle"]);
  assert.equal(code, 1, `expected exit 1\nstdout:\n${stdout}`);
  assert.match(stdout, /^4 settle · FAILED · /m);
  assert.match(stdout, /^smoke: failed at stage 4\/6 \(settle\)$/m);
});

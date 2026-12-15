/**
 * Fixtures for #1237: a landing file's declaration test accepts a method sentence, not a `## Sets`
 * block.
 *
 * - a file that states a population and how it was obtained in one clause passes;
 * - an inherited set passes only when the declaring subject is named;
 * - a population named without an acquisition fails (the r53 shape);
 * - a JSON file with `population` and `method` keys passes.
 *
 * The check is the deliverable, so this runs the executable and asserts its exit code.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const check = join(root, "scripts/check-finding-sets.mjs");

function exitCode(fixture) {
  try {
    execFileSync(process.execPath, [check, "--dir", join(here, "fixtures/finding-sets", fixture)], {
      cwd: root,
      stdio: "pipe",
    });
    return 0;
  } catch (error) {
    return error.status ?? 1;
  }
}

test("a population and acquisition in one clause passes (exit 0)", () => {
  assert.equal(exitCode("method-sentence"), 0);
});

test("an inherited set passes when the declaring subject is named (exit 0)", () => {
  assert.equal(exitCode("inherited-named"), 0);
});

test("an inherited set with no declaring subject fails (exit 10)", () => {
  assert.equal(exitCode("inherited-unnamed"), 10);
});

test("a population named without an acquisition fails (the r53 shape, exit 10)", () => {
  assert.equal(exitCode("population-no-acquisition"), 10);
});

test("a JSON file with population and method keys passes (exit 0)", () => {
  assert.equal(exitCode("json-declared"), 0);
});

test("a JSON file with population but no method fails (exit 10)", () => {
  assert.equal(exitCode("json-missing-method"), 10);
});

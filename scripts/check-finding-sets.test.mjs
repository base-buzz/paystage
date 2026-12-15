/**
 * Fixtures for #1237 and #1238: a landing file's declaration test accepts a method sentence, not
 * a `## Sets` block.
 *
 * - a file that states a population and how it was obtained in one clause passes;
 * - a declaration in the opening tagline (above the fold) is read;
 * - an inherited set passes only when the declaring subject is named;
 * - a population named without an acquisition fails (the r53 shape);
 * - a JSON file with `population` and `method` keys passes;
 * - a file declaring `type: document-reading` or `type: template` is skipped, not failed;
 * - a file with no declaration fails.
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

test("a declaration in the opening tagline is read (exit 0)", () => {
  assert.equal(exitCode("present-above-the-fold"), 0);
});

test("an `inherits R<n>` clause satisfies the declaration (exit 0)", () => {
  assert.equal(exitCode("inherited"), 0);
});

test("a file declaring `type: document-reading` or `type: template` is skipped (exit 0)", () => {
  const output = execFileSync(process.execPath, [check, "--dir", join(here, "fixtures/finding-sets/exempt"), "--json"], {
    cwd: root,
    stdio: "pipe",
  });
  const result = JSON.parse(output.toString());
  assert.equal(result.files, 2);
  assert.equal(result.exempt, 2);
  assert.equal(result.checked, 0);
  assert.equal(result.flagged, 0);
});

test("a file with no declaration fails (exit 10)", () => {
  assert.equal(exitCode("absent"), 10);
});

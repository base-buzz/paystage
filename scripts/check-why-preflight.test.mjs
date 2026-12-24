#!/usr/bin/env node
/**
 * #1217's proof: the guard bites when the trust-boundary copy moves, and stays quiet on the committed page.
 *
 *   node --test scripts/check-why-preflight.test.mjs
 *
 * The deliberate failures are the copy edits the row exists to prevent: dropping the "no reference
 * signer" sentence, changing the evaluator/signer distinction, turning the hosted advisory into an
 * enforcement claim, and removing a SECURITY.md link.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { PAGE, checkWhyPreflight } from "./check-why-preflight.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(join(ROOT, PAGE), "utf8");

test("the committed page passes", () => {
  assert.deepEqual(checkWhyPreflight(page), []);
});

test("dropping the no-reference-signer sentence fails, naming it", () => {
  const mutated = page.replace("PayStage ships no reference signer.", "");
  const problems = checkWhyPreflight(mutated);
  assert.ok(problems.length >= 1, "expected a failure");
  assert.match(problems.join("\n"), /no-reference-signer/);
  assert.match(problems.join("\n"), /PayStage ships no reference signer\./);
});

test("losing the evaluator/signer distinction fails", () => {
  const mutated = page.replace(
    "The policy is evaluated before signing, but the signer is what enforces it.",
    "The policy is evaluated before signing.",
  );
  const problems = checkWhyPreflight(mutated);
  assert.ok(problems.length >= 1, "expected a failure");
  assert.match(problems.join("\n"), /evaluator\/signer distinction/);
});

test("turning the hosted advisory into an enforcement claim fails", () => {
  const mutated = page.replace(
    "**Hosted evaluate — advisory only, and it fails closed.**",
    "**Hosted evaluate — it enforces the policy.**",
  );
  const problems = checkWhyPreflight(mutated);
  assert.ok(problems.length >= 1, "expected a failure");
  assert.match(problems.join("\n"), /advisory only/);
});

test("dropping one placement's SECURITY.md link fails", () => {
  const mutant = page.replace(/\(\.\.\/SECURITY\.md\)/, "(nothing)");
  const problems = checkWhyPreflight(mutant);
  assert.ok(problems.length >= 1, "expected a failure");
  assert.match(problems.join("\n"), /SECURITY\.md/);
});

test("dropping the signing-gateway sketch link fails", () => {
  const mutated = page.replace("](signing-gateway.md)", "]");
  const problems = checkWhyPreflight(mutated);
  assert.ok(problems.length >= 1, "expected a failure");
  assert.match(problems.join("\n"), /signing-gateway sketch/);
});

test("a rewrap of the section still passes", () => {
  const rewrapped = page.replace(
    "The policy is evaluated before signing, but the signer is what enforces it.",
    "The policy is evaluated before signing, but the signer is what\nenforces it.",
  );
  assert.notEqual(rewrapped, page, "expected the rewrap to change the bytes");
  assert.deepEqual(checkWhyPreflight(rewrapped), []);
});

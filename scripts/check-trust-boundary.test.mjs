#!/usr/bin/env node
/**
 * #1217's proof: the trust-boundary guard stays green on the shipped page and turns red when a
 * copy edit softens a placement, drops a link, or deletes the evaluator/signer distinction.
 *
 *   node --test scripts/check-trust-boundary.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkTrustBoundaryPage, PAGE } from "./check-trust-boundary.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const page = readFileSync(join(ROOT, PAGE), "utf8");

test("the shipped page passes the trust-boundary guard", () => {
  assert.deepEqual(checkTrustBoundaryPage(page), []);
});

test("a missing section is red", () => {
  const problems = checkTrustBoundaryPage(page.replace("## Who enforces the policy", "## Enforcement"));
  assert.ok(problems.some((problem) => /no longer has the heading/.test(problem)), problems.join("\n"));
});

test("softening hosted evaluate from advisory-only to enforced is red", () => {
  const mutated = page.replace("advisory only, fails closed", "enforced and fails closed");
  const problems = checkTrustBoundaryPage(mutated);
  assert.ok(
    problems.some((problem) => /hosted evaluate placement no longer states "advisory only"/.test(problem)),
    problems.join("\n"),
  );
});

test("softening the agent-process placement is red", () => {
  const mutated = page.replace("bypassable; a bypass is a bug", "a strong check");
  const problems = checkTrustBoundaryPage(mutated);
  assert.ok(
    problems.some((problem) => /agent process placement no longer states "bypassable"/.test(problem)),
    problems.join("\n"),
  );
});

test("dropping SECURITY.md from one placement is red", () => {
  const start = page.indexOf("### Hosted evaluate");
  const end = page.indexOf("**We ship no signer.**");
  const block = page.slice(start, end);
  const withoutSecurity = block.replace(/\[`SECURITY\.md`\]\(\.\.\/SECURITY\.md\)/, "SECURITY.md");
  const problems = checkTrustBoundaryPage(page.slice(0, start) + withoutSecurity + page.slice(end));
  assert.ok(
    problems.some((problem) => /hosted evaluate placement no longer links to SECURITY\.md/.test(problem)),
    problems.join("\n"),
  );
});

test("dropping the 'We ship no signer' sentence is red", () => {
  const problems = checkTrustBoundaryPage(page.replace("**We ship no signer.** ", ""));
  assert.ok(
    problems.some((problem) => /missing the 'we ship no signer' sentence/.test(problem)),
    problems.join("\n"),
  );
});

test("dropping the evaluator/signer distinction is red", () => {
  const sentence =
    "The evaluator names the requirement; it does not verify the\nallowance or co-signature — that belongs to the signer.";
  const mutated = page.replace(sentence, "The evaluator returns a verdict.");
  const problems = checkTrustBoundaryPage(mutated);
  assert.ok(
    problems.some((problem) => /missing evaluator\/signer distinction/.test(problem)),
    problems.join("\n"),
  );
});

test("dropping the signing-gateway example link is red", () => {
  const mutated = page.replace(
    "[`examples/signing-gateway/`](../examples/signing-gateway/README.md)",
    "the examples directory",
  );
  const problems = checkTrustBoundaryPage(mutated);
  assert.ok(
    problems.some((problem) => /no longer links to examples\/signing-gateway\/README\.md/.test(problem)),
    problems.join("\n"),
  );
});

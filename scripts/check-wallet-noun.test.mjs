#!/usr/bin/env node
/**
 * #730's proof: the wallet-noun guard bites on the sentence it exists for and stays silent on the honest one.
 *
 *   node --test scripts/check-wallet-noun.test.mjs
 *
 * The deliberate failure is `16 buyers`; the control that must pass is `16 wallets`. The allowlist cases prove the
 * exception is a reason, not a regex: a missing or one-word reason is rejected, and an exception whose phrase left the
 * file is rejected rather than carried forward.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { scanText, validateAllowlist } from "./check-wallet-noun.mjs";

test("trips on a deliberate N buyers", () => {
  const violations = scanText("The top seller had 16 buyers in the last hour.", "fixture.tsx");
  assert.equal(violations.length, 1);
  assert.match(violations[0].phrase, /16 buyers/i);
});

test("passes on N wallets", () => {
  assert.deepEqual(scanText("The top seller had 16 wallets in the last hour.", "fixture.tsx"), []);
});

test("trips on the JSX and template shapes a page actually renders", () => {
  assert.equal(scanText("{row.buyers} buyers", "fixture.tsx").length, 1);
  assert.equal(scanText("${count} agents", "fixture.ts").length, 1);
  assert.equal(scanText("<th scope=\"col\">Buyers 24h</th>", "fixture.tsx").length, 1);
});

test("does not confuse a wallet column with a buyer noun", () => {
  assert.deepEqual(scanText("<th scope=\"col\">Wallets 24h</th>", "fixture.tsx"), []);
  assert.deepEqual(scanText("{row.payers} distinct payer wallets", "fixture.tsx"), []);
});

test("an allowlist entry without a reason is rejected", () => {
  const problems = validateAllowlist([{ file: "README.md", phrase: "PayStage", reason: "ok", evidence: "R81" }]);
  assert.ok(problems.some((problem) => /too short to be a reason/.test(problem)), problems.join("\n"));
});

test("an allowlist entry whose phrase is gone is rejected", () => {
  const problems = validateAllowlist([
    { file: "README.md", phrase: "this phrase is not in the README", reason: "a genuine person named here, not a wallet count", evidence: "R81" },
  ]);
  assert.ok(problems.some((problem) => /no longer in README\.md/.test(problem)), problems.join("\n"));
});

test("a reason, evidence and live phrase are accepted", () => {
  const problems = validateAllowlist([
    { file: "README.md", phrase: "PayStage", reason: "a named client, not a count of payer wallets", evidence: "R81, 2026-12-03" },
  ]);
  assert.deepEqual(problems, []);
});

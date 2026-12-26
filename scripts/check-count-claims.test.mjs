#!/usr/bin/env node
/**
 * #2063 — the negative fixture for `check-count-claims.mjs`.
 *
 * The guard now scans the agent manifest, the OpenAPI document and the MCP / AI SDK READMEs, matches hyphenated
 * tool counts ("ten-tool /mcp") and reads number words above sixteen ("Twenty-one packages"). Each of the four
 * files must state a tool count equal to TOOL_NAMES.length, so breaking any one of them has to turn the check red.
 *
 *   node --test scripts/check-count-claims.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  REQUIRED_TOOL_FILES,
  evaluateCountClaims,
  findCountClaims,
  loadCountClaimFiles,
  readCounts,
} from "./check-count-claims.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("#2063 the real tree is green and each of the four files states TOOL_NAMES.length", () => {
  const { tools, packages } = readCounts(ROOT);
  const files = loadCountClaimFiles(ROOT);
  const { problems, checked } = evaluateCountClaims(files, tools, packages);
  assert.deepEqual(problems, []);
  assert.ok(checked >= 20, `expected the scan to check at least 20 claims, checked ${checked}`);

  for (const file of REQUIRED_TOOL_FILES) {
    const claims = findCountClaims(files.get(file) ?? "").filter((claim) => claim.kind === "tools");
    assert.ok(claims.length > 0, `${file} states no tool count`);
    for (const claim of claims) assert.equal(claim.value, tools, `${file}: ${claim.match}`);
  }
});

test("#2063 a hyphenated 'ten-tool /mcp' is matched", () => {
  const claims = findCountClaims(
    "the ten-tool /mcp keeps the testnet writer and trade preflight",
  );
  assert.equal(claims.length, 1);
  assert.equal(claims[0].raw, "ten");
  assert.equal(claims[0].value, 10);
  assert.equal(claims[0].kind, "tools");
});

test("#2063 number words above sixteen are matched whole, not skipped or clipped", () => {
  const claims = findCountClaims(
    "Twenty-one packages. Only the server exposes ten tools; twenty-two packages and ninety-nine packages are not skipped.",
  );
  assert.deepEqual(
    claims.map((claim) => [claim.raw, claim.value, claim.kind]),
    [
      ["Twenty-one", 21, "packages"],
      ["ten", 10, "tools"],
      ["twenty-two", 22, "packages"],
      ["ninety-nine", 99, "packages"],
    ],
  );
});

for (const file of REQUIRED_TOOL_FILES) {
  test(`#2063 a count different from TOOL_NAMES.length in ${file} fails`, () => {
    const { tools, packages } = readCounts(ROOT);
    const files = loadCountClaimFiles(ROOT);
    const text = files.get(file);
    assert.ok(text, `${file} was not loaded`);

    const claim = findCountClaims(text).find((candidate) => candidate.kind === "tools");
    assert.ok(claim, `${file} has no tool-count claim to trip`);
    const wrong = tools + 1;
    files.set(file, text.replace(claim.match, claim.match.replace(claim.raw, String(wrong))));

    const { problems } = evaluateCountClaims(files, tools, packages);
    assert.ok(
      problems.some((problem) => problem.startsWith(`${file}:`) && problem.includes(`there are ${tools}`)),
      `expected a failure naming ${file}; got ${problems.join(" | ")}`,
    );
  });

  test(`#2063 removing the tool count from ${file} fails`, () => {
    const { tools, packages } = readCounts(ROOT);
    const files = loadCountClaimFiles(ROOT);
    files.set(file, "");

    const { problems } = evaluateCountClaims(files, tools, packages);
    assert.ok(
      problems.some((problem) => problem.includes(`${file}: states no tool count`)),
      `expected a missing-count failure naming ${file}; got ${problems.join(" | ")}`,
    );
  });
}

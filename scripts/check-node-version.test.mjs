#!/usr/bin/env node
/**
 * The Node pin guard's negative cases (#1987): the workflow cannot drift from .nvmrc, and a gate on
 * another major is not a pass. Run with `node --test scripts/check-node-version.test.mjs`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluateNodePin, parseWorkflowNodeVersions } from "./lib/node-pin.mjs";

const WORKFLOW = `
jobs:
  fast:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
  ci:
    steps:
      - uses: actions/setup-node@v4
        with:
          node-version: 24
`;

test("parses quoted and unquoted node-version pins", () => {
  assert.deepEqual(parseWorkflowNodeVersions(WORKFLOW), ["24", "24"]);
});

test("a matching workflow, .nvmrc and local major pass", () => {
  const result = evaluateNodePin({ workflowText: WORKFLOW, nvmrcText: "24\n", current: "24.24.0" });
  assert.equal(result.ok, true, result.problems.join("\n"));
});

test("a workflow job on another major fails", () => {
  const result = evaluateNodePin({
    workflowText: WORKFLOW.replace("node-version: 24", "node-version: 20"),
    nvmrcText: "24\n",
    current: "24.24.0",
  });
  assert.equal(result.ok, false);
  assert.equal(result.localMismatch, false);
  assert.ok(result.problems.some((problem) => /ci\.yml pins Node 20/.test(problem)));
});

test("a local gate on another major fails as a local mismatch", () => {
  const result = evaluateNodePin({ workflowText: WORKFLOW, nvmrcText: "24\n", current: "v22.1.0" });
  assert.equal(result.ok, false);
  assert.equal(result.localMismatch, true);
  assert.ok(result.problems.some((problem) => /running Node 22/.test(problem)));
});

test("the repository pins one Node major and this test runs on it", () => {
  const root = join(import.meta.dirname, "..");
  const result = evaluateNodePin({
    workflowText: readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"),
    nvmrcText: readFileSync(join(root, ".nvmrc"), "utf8"),
    current: process.versions.node,
  });
  assert.equal(result.ok, true, result.problems.join("\n"));
});

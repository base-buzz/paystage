#!/usr/bin/env node
/**
 * Negative tests for `scripts/check-shared-row-origins.mjs` (#2012, R894 read 2026-12-25).
 *
 * A guard that has only ever passed is an assumption. The fixture is the good label; each case
 * below breaks one promised property and asserts the guard notices: a one-host label, a windowless
 * buyer count, a "10 new buyers" claim, and a count that disagrees with the committed record.
 *
 *   node --test scripts/check-shared-row-origins.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluate,
  labelProblems,
  loadWorkspace,
  originLabelProblems,
  recordProblems,
  selfTest,
} from "./check-shared-row-origins.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const loaded = loadWorkspace(ROOT);
const fixture = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/shared-row-origins.json"), "utf8"));
const clone = (value) => JSON.parse(JSON.stringify(value));
const allLabels = (record) => Object.values(record.labels).join(" ");

test("the committed record, its four-origin labels and the wired surfaces pass the guard", () => {
  assert.deepEqual(evaluate(loaded), []);
});

test("the good fixture passes and matches the committed labels", () => {
  assert.deepEqual(fixture.labels, loaded.record.labels);
  assert.deepEqual(fixture.origins, loaded.record.origins);
  assert.deepEqual(labelProblems(allLabels(fixture), fixture), []);
  assert.deepEqual(originLabelProblems(fixture), []);
});

test("a label that names one host only fails", () => {
  const broken = clone(fixture);
  broken.labels.headline = "api.bitrefill.com is the origin of the shared row.";
  broken.labels.origins = "api.bitrefill.com is the one host that owns the shared row.";
  assert.match(originLabelProblems(broken).join("\n"), /must name next\.moonbeam\.network, data\.taifoon\.dev, search\.taifoon\.dev/);
});

test("a buyer count without its window fails", () => {
  const broken = clone(fixture);
  broken.labels.windows = "Buyer counts: 9 buyers, 61 buyers, 115 buyers.";
  const problems = labelProblems(broken.labels.windows, broken, "labels.windows");
  assert.match(problems.join("\n"), /buyer count "9 buyers" has no window/);
  assert.match(problems.join("\n"), /buyer count "61 buyers" has no window/);
  assert.match(problems.join("\n"), /buyer count "115 buyers" has no window/);
});

test("a 10 new buyers claim fails", () => {
  const broken = clone(fixture);
  broken.labels.overlap = "The 24h row adds 10 new buyers.";
  assert.match(labelProblems(broken.labels.overlap, broken, "labels.overlap").join("\n"), /claims the 24h buyers are new buyers/);
});

test("a buyer count that disagrees with the record fails", () => {
  const broken = clone(fixture);
  broken.labels.windows = "Buyer counts with their windows: 10 buyers (24h), 61 buyers (7d), 115 buyers (30d).";
  assert.match(labelProblems(broken.labels.windows, broken, "labels.windows").join("\n"), /says 10 buyers \(24h\) but the record has 9 buyers \(24h\)/);
});

test("a record whose 24h buyers drift from 9 fails", () => {
  const broken = clone(loaded.record);
  broken.buyer_windows["24h"].buyers = 10;
  assert.match(recordProblems(broken).join("\n"), /buyer_windows\.24h\.buyers is 10, expected 9/);
});

test("a label that turns one host into the owner fails even with all four names present", () => {
  const broken = clone(fixture);
  broken.labels.origins =
    "api.bitrefill.com, next.moonbeam.network, data.taifoon.dev, search.taifoon.dev — the row is owned by api.bitrefill.com.";
  assert.match(labelProblems(broken.labels.origins, broken, "labels.origins").join("\n"), /names one host as the row's owner/);
});

test("the check's own self-test passes", () => {
  assert.match(selfTest(), /one-host label fail/);
});

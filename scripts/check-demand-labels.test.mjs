#!/usr/bin/env node
/**
 * #920's proof: the demand-label guard bites on an unlabelled figure and stays silent on a labelled one.
 *
 *   node --test scripts/check-demand-labels.test.mjs
 *
 * The fixtures are real source shapes, not prose: each renders `formatCoverage(...)`. The unlabelled one must fail,
 * the labelled one must pass, and a caption with no `source=` must still fail because "our endpoints only" without
 * saying whose measurement it is cannot be checked by a reader.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, scanPublisherText } from "./check-demand-labels.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "fixtures", "demand-labels");
const ROOT = resolve(HERE, "..");

const read = (name) => readFileSync(join(FIXTURES, name), "utf8");

test("an unlabelled demand figure fails", () => {
  const violations = scanPublisherText(read("unlabelled.tsx"), "unlabelled.tsx");
  assert.equal(violations.length, 1);
  assert.match(violations[0], /without <DemandScope>/);
});

test("a labelled demand figure passes", () => {
  assert.deepEqual(scanPublisherText(read("labelled.tsx"), "labelled.tsx"), []);
});

test("a caption that names no source still fails", () => {
  const violations = scanPublisherText(read("missing-source.tsx"), "missing-source.tsx");
  assert.equal(violations.length, 1);
  assert.match(violations[0], /no source=/);
});

test("every real demand publisher is labelled and every allowlisted surface is live", () => {
  assert.deepEqual(check(ROOT), []);
});

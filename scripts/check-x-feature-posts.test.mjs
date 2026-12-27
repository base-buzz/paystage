#!/usr/bin/env node
/**
 * Negative fixtures for `check-x-feature-posts.mjs` (#1985).
 *
 * A guard that has only ever passed is an assumption. These cases load the committed
 * feature posts, prove the baseline is green, then break one thing at a time: a number,
 * the character limit, and a Source path.
 *
 *   node --test scripts/check-x-feature-posts.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  MAX_CHARS,
  POSTS_FILE,
  evaluateFeaturePosts,
  parseFeaturePosts,
} from "./check-x-feature-posts.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const markdown = readFileSync(join(ROOT, POSTS_FILE), "utf8");
const check = (text) => evaluateFeaturePosts({ root: ROOT, markdown: text });

test("the committed three posts pass, under 280 characters, with numbers from their sources", () => {
  const result = check(markdown);
  assert.deepEqual(result.problems, []);
  assert.equal(result.features.length, 3);
  assert.deepEqual(
    result.features.map((feature) => feature.id),
    [1, 2, 3],
  );
  for (const feature of result.features) {
    assert.ok(feature.chars <= MAX_CHARS, `Feature ${feature.id} is ${feature.chars} characters`);
  }
});

test("a post whose number does not match its source fails", () => {
  const result = check(markdown.replaceAll("2,936", "2,937"));
  assert.ok(result.problems.length > 0, "a wrong payee count must fail");
  assert.match(result.problems.join("\n"), /2,937|2,936/);
});

test("a post over 280 characters fails", () => {
  const features = parseFeaturePosts(markdown);
  const post = features[0].post;
  const result = check(markdown.replace(post, `${post} ${"x".repeat(100)}`));
  assert.ok(result.features[0].chars > MAX_CHARS);
  assert.match(
    result.problems.join("\n"),
    new RegExp(`Feature 1: post is \\d+ characters; the limit is ${MAX_CHARS}`),
  );
});

test("a Source that names a missing file fails", () => {
  const result = check(
    markdown.replaceAll(
      "apps/console/src/lib/payee-sweep.generated.json",
      "apps/console/src/lib/payee-sweep.missing.json",
    ),
  );
  assert.match(result.problems.join("\n"), /payee-sweep\.missing\.json/);
});

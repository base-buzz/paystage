#!/usr/bin/env node
/** The classifier's job is to be wrong in the safe direction: a docs change may be over-tested, a source change may never be under-tested. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "./classify-ci-scope.mjs";

test("a docs-only change takes the fast path", () => {
  const v = classify(["docs/backlog.md", "docs/state/loop-snapshot.json", "CHANGELOG.md"]);
  assert.equal(v.scope, "fast");
});

test("one source change makes the whole change heavy", () => {
  const v = classify(["docs/backlog.md", "apps/console/src/app/page.tsx"]);
  assert.equal(v.scope, "heavy");
  assert.match(v.reason, /apps\/console/);
});

test("workflows, lockfiles and packages are heavy", () => {
  for (const p of [".github/workflows/ci.yml", "package-lock.json", "packages/preflight/src/index.ts", "scripts/check-claims.mjs", "tsconfig.json"]) {
    assert.equal(classify([p]).scope, "heavy", p);
  }
});

test("an unrecognised path is heavy, not fast", () => {
  const v = classify(["docs/backlog.md", "somewhere/new/thing.txt"]);
  assert.equal(v.scope, "heavy");
  assert.match(v.reason, /not known-safe/);
});

test("no paths at all is heavy — absence of evidence is not a fast path", () => {
  const v = classify([]);
  assert.equal(v.scope, "heavy");
});

test("a spec change is heavy even though it lives under docs/", () => {
  assert.equal(classify(["docs/specs/loop-transition.sql"]).scope, "heavy");
});

test("a docs-only push is the case the fast path exists for, and a real one is in the diff history", () => {
  // The queue's own text is the highest-volume change type: rows, the rendered file, and the state files beside them.
  const v = classify(["docs/rows/1204.md", "docs/backlog.md", "docs/state/row-repo-labels.json", "docs/state/board.md"]);
  assert.equal(v.scope, "fast");
});

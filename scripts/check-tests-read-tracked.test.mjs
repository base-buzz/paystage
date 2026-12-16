#!/usr/bin/env node
/**
 * #1029's proof: the public-tree path check bites on the exact pre-fix shape and stays silent on the guarded one.
 *
 *   node --test scripts/check-tests-read-tracked.test.mjs
 *
 * The failure this guards against: `dev-surface.test.ts` read `docs/plan/dev-surface-gate.md` unconditionally, so the
 * console suite went red on every clean checkout once `docs/plan/` left the public tree. A test may read a private or
 * untracked doc only behind an `existsSync` + skip/if/ternary guard, so a clean checkout skips with a reason.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { isPrivateDocPath, scanDocReads } from "./check-tests-read-tracked.mjs";

const PRIVATE = ["docs/plan/", "docs/state/alpha-manifest.json"];

test("an unguarded read of a private plan doc fails", () => {
  const source = [
    'const plan = readFileSync(join(HERE, "..", "..", "..", "docs", "plan", "dev-surface-gate.md"), "utf8");',
  ].join("\n");
  const problems = scanDocReads(source, { tracked: new Set(), privatePaths: PRIVATE });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].target, "docs/plan/dev-surface-gate.md");
  assert.match(problems[0].why, /private/);
});

test("a private doc read behind existsSync and skip passes", () => {
  const source = [
    'const gateDoc = join(HERE, "..", "..", "..", "docs", "plan", "dev-surface-gate.md");',
    "const hasGateDoc = existsSync(gateDoc);",
    'it("names the variables", { skip: !hasGateDoc }, () => { const plan = readFileSync(gateDoc, "utf8"); });',
  ].join("\n");
  const problems = scanDocReads(source, { tracked: new Set(), privatePaths: PRIVATE });
  assert.deepEqual(problems, []);
});

test("a private doc read behind skipIf and existsSync passes", () => {
  const source = [
    'const DRAFT = fileURLToPath(new URL("../../../../ops/docs/specs/x402.md", import.meta.url));',
    'it.skipIf(!existsSync(DRAFT))("reads it", () => { readFileSync(DRAFT, "utf8"); });',
  ].join("\n");
  const problems = scanDocReads(source, { tracked: new Set(), privatePaths: PRIVATE });
  assert.deepEqual(problems, []);
});

test("an untracked docs path read without a guard fails", () => {
  const source = 'const x = readFileSync(join(ROOT, "docs/state/not-committed.json"), "utf8");';
  const problems = scanDocReads(source, { tracked: new Set(["docs/state/committed.json"]), privatePaths: [] });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].target, "docs/state/not-committed.json");
  assert.match(problems[0].why, /not tracked/);
});

test("a tracked public docs path passes", () => {
  const source = 'const x = readFileSync(join(ROOT, "docs/state/committed.json"), "utf8");';
  const problems = scanDocReads(source, { tracked: new Set(["docs/state/committed.json"]), privatePaths: [] });
  assert.deepEqual(problems, []);
});

test("merely mentioning a private doc path is not a read", () => {
  const source = 'expect(copy).toContain("docs/research/r106-solana-splits.md");';
  const problems = scanDocReads(source, { tracked: new Set(), privatePaths: ["docs/research/"] });
  assert.deepEqual(problems, []);
});

test("private path matching covers directories and exact files", () => {
  assert.equal(isPrivateDocPath("docs/plan/dev-surface-gate.md", PRIVATE), true);
  assert.equal(isPrivateDocPath("docs/state/alpha-manifest.json", PRIVATE), true);
  assert.equal(isPrivateDocPath("docs/state/measurements.json", PRIVATE), false);
});

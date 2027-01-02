#!/usr/bin/env node
/**
 * #2367 follow-up: a check's build-order dependency is part of the selection, not something the
 * runner has to remember.
 *
 * The measured failure: the shared list's `console-test` imports `@paystage/siwe/client` and
 * `@paystage/preflight`, which have no `dist` until the root build runs; `check-console-surfaces`
 * needs `apps/console/.next/BUILD_ID` from `console-build`; the sourcemap budget needs
 * `.open-next/worker.js` from `console-opennext`. A scoped selection that picked the consumer but
 * not its build refused the push whatever the change under test was.
 *
 * These fixtures pin the selection rule:
 *
 *   1. selecting `console-test` alone yields `[root-build, console-test]` in order;
 *   2. selecting a check with no `needs` adds nothing;
 *   3. a diamond (two checks needing the same build) runs the build once, before both;
 *   4. the full set's order is unchanged by the dependency edges;
 *   5. a transitive chain is ordered needs-first;
 *   6. the manifest validator accepts `needs`, and rejects an unknown, self or cyclic need;
 *   7. the legacy ci-local build/test steps still dedupe against these shared entries.
 *
 *   node --test scripts/ci-local-selection.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allWorkflowCheckIds,
  commandSignature,
  readManifest,
  selectChecksForPaths,
  validateManifest,
} from "./lib/ci-checks.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** A manifest with one always-triggering workflow; `sets` decides what a docs-only path selects. */
function fixture(checks, sets) {
  return {
    version: 1,
    workflows: {
      "ci.yml": { triggers: ["push"], paths: ["**"], fastSets: [], sets, literalChecks: [] },
      "console-ci.yml": { triggers: ["push"], paths: ["apps/console/**"], fastSets: [], sets: {}, literalChecks: [] },
      "deploy-console.yml": { triggers: ["push"], paths: ["apps/console/**"], fastSets: [], sets: {}, literalChecks: [] },
    },
    checks,
  };
}

const check = (id, extra = {}) => ({ id, run: `node scripts/${id}.mjs`, cwd: ".", ...extra });

test("selecting console-test alone yields [root-build, console-test] in order", () => {
  const manifest = fixture(
    [check("root-build", { run: "npm run build" }), check("console-test", { run: "npm test", cwd: "apps/console", needs: ["root-build"] })],
    { all: ["console-test"] },
  );
  const selection = selectChecksForPaths(manifest, ["docs/backlog.md"]);
  assert.deepEqual(selection.ids, ["root-build", "console-test"]);
  assert.deepEqual(validateManifest(manifest), []);
});

test("selecting a check with no needs adds nothing", () => {
  const manifest = fixture([check("check-copy"), check("root-test", { run: "npm run test" })], { all: ["check-copy"] });
  const selection = selectChecksForPaths(manifest, ["docs/backlog.md"]);
  assert.deepEqual(selection.ids, ["check-copy"]);
});

test("a diamond (two checks needing the same build) runs the build once, before both", () => {
  const manifest = fixture(
    [check("build", { run: "npm run build" }), check("left", { needs: ["build"] }), check("right", { needs: ["build"] })],
    { all: ["left", "right"] },
  );
  const selection = selectChecksForPaths(manifest, ["docs/backlog.md"]);
  assert.deepEqual(selection.ids, ["build", "left", "right"]);
  assert.equal(selection.ids.filter((id) => id === "build").length, 1, "the shared build is selected once");
});

test("a transitive chain is ordered needs-first", () => {
  const manifest = fixture(
    [check("top", { needs: ["middle"] }), check("middle", { needs: ["base"] }), check("base")],
    { all: ["top"] },
  );
  assert.deepEqual(selectChecksForPaths(manifest, ["docs/backlog.md"]).ids, ["base", "middle", "top"]);
});

test("the full set's order is unchanged by the needs edges", () => {
  const manifest = readManifest(ROOT);
  const declared = allWorkflowCheckIds(manifest);
  const full = selectChecksForPaths(manifest, null);
  assert.equal(full.fullFallback, true);
  assert.deepEqual(full.ids, declared, "the committed needs edges must not reorder the full set");
  // Every need the manifest declares is already earlier in the declared order, which is why the
  // dependency-closed full set is byte-for-byte the previous order.
  const byId = new Map(manifest.checks.map((entry) => [entry.id, entry]));
  for (const id of declared) {
    for (const need of byId.get(id).needs ?? []) {
      assert.ok(declared.indexOf(need) < declared.indexOf(id), `${need} must precede ${id} in the full set`);
    }
  }
});

test("the committed needs map closes the three console consumers over their builds", () => {
  const manifest = readManifest(ROOT);
  const byId = new Map(manifest.checks.map((entry) => [entry.id, entry]));
  assert.deepEqual(byId.get("console-test").needs, ["root-build"]);
  assert.deepEqual(byId.get("check-console-surfaces").needs, ["console-build"]);
  assert.deepEqual(byId.get("check-console-sourcemap-budget").needs, ["console-opennext"]);

  const selection = selectChecksForPaths(manifest, ["packages/policy/src/index.ts"]);
  const at = (id) => selection.ids.indexOf(id);
  for (const [consumer, need] of [
    ["console-test", "root-build"],
    ["check-console-surfaces", "console-build"],
    ["check-console-sourcemap-budget", "console-opennext"],
  ]) {
    assert.ok(at(need) >= 0, `${need} must be selected with ${consumer}`);
    assert.ok(at(need) < at(consumer), `${need} must precede ${consumer}`);
  }
});

test("the validator accepts needs and rejects unknown, self and cyclic needs", () => {
  assert.deepEqual(validateManifest(fixture([check("a", { needs: ["b"] }), check("b")], { all: ["a"] })), []);

  const unknown = validateManifest(fixture([check("a", { needs: ["missing"] })], { all: ["a"] }));
  assert.ok(unknown.some((p) => /check a needs unknown check missing/.test(p)), JSON.stringify(unknown));

  const self = validateManifest(fixture([check("a", { needs: ["a"] })], { all: ["a"] }));
  assert.ok(self.some((p) => /check a needs itself/.test(p)), JSON.stringify(self));

  const cyclic = validateManifest(fixture([check("a", { needs: ["b"] }), check("b", { needs: ["a"] })], { all: ["a"] }));
  assert.ok(cyclic.some((p) => /check dependency cycle/.test(p)), JSON.stringify(cyclic));

  const malformed = validateManifest(fixture([check("a", { needs: "b" })], { all: ["a"] }));
  assert.ok(malformed.some((p) => /check a needs must be an array of check ids/.test(p)), JSON.stringify(malformed));
});

test("the legacy build and console test steps still dedupe against the shared entries", () => {
  const manifest = readManifest(ROOT);
  const byId = new Map(manifest.checks.map((entry) => [entry.id, entry]));
  // ci-local's legacy fast pass runs `npm run build --silent` at the root and `npx vitest run` in
  // apps/console; the shared entries carry `npm run build` and `npm test`.
  assert.equal(
    commandSignature(byId.get("root-build").cwd, byId.get("root-build").run),
    commandSignature(".", "npm", ["run", "build", "--silent"]),
    "root-build must still dedupe against the legacy root build",
  );
  assert.equal(
    commandSignature(byId.get("console-test").cwd, byId.get("console-test").run),
    commandSignature("apps/console", "npx", ["vitest", "run"]),
    "console-test must still dedupe against the legacy apps/console vitest run",
  );
});

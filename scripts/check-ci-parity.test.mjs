#!/usr/bin/env node
/**
 * Fixtures for #2098's parity guard, proving both directions and the path-scoped coverage:
 *  - a workflow command absent from the shared list / local CI fails;
 *  - a local command without a documented local-only reason fails;
 *  - the same command present in the list and run locally passes;
 *  - every trigger path in every workflow selects that workflow's checks locally, or falls back
 *    to the full set when the changed paths cannot be read.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allWorkflowCheckIds,
  readManifest,
  samplePathForGlob,
  selectChecksForPaths,
  validateManifest,
  WORKFLOW_FILES,
  workflowCheckIds,
} from "./lib/ci-checks.mjs";
import { parityProblems } from "./lib/ci-parity.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function fixtureManifest() {
  return {
    version: 1,
    workflows: {
      "ci.yml": { triggers: ["push", "pull_request"], paths: ["**"], fastSets: [], sets: { all: ["root-check"] }, literalChecks: [] },
      "console-ci.yml": { triggers: ["push", "pull_request"], paths: ["apps/console/**"], fastSets: [], sets: { all: ["root-check"] }, literalChecks: [] },
      "deploy-console.yml": { triggers: ["push"], paths: ["apps/console/**"], fastSets: [], sets: { all: ["root-check"] }, literalChecks: [] },
    },
    checks: [{ id: "root-check", run: "node scripts/check-root.mjs", cwd: "." }],
  };
}

function runnerWorkflow(file, paths, extraSteps = "", { pullRequest = true } = {}) {
  return [
    "name: fixture",
    "on:",
    "  push:",
    ...(paths === null ? [] : ["    paths:", ...paths.map((p) => `      - "${p}"`)]),
    ...(pullRequest
      ? ["  pull_request:", ...(paths === null ? [] : ["    paths:", ...paths.map((p) => `      - "${p}"`)])]
      : []),
    "jobs:",
    "  all:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "      - run: node scripts/run-ci-checks.mjs --workflow " + file + " --set all",
    ...(extraSteps ? extraSteps.split("\n") : []),
    "",
  ].join("\n");
}

function fixtureWorkflows(overrides = {}) {
  return {
    "ci.yml": overrides["ci.yml"] ?? runnerWorkflow("ci.yml", null),
    "console-ci.yml": overrides["console-ci.yml"] ?? runnerWorkflow("console-ci.yml", ["apps/console/**"]),
    "deploy-console.yml": overrides["deploy-console.yml"] ?? runnerWorkflow("deploy-console.yml", ["apps/console/**"], "", { pullRequest: false }),
  };
}

const SHARED_LOCAL = `// reads ci/checks.json through ./lib/ci-checks.mjs\nimport { selectChecksForPaths } from "./lib/ci-checks.mjs";\n`;

test("a workflow check present in the list and run locally passes", () => {
  const result = parityProblems({
    manifest: fixtureManifest(),
    workflows: fixtureWorkflows(),
    ciLocalSource: SHARED_LOCAL,
    localOnlyMarkdown: "",
  });
  assert.deepEqual(result.problems, []);
});

test("direction workflow → local: a workflow command absent from the shared list fails by name", () => {
  const workflows = fixtureWorkflows({
    "ci.yml": runnerWorkflow("ci.yml", null, '      - run: node scripts/check-not-locally-run.mjs'),
  });
  const result = parityProblems({
    manifest: fixtureManifest(),
    workflows,
    ciLocalSource: SHARED_LOCAL,
    localOnlyMarkdown: "",
  });
  assert.equal(result.problems.length, 1, JSON.stringify(result.problems));
  assert.match(result.problems[0], /check-not-locally-run\.mjs/);
  assert.match(result.problems[0], /not in the shared list/);
});

test("direction workflow → local: a shared-list check marked local:false fails", () => {
  const manifest = fixtureManifest();
  manifest.checks[0].local = false;
  const result = parityProblems({
    manifest,
    workflows: fixtureWorkflows(),
    ciLocalSource: SHARED_LOCAL,
    localOnlyMarkdown: "",
  });
  assert.equal(result.problems.length, 3, JSON.stringify(result.problems));
  assert.ok(result.problems.every((p) => /root-check is marked local:false/.test(p)), JSON.stringify(result.problems));
});

test("direction workflow → local: an unwired ci-local missing a workflow check fails", () => {
  const result = parityProblems({
    manifest: fixtureManifest(),
    workflows: fixtureWorkflows(),
    ciLocalSource: `// nothing here\n`,
    localOnlyMarkdown: "",
  });
  assert.ok(result.problems.some((p) => /root-check.*absent from local CI|not run by local CI/.test(p)), JSON.stringify(result.problems));
});

test("direction local → workflow: a local script with no workflow and no reason fails by name", () => {
  const result = parityProblems({
    manifest: fixtureManifest(),
    workflows: fixtureWorkflows(),
    ciLocalSource: SHARED_LOCAL + `const only = "check-undocumented-local.mjs";\n`,
    localOnlyMarkdown: "",
  });
  assert.equal(result.problems.length, 1, JSON.stringify(result.problems));
  assert.match(result.problems[0], /check-undocumented-local\.mjs/);
  assert.match(result.problems[0], /documented local-only/);
});

test("direction local → workflow: a local manifest-only check without a reason fails, with a reason passes", () => {
  const manifest = fixtureManifest();
  manifest.checks.push({ id: "local-only-check", run: "node scripts/check-local-only.mjs", cwd: "." });
  const failed = parityProblems({
    manifest,
    workflows: fixtureWorkflows(),
    ciLocalSource: SHARED_LOCAL,
    localOnlyMarkdown: "",
  });
  assert.ok(failed.problems.some((p) => /local-only-check.*no documented local-only reason/.test(p)), JSON.stringify(failed.problems));

  manifest.checks[1].localOnlyReason = "needs the /work/ops volume, which GitHub's checkout does not mount";
  const passed = parityProblems({
    manifest,
    workflows: fixtureWorkflows(),
    ciLocalSource: SHARED_LOCAL,
    localOnlyMarkdown: "",
  });
  assert.deepEqual(passed.problems, []);
});

test("direction local → workflow: a local-only script documented with a reason sentence passes", () => {
  const result = parityProblems({
    manifest: fixtureManifest(),
    workflows: fixtureWorkflows(),
    ciLocalSource: SHARED_LOCAL + `const only = "check-documented-local.mjs";\n`,
    localOnlyMarkdown: "## needs-ops-mount — reads the /work/ops volume, which GitHub does not mount\n- `check-documented-local.mjs`\n",
  });
  assert.deepEqual(result.problems, []);
});

test("a local-only section without a reason sentence fails", () => {
  const result = parityProblems({
    manifest: fixtureManifest(),
    workflows: fixtureWorkflows(),
    ciLocalSource: SHARED_LOCAL + `const only = "check-documented-local.mjs";\n`,
    localOnlyMarkdown: "## needs-ops-mount\n- `check-documented-local.mjs`\n",
  });
  assert.ok(result.problems.some((p) => /no reason sentence/.test(p)), JSON.stringify(result.problems));
});

test("path-scoped checks cover every path that triggers a workflow, or the gap is red", () => {
  // Every trigger path selects all of that workflow's checks for a sample path matching the glob.
  const manifest = readManifest(ROOT);
  for (const file of WORKFLOW_FILES) {
    const declared = workflowCheckIds(manifest, file);
    for (const pattern of manifest.workflows[file].paths) {
      const sample = samplePathForGlob(pattern);
      const selection = selectChecksForPaths(manifest, [sample]);
      const missing = declared.filter((id) => !selection.ids.includes(id));
      assert.deepEqual(missing, [], `${file} path ${pattern} (sample ${sample}) did not select its checks`);
    }
  }

  // A workflow path missing from the manifest is a parity failure, not a silently unrun check.
  const workflows = fixtureWorkflows({
    "deploy-console.yml": runnerWorkflow("deploy-console.yml", ["apps/console/**", "apps/hosted/**"], "", { pullRequest: false }),
  });
  const result = parityProblems({
    manifest: fixtureManifest(),
    workflows,
    ciLocalSource: SHARED_LOCAL,
    localOnlyMarkdown: "",
  });
  assert.ok(result.problems.some((p) => /trigger path "apps\/hosted\/\*\*" is missing from the shared list/.test(p)), JSON.stringify(result.problems));
});

test("absent or unreadable changed paths fall back to the full set instead of skipping checks", () => {
  const manifest = readManifest(ROOT);
  const all = allWorkflowCheckIds(manifest).sort();
  for (const input of [null, undefined, []]) {
    const selection = selectChecksForPaths(manifest, input);
    assert.equal(selection.fullFallback, true);
    assert.deepEqual(selection.ids.slice().sort(), all);
  }
  const full = selectChecksForPaths(manifest, ["docs/backlog.md"], { full: true });
  assert.equal(full.fullFallback, true);
  assert.deepEqual(full.ids.slice().sort(), all);
});

test("docs-only changes take the ci.yml fast set plus alwaysSets, not the heavy console checks", () => {
  const manifest = readManifest(ROOT);
  const selection = selectChecksForPaths(manifest, ["docs/backlog.md"]);
  assert.equal(selection.scope, "fast");
  assert.ok(selection.ids.includes("check-claims"));
  assert.ok(!selection.ids.includes("console-build"));
  assert.ok(!selection.ids.includes("console-opennext"));
  assert.ok(!selection.ids.includes("root-typecheck"));
  // Jobs with no `needs`/`if` in ci.yml run on every push, including docs-only; local must run them too.
  for (const id of manifest.workflows["ci.yml"].alwaysSets.flatMap((setName) => manifest.workflows["ci.yml"].sets[setName])) {
    assert.ok(selection.ids.includes(id), `docs-only selection skipped unconditional ci.yml check ${id}`);
  }
});

test("a package change selects the missing root/hosted/console typechecks, console build, OpenNext and sourcemap checks", () => {
  const manifest = readManifest(ROOT);
  const selection = selectChecksForPaths(manifest, ["packages/policy/src/index.ts"]);
  for (const id of ["root-typecheck", "hosted-typecheck", "console-typecheck", "console-build", "console-opennext", "check-console-sourcemap-budget"]) {
    assert.ok(selection.ids.includes(id), `expected ${id} in selection for packages/policy/src/index.ts`);
  }
  assert.ok(selection.workflows.includes("console-ci.yml"));
  assert.ok(selection.workflows.includes("deploy-console.yml"));
});

test("the committed manifest is valid and the three workflows' sets are all linked to it", () => {
  const manifest = readManifest(ROOT);
  assert.deepEqual(validateManifest(manifest), []);
  for (const file of WORKFLOW_FILES) {
    assert.ok(manifest.workflows[file], file);
    assert.ok(workflowCheckIds(manifest, file).length > 0, file);
  }
});

test("real repo parity passes", () => {
  const manifest = readManifest(ROOT);
  const workflows = Object.fromEntries(
    WORKFLOW_FILES.map((file) => [file, readFileSync(join(ROOT, ".github/workflows", file), "utf8")]),
  );
  const ciLocalSource = readFileSync(join(ROOT, "scripts/ci-local.mjs"), "utf8");
  const localOnlyMarkdown = readFileSync(join(ROOT, "docs/runbooks/ci-local-local-only.md"), "utf8");
  const result = parityProblems({ manifest, workflows, ciLocalSource, localOnlyMarkdown });
  assert.deepEqual(result.problems, []);
});

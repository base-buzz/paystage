#!/usr/bin/env node
/**
 * Parity guard for #2098: local CI and the three push/PR workflows read the same machine-readable list.
 *
 *   node scripts/check-ci-parity.mjs
 *   node scripts/check-ci-parity.mjs --root <dir>
 *   node scripts/check-ci-parity.mjs --manifest <file> --ci-local <file> --workflows-dir <dir> --local-only <file>
 *
 * Exit 0 parity holds · 1 drift (workflow command absent locally, local command without a local-only reason,
 * path-scope gap, or manifest/workflow mismatch) · 2 an input cannot be read.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readManifest, REPO_ROOT, WORKFLOW_FILES } from "./lib/ci-checks.mjs";
import { parityProblems } from "./lib/ci-parity.mjs";

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};

const root = resolve(flag("root", REPO_ROOT));
const manifestPath = flag("manifest", join(root, "ci/checks.json"));
const ciLocalPath = flag("ci-local", join(root, "scripts/ci-local.mjs"));
const workflowsDir = flag("workflows-dir", join(root, ".github/workflows"));
const localOnlyPath = flag("local-only", join(root, "docs/runbooks/ci-local-local-only.md"));

const read = (path, label) => {
  try {
    if (!existsSync(path)) throw new Error(`missing ${label} at ${path}`);
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`check-ci-parity: cannot read ${label}: ${error.message}`);
    process.exit(2);
  }
};

let manifest;
try {
  if (manifestPath === join(root, "ci/checks.json")) manifest = readManifest(root);
  else {
    manifest = JSON.parse(read(manifestPath, "shared check list"));
  }
} catch (error) {
  console.error(`check-ci-parity: cannot read shared check list: ${error.message}`);
  process.exit(2);
}

const workflows = {};
for (const file of WORKFLOW_FILES) workflows[file] = read(join(workflowsDir, file), `workflow ${file}`);
const ciLocalSource = read(ciLocalPath, "scripts/ci-local.mjs");
const localOnlyMarkdown = read(localOnlyPath, "local-only reasons doc");

const result = parityProblems({ manifest, workflows, ciLocalSource, localOnlyMarkdown });
if (result.problems.length > 0) {
  for (const problem of result.problems.slice(0, 60)) console.error(`  - ${problem}`);
  if (result.problems.length > 60) console.error(`  … and ${result.problems.length - 60} more`);
  console.error(`check-ci-parity: FAIL — ${result.problems.length} problem(s); fix the shared list, the workflow or the local-only reason`);
  process.exit(1);
}
const perWorkflow = WORKFLOW_FILES.map((file) => `${file}: ${result.manifestPaths[file].length} path(s)`).join(", ");
console.log(
  `check-ci-parity: ok — ${result.workflowReferenced.length} shared workflow check(s) run locally; ` +
    `${result.localScripts.length} ci-local script name(s), ${result.localOnlyManifestChecks.length} manifest local-only; ${perWorkflow}`,
);
process.exit(0);

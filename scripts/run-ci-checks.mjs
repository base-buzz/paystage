#!/usr/bin/env node
/**
 * Run a set of checks from the shared machine-readable list (`ci/checks.json`).
 *
 * The push/PR workflows call this so GitHub and local CI read the same list (#2098):
 *
 *   node scripts/run-ci-checks.mjs --workflow ci.yml --set fast
 *   node scripts/run-ci-checks.mjs --workflow console-ci.yml --set precheck
 *   node scripts/run-ci-checks.mjs --workflow deploy-console.yml --set build-console
 *   node scripts/run-ci-checks.mjs --list --workflow ci.yml
 *
 * Exit 0 every check passed · 1 one failed · 2 the workflow/set/check does not exist or the list is unreadable.
 */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { checkById, readManifest, REPO_ROOT, WORKFLOW_FILES } from "./lib/ci-checks.mjs";

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

let manifest;
try {
  manifest = readManifest(flag("root", REPO_ROOT));
} catch (error) {
  console.error(`run-ci-checks: ${error.message}`);
  process.exit(2);
}

const workflow = flag("workflow");
if (!workflow) {
  console.error("run-ci-checks: --workflow <ci.yml|console-ci.yml|deploy-console.yml> is required");
  process.exit(2);
}
if (!WORKFLOW_FILES.includes(workflow) || !manifest.workflows[workflow]) {
  console.error(`run-ci-checks: unknown workflow ${workflow}`);
  process.exit(2);
}
const meta = manifest.workflows[workflow];
const byId = checkById(manifest);

if (has("list")) {
  for (const [setName, ids] of Object.entries(meta.sets ?? {})) {
    console.log(`[${setName}]`);
    for (const id of ids) console.log(`  ${id}: ${byId.get(id)?.run ?? "(unknown)"}`);
  }
  if ((meta.literalChecks ?? []).length) {
    console.log("[literal steps in the workflow file]");
    for (const id of meta.literalChecks) console.log(`  ${id}: ${byId.get(id)?.run ?? "(unknown)"}`);
  }
  process.exit(0);
}

const requestedSets = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === "--set") {
    if (!argv[i + 1] || argv[i + 1].startsWith("--")) {
      console.error("run-ci-checks: --set needs a set name");
      process.exit(2);
    }
    requestedSets.push(...argv[i + 1].split(",").map((s) => s.trim()).filter(Boolean));
  }
}
const requestedChecks = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === "--check") {
    if (!argv[i + 1] || argv[i + 1].startsWith("--")) {
      console.error("run-ci-checks: --check needs a check id");
      process.exit(2);
    }
    requestedChecks.push(argv[i + 1]);
  }
}
if (has("all")) requestedSets.push(...Object.keys(meta.sets ?? {}));

if (requestedSets.length === 0 && requestedChecks.length === 0) {
  console.error(`run-ci-checks: give --set <name> (${Object.keys(meta.sets ?? {}).join(", ")}) or --check <id>`);
  process.exit(2);
}

const ids = [];
const add = (id) => {
  if (!ids.includes(id)) ids.push(id);
};
for (const setName of requestedSets) {
  const set = meta.sets?.[setName];
  if (!Array.isArray(set)) {
    console.error(`run-ci-checks: workflow ${workflow} has no set ${setName} (have: ${Object.keys(meta.sets ?? {}).join(", ")})`);
    process.exit(2);
  }
  for (const id of set) add(id);
}
for (const id of requestedChecks) add(id);

for (const id of ids) {
  if (!byId.has(id)) {
    console.error(`run-ci-checks: unknown check id ${id}`);
    process.exit(2);
  }
}

const root = resolve(flag("root", REPO_ROOT));
let failed = 0;
let allowed = 0;
for (const id of ids) {
  const check = byId.get(id);
  console.log(`\n▶ ${id} — ${check.run} (cwd ${check.cwd})`);
  const result = spawnSync("sh", ["-c", check.run], { cwd: resolve(root, check.cwd), stdio: "inherit" });
  const status = result.status ?? 1;
  if (status === 0) {
    console.log(`✓ ${id}`);
    continue;
  }
  if (check.allowFailure) {
    allowed += 1;
    console.log(`~ ${id} — exit ${status} allowed (non-gating check)`);
    continue;
  }
  if (check.allowExit2 && status === 2) {
    allowed += 1;
    console.log(`~ ${id} — exit 2 is "unverified, not a pass" for this check`);
    continue;
  }
  failed += 1;
  console.error(`✗ ${id} — exited ${status}`);
}
if (failed > 0) {
  console.error(`\nrun-ci-checks: FAIL — ${failed} check(s) failed${allowed ? `, ${allowed} allowed` : ""}`);
  process.exit(1);
}
console.log(`\nrun-ci-checks: ok — ${ids.length} check(s) passed${allowed ? `, ${allowed} allowed` : ""}`);
process.exit(0);

#!/usr/bin/env node
/**
 * Pre-push typecheck, with the workspace resolution it needs (#1994).
 *
 *   node scripts/prepush-typecheck.mjs            # prepare this checkout if needed, then `npm run typecheck`
 *   node scripts/prepush-typecheck.mjs --check    # report what would be wrong, change nothing
 *
 * The hook used to run `npm run typecheck` in place. In a lane whose `node_modules` was symlinked from
 * the main checkout, `@paystage/*` resolved to *that* checkout's sources, so the typecheck was about
 * another tree's code: stale packages failed lanes that had merged current main, and a lane's own
 * error could hide behind a main checkout that had none. Every lane learned to push `--no-verify`,
 * which teaches the bypass and is worse than no hook.
 *
 * This runs the same `npm run typecheck`, but only after `scripts/lib/prepush-typecheck.mjs` says the
 * dependency links resolve inside this checkout and the workspace has been built here. It prints
 * every preparation step it takes, and it refuses rather than pretending when it cannot prepare.
 *
 * Exit codes: 0 typecheck passed · 1 typecheck failed · 2 the workspace could not be prepared here.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { prepareWorkspace, rootFromArg, typecheckProblems } from "./lib/prepush-typecheck.mjs";

const argv = process.argv.slice(2);
const root = rootFromArg(argv.filter((arg) => !arg.startsWith("--")), process.cwd());
const checkOnly = argv.includes("--check");

const problems = typecheckProblems(root);
if (checkOnly) {
  for (const problem of problems) console.log(`prepush-typecheck: ${problem}`);
  console.log(problems.length ? "prepush-typecheck: this checkout is not ready" : "prepush-typecheck: ready");
  process.exit(problems.length ? 1 : 0);
}

if (problems.length) {
  console.log("prepush-typecheck: this checkout is not ready for its own typecheck:");
  for (const problem of problems) console.log(`  - ${problem}`);
  const prepared = prepareWorkspace(root);
  for (const step of prepared.steps) {
    console.log(`  ${step.status === 0 ? "ok  " : "FAIL"} ${step.command}`);
    if (step.output) for (const line of step.output.split("\n")) console.log(`        ${line}`);
  }
  if (!prepared.ok) {
    if (prepared.reason === "the workspace build failed") {
      /* The build compiles the workspace packages the typecheck reads: a failure here is a real
         type/build error in the tree, not a tree that could not be prepared. Exit 1. */
      console.error("prepush-typecheck: the workspace build failed — fix the type error above.");
      process.exit(1);
    }
    console.error(`prepush-typecheck: could not prepare this worktree (${prepared.reason}).`);
    console.error("  Fix the tree above, or push with --no-verify and say why in the commit.");
    process.exit(2);
  }
  console.log("prepush-typecheck: workspace installed and built here; running the typecheck");
}

const result = spawnSync("npm", ["run", "typecheck"], { cwd: root, stdio: "inherit", env: process.env });
if (result.status !== 0) {
  /* npm exits 2 on a lifecycle-script failure, so the typecheck's own failure is normalised to 1;
     2 is reserved for "could not prepare this worktree". */
  console.error(`prepush-typecheck: typecheck failed (npm exit ${result.status ?? "?"})`);
  process.exit(1);
}
console.log("prepush-typecheck: ok");

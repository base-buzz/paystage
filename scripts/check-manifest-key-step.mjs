#!/usr/bin/env node
/**
 * #1339 — the deploy-console MANIFEST_KEY step must survive a Worker whose latest version is not
 * deployed.
 *
 * wrangler 4.156.0 refuses `wrangler secret put` when the latest Worker version is not the deployed
 * one, with:
 *
 *   Secret edit failed. You attempted to modify a secret, but the latest version of your Worker
 *   isn't currently deployed
 *
 * The two fixes wrangler names are `wrangler versions secret put` (which then has to be deployed)
 * or deploying the latest version first. `deploy-console.yml` sets MANIFEST_KEY after
 * `Deploy Worker`, so the latest version is deployed before the secret is touched. This guard turns
 * that order into a check: a regression that moves `wrangler secret put MANIFEST_KEY` before the
 * deploy fails here instead of as a red deploy on main.
 *
 *   node scripts/check-manifest-key-step.mjs
 *   node scripts/check-manifest-key-step.mjs --workflow <file>
 *
 * Exit 0 deploy-safe · 1 missing or unsafe MANIFEST_KEY step · 2 workflow unreadable.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_WORKFLOW = join(ROOT, ".github/workflows/deploy-console.yml");

/** The exact wrangler 4.156.0 error this check exists to prevent. */
export const WRANGLER_LATEST_NOT_DEPLOYED =
  "Secret edit failed. You attempted to modify a secret, but the latest version of your Worker isn't currently deployed";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};

const workflowArg = flag("workflow");
const workflowPath = workflowArg ? resolve(process.cwd(), workflowArg) : DEFAULT_WORKFLOW;

let text;
try {
  text = readFileSync(workflowPath, "utf8");
} catch (error) {
  console.error(
    `check-manifest-key-step: cannot read ${workflowPath} — ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(2);
}

/** Comments quoting a command are not steps: drop whole comment lines before matching. */
const withoutComments = text
  .split("\n")
  .filter((line) => !/^\s*#/.test(line))
  .join("\n");

/** Split the `jobs:` map into `{ name, block }` pairs, exactly as check-workflows does. */
function jobBlocks(source) {
  const jobsStart = source.indexOf("\njobs:");
  if (jobsStart < 0) return null;
  const body = source.slice(jobsStart);
  const chunks = body.split(/\n {2}([a-zA-Z0-9_-]+):\n/).slice(1);
  const jobs = [];
  for (let i = 0; i < chunks.length; i += 2) jobs.push({ name: chunks[i], block: chunks[i + 1] ?? "" });
  return jobs;
}

/** Positions of a step that actually deploys the Worker. */
function deployPositions(block) {
  const positions = [];
  for (const pattern of [
    /command:\s*(?:versions\s+)?deploy\b/g,
    /\b(?:npx\s+)?wrangler\s+(?:versions\s+)?deploy\b/g,
  ]) {
    for (const match of block.matchAll(pattern)) positions.push(match.index);
  }
  return positions;
}

/** Every `wrangler [versions] secret put MANIFEST_KEY` in the job. */
function manifestSecretPuts(block) {
  const pattern = /\b(?:npx\s+)?wrangler\s+(?:(versions)\s+)?secret\s+put\s+MANIFEST_KEY\b/g;
  return [...block.matchAll(pattern)].map((match) => ({
    index: match.index,
    versions: Boolean(match[1]),
  }));
}

const jobs = jobBlocks(withoutComments);
if (!jobs) {
  console.error(`check-manifest-key-step: no jobs: map in ${workflowPath}`);
  process.exit(2);
}

let found = 0;
const problems = [];

for (const { name, block } of jobs) {
  const puts = manifestSecretPuts(block);
  if (puts.length === 0) continue;
  found += puts.length;
  const deploys = deployPositions(block);

  for (const put of puts) {
    if (!put.versions) {
      // `wrangler secret put` edits the deployed version and is refused when the latest version is
      // not deployed — so a deploy must come first.
      if (deploys.some((at) => at < put.index)) continue;
      problems.push(
        `job "${name}" runs "wrangler secret put MANIFEST_KEY" before any deploy — wrangler would answer: "${WRANGLER_LATEST_NOT_DEPLOYED}"`,
      );
    } else {
      // `wrangler versions secret put` updates the latest version without deploying it; the
      // workflow still needs a deploy afterwards for the key to reach the live Worker.
      if (deploys.some((at) => at > put.index)) continue;
      problems.push(
        `job "${name}" runs "wrangler versions secret put MANIFEST_KEY" with no later deploy — the key would live on an undeployed version`,
      );
    }
  }
}

if (found === 0) {
  console.error(
    `check-manifest-key-step: ${workflowPath} has no MANIFEST_KEY secret step — /api/seeds POST and PATCH would answer 503`,
  );
  process.exit(1);
}

if (problems.length > 0) {
  console.error("check-manifest-key-step: the manifest-key step is not deploy-safe:");
  for (const problem of problems) console.error(`  ${problem}`);
  console.error("  Fix: deploy the Worker before `wrangler secret put`, or use `wrangler versions secret put` and deploy that version.");
  process.exit(1);
}

console.log(
  `check-manifest-key-step: ${found} MANIFEST_KEY step(s) in ${workflowPath} are deploy-safe when the latest version is not deployed`,
);
process.exit(0);

#!/usr/bin/env node
/**
 * #1339 — the deploy-console MANIFEST_KEY step must survive a Worker whose latest version is not deployed.
 *
 * The measured failure (2026-12-15, run 49610584340 of `deploy-console` on f8de6451): the Worker deploy
 * failed at the Cloudflare API (10013) AFTER uploading a version, so the latest uploaded version was not
 * the deployed one, and `wrangler secret put MANIFEST_KEY` then refused every run with:
 *
 *   Secret edit failed. You attempted to modify a secret, but the latest version of your Worker isn't
 *   currently deployed
 *
 * wrangler names two fixes in that error: `wrangler versions secret put` (then deploy that version), or
 * deploying the latest version first. This check reads `.github/workflows/deploy-console.yml` and fails
 * when the MANIFEST_KEY step could not survive the failure mode, matching wrangler's own text rather than
 * a paraphrase:
 *
 *   - `wrangler secret put MANIFEST_KEY` with no deploy BEFORE it        → the 2026-12-15 error
 *   - `wrangler versions secret put MANIFEST_KEY` with no deploy AFTER it → key on an uploaded, undeployed version
 *   - a version id parsed as hex (`\K[a-f0-9]+`), which truncates a UUID  → `versions deploy` rejects it
 *   - the no-versions error not matched when there is nothing to patch   → a generic failure hides the cause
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

/** The exact wrangler 4.156.0 error this check exists to prevent (`throwIfLatestVersionNotDeployed`, first line). */
export const WRANGLER_LATEST_NOT_DEPLOYED =
  "Secret edit failed. You attempted to modify a secret, but the latest version of your Worker isn't currently deployed";

/** The exact wrangler error when `versions secret put` has no version to patch (code 10222). */
export const WRANGLER_NO_VERSIONS =
  "There are currently no uploaded versions of this Worker. Please upload a version before modifying a secret.";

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

/** Split the `jobs:` map into `{ name, block }` pairs, the same way check-workflows.mjs does. */
function jobBlocks(source) {
  const jobsStart = source.indexOf("\njobs:");
  if (jobsStart < 0) return null;
  const body = source.slice(jobsStart);
  const chunks = body.split(/\n {2}([a-zA-Z0-9_-]+):\n/).slice(1);
  const jobs = [];
  for (let i = 0; i < chunks.length; i += 2) jobs.push({ name: chunks[i], block: chunks[i + 1] ?? "" });
  return jobs;
}

/** Positions of commands that deploy the Worker or a Worker version. */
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

/**
 * Every `wrangler [versions] secret put MANIFEST_KEY` COMMAND in the job, with its position.
 * A command assigned or piped (`X=$(... wrangler ... | npx wrangler ...)`), not a mention in an
 * `echo "ERROR: ..."` line, which is how a step describes the command it just ran.
 */
function manifestSecretPuts(block) {
  const pattern = /(?:^|[$|(]\s*|\|\s*)(?:npx\s+)?wrangler\s+(?:(versions)\s+)?secret\s+put\s+MANIFEST_KEY\b/gm;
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
      // `wrangler secret put` edits the DEPLOYED version and is refused when the latest version is not
      // deployed, so a deploy must come first.
      if (deploys.some((at) => at < put.index)) continue;
      problems.push(
        `job "${name}" runs "wrangler secret put MANIFEST_KEY" before any deploy — wrangler answers: "${WRANGLER_LATEST_NOT_DEPLOYED}"`,
      );
    } else {
      // `wrangler versions secret put` patches the latest version WITHOUT deploying it; without a later
      // deploy the key never reaches the Worker that serves traffic.
      if (deploys.some((at) => at > put.index)) continue;
      problems.push(
        `job "${name}" runs "wrangler versions secret put MANIFEST_KEY" with no later deploy — the key would live on an uploaded version the Worker is not serving`,
      );
    }
  }

  if (puts.some((put) => put.versions)) {
    // A truncated UUID is the failure the hex parse hides: "Created version 3f2a1b4c ..." extracts
    // 3f2a1b4c, and `versions deploy` refuses a non-UUID with "is not a valid Version ID".
    if (/\\K\[a-f0-9\]/.test(block)) {
      problems.push(
        `job "${name}" parses the version id as hex ("\\K[a-f0-9]+") — the id is a UUID (8-4-4-4-12) and the truncated value is rejected by "wrangler versions deploy"`,
      );
    }
    // Nothing to patch is a real state (a Worker with no uploaded version); it must be named with
    // wrangler's own text, not folded into a generic "could not extract version" error.
    if (!block.includes("There are currently no uploaded versions of this Worker")) {
      problems.push(
        `job "${name}" does not match wrangler's no-versions error ("${WRANGLER_NO_VERSIONS}") when the version id is missing`,
      );
    }
    if (!/versions\s+deploy/.test(block)) {
      problems.push(
        `job "${name}" runs "wrangler versions secret put" but never "wrangler versions deploy" the version it created`,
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
  console.error(
    "  Fix: deploy the Worker before `wrangler secret put`, or use `wrangler versions secret put` and deploy that version (parsing the full UUID).",
  );
  process.exit(1);
}

console.log(
  `check-manifest-key-step: ${found} MANIFEST_KEY step(s) in ${workflowPath} are deploy-safe when the latest version is not deployed`,
);
process.exit(0);

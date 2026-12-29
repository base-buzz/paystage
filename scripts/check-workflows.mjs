#!/usr/bin/env node
/**
 * A job that runs a script must first install what the script needs.
 *
 * The daily cadence job ran `node apps/hosted/scripts/conformance.mjs` in a fresh checkout with no `node_modules` and
 * died with `ERR_MODULE_NOT_FOUND: @paystage/policy` on 2 of 12 runs. The check was red because the checkout was
 * empty, not because production was wrong — and a daily job that cries wolf is one everyone learns to ignore.
 *
 *   node scripts/check-workflows.mjs
 *   node scripts/check-workflows.mjs --workflows-dir <dir>
 *
 * Exit 0 every job that runs a repo script installs first, and no release download moves with `latest` or
 * runs unverified · 1 a job does not · 2 a workflow directory cannot be read.
 *
 * Deliberately a structural check, not a parser: a job is flagged when it runs `node <script>` or `npm run …` and has
 * no step that installs dependencies (`npm ci`, `npm install`, `pnpm install`, `yarn`). Cheap, and it names the job.
 *
 * The second half is the LOW-5 supply-chain shape (fixed 2026-12-29): `registry-xyz.yml` and `release.yml` fetched
 * `mcp-publisher` from `releases/latest/download/...` and piped it into `tar`, so an unreviewed upstream release would
 * run in a job holding `MCP_REGISTRY_KEY` (or `id-token: write`) with nothing checked. A release asset must come from
 * a pinned tag, be saved to a file, and be verified with `sha256sum -c` before extraction.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const dirFlag = argv.indexOf("--workflows-dir");
const WORKFLOWS =
  dirFlag >= 0 && argv[dirFlag + 1] ? resolve(argv[dirFlag + 1]) : join(ROOT, ".github/workflows");

/** A release asset that moves with every upstream publishing: `releases/latest/download/...`. */
const MOVING_RELEASE = /releases\/latest\/download\//;
/** A download piped straight into an extractor — the bytes are never checked before they run. */
const PIPE_TO_EXTRACT = /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:tar|unzip|sh|bash)\b/;
/** A download that is verified against a written-down hash. */
const CHECKSUM_VERIFY = /\bsha256sum\s+-c\b|\bshasum\s+-a\s*256\s+-c\b/;
/** A release asset requested by tag: `releases/download/<tag>/...`, not `/latest/`. */
const PINNED_RELEASE_ASSET = /releases\/download\/(?!latest\/)[^/\s]+\//;
/** Anything in a job that unpacks an archive. */
const EXTRACTS_ARCHIVE = /\b(?:tar|unzip)\b/g;

/**
 * An install STEP, not a mention. The first version matched `npm install` anywhere in the job, and a comment quoting a
 * failing command (`npm install @paystage/mcp@0.8.8 failed while …`) made a job with no install look installed.
 */
const INSTALL = /^\s*run:\s*(?:set -[a-z]+[;&|]*\s*)?(npm ci|npm install|pnpm install|yarn install|yarn --frozen-lockfile|pip install)/m;
/** A command that runs a repo script, capturing the path so its imports can be checked. */
const RUNS_SCRIPT = /\bnode\s+((?:apps|packages|scripts|starter)\/[\w./-]+\.m?js)/g;

/** Does this script import a package that has to be installed? A `node:` builtin does not. */
function needsNodeModules(scriptPath) {
  const path = join(ROOT, scriptPath);
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return null; // not a repo file: not our business
  }
  for (const m of text.matchAll(/^\s*import[^;]*?from\s+["']([^"']+)["']/gm)) {
    const spec = m[1];
    if (spec.startsWith("node:")) continue;
    if (spec.startsWith(".") || spec.startsWith("/")) continue;
    return spec;
  }
  return false;
}

const problems = [];
let jobs = 0;
let scriptsChecked = 0;
let downloadsChecked = 0;

function workflowFiles() {
  try {
    return readdirSync(WORKFLOWS).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
  } catch (error) {
    console.error(`workflows: cannot read ${WORKFLOWS} — ${error.message}`);
    process.exit(2);
  }
}

for (const file of workflowFiles()) {
  const text = readFileSync(join(WORKFLOWS, file), "utf8");
  const jobsStart = text.indexOf("\njobs:");
  if (jobsStart < 0) continue;
  const body = text.slice(jobsStart);
  const chunks = body.split(/\n {2}([a-zA-Z0-9_-]+):\n/).slice(1);
  for (let i = 0; i < chunks.length; i += 2) {
    const name = chunks[i];
    const block = chunks[i + 1] ?? "";
    if (!/runs-on:/.test(block)) continue;
    jobs += 1;

    // ---- release downloads: pinned tag, saved to a file, hash-verified before extraction ----
    const code = block
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n");
    if (MOVING_RELEASE.test(code)) {
      problems.push(`${file} → job "${name}" downloads a release asset from releases/latest/download — pin the release tag`);
    }
    if (PIPE_TO_EXTRACT.test(code)) {
      problems.push(`${file} → job "${name}" pipes a download straight into an extractor — save it and verify its SHA-256 first`);
    }
    // A job that downloads a pinned release asset AND unpacks something must verify a SHA-256 in the same job;
    // counting per job (not per tar line) keeps the verdict independent of how far apart the two lines sit.
    if (PINNED_RELEASE_ASSET.test(code) && EXTRACTS_ARCHIVE.test(code)) {
      downloadsChecked += 1;
      if (!CHECKSUM_VERIFY.test(code)) {
        problems.push(`${file} → job "${name}" extracts a pinned release asset without a sha256sum -c check`);
      }
    }
    const scripts = [...block.matchAll(RUNS_SCRIPT)].map((m) => m[1]);
    if (scripts.length === 0) continue;

    // Only a script that imports a real package needs an install; `node:fs` does not.
    const needing = scripts
      .map((script) => ({ script, spec: needsNodeModules(script) }))
      .filter((entry) => entry.spec);
    scriptsChecked += scripts.length;
    if (needing.length === 0) continue;
    if (INSTALL.test(block)) continue;

    problems.push(
      `${file} → job "${name}" runs ${needing[0].script} which imports ${needing[0].spec}, but never installs dependencies`,
    );
  }
}

if (problems.length === 0) {
  console.log(
    `workflows: ${jobs} job(s), ${scriptsChecked} script invocation(s), ${downloadsChecked} pinned release download(s) — every job that imports a package installs first, and no release download moves with latest or runs unverified`,
  );
  process.exit(0);
}
console.error("workflows: these jobs would fail on a fresh checkout or run an unverified download:");
for (const p of problems) console.error(`  ${p}`);
process.exit(1);

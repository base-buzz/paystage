#!/usr/bin/env node
/**
 * #1991 — the console Worker's encoded sourcemap must fit Cloudflare's 60 MiB upload limit, and this
 * fails here instead of at `wrangler deploy`.
 *
 * On 2026-12-25 run 51788237252 (`deploy-console` on main) died with:
 *
 *   total sourcemap size is too large, encoded sourcemaps must not exceed 60 MiB (received 61453 KiB) [code: 10021]
 *
 * 61,453 KiB is 61,453 × 1024 = 62,927,872 bytes, some 92 KiB over 60 MiB. The size is the *encoded*
 * maps wrangler uploads, not the bundle, so it can only be known by asking wrangler to build the
 * upload: this script runs `wrangler deploy --dry-run --upload-source-maps` in the app directory,
 * sums the bytes of every `.map` it writes, and compares that to the limit.
 *
 *   node scripts/check-console-sourcemap-budget.mjs                  # apps/console
 *   node scripts/check-console-sourcemap-budget.mjs --dir <app>      # another app
 *   node scripts/check-console-sourcemap-budget.mjs --wiring         # static: the deploy workflow runs it
 *   node scripts/check-console-sourcemap-budget.mjs --wiring --workflow <file>
 *   node scripts/check-console-sourcemap-budget.mjs --limit-bytes N  # a tighter budget (fixtures)
 *   node scripts/check-console-sourcemap-budget.mjs --json
 *
 * `--upload-source-maps` is passed even though the console's wrangler.toml sets
 * `upload_source_maps = false`: the check measures what the maps WOULD cost, so turning them back on
 * is caught here before it reaches Cloudflare. The deploy budget keeps the headroom that the
 * dry-run figure and the uploaded figure agreed within on 2026-12-25.
 *
 * `--wiring` does not build anything: it reads `.github/workflows/deploy-console.yml` and requires
 * the budget step to run after the OpenNext build and before `Deploy Worker`, so `ci.yml` can prove
 * the deploy path is guarded on every branch, not only on main.
 *
 * Exit 0 under the limit · 1 over the limit (or no map produced, or the wiring is wrong) · 2 cannot
 * measure (no wrangler, no build output, wrangler failed, workflow unreadable).
 *
 * **The build output is checked before wrangler runs (2027-01-01).** The input this measures is
 * wrangler.toml's `main` — `.open-next/worker.js`, written by `npx opennextjs-cloudflare build`.
 * In a gate worktree where that build has not run (the merged-result worktree of ci-local, where the
 * fixes commit changes test files and the sourcemap cannot have moved), wrangler fails on the missing
 * module and this check reported "cannot measure — wrangler dry-run failed" — a failure that cannot
 * pass there regardless of the change under test. An absent bundle is now exit 2 with the reason, and
 * `ci/checks.json` marks the check `allowExit2` so local CI tolerates the absence; deploy-console.yml
 * still runs it after `console-opennext`, where the bundle exists and the budget still fails the deploy.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Cloudflare's limit for the encoded sourcemaps in one Worker upload (error 10021). */
export const CLOUDFLARE_SOURCEMAP_LIMIT_BYTES = 60 * 1024 * 1024;

/** Keep a margin: the dry-run total and the uploaded total are not guaranteed to be byte-identical. */
export const DEPLOY_BUDGET_BYTES = CLOUDFLARE_SOURCEMAP_LIMIT_BYTES - 1024 * 1024;

const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const AS_JSON = argv.includes("--json");

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`usage: check-console-sourcemap-budget.mjs [--dir <app>] [--wiring] [--limit-bytes <n>] [--json]

Measures the encoded sourcemaps wrangler would upload for the Worker (a dry-run), and fails when
they exceed Cloudflare's 60 MiB limit (error 10021) or the deploy budget kept under it.
--wiring only checks that deploy-console.yml runs this after the build and before the deploy.

Exit 0 under budget · 1 over budget, no map produced, or the wiring is wrong · 2 cannot measure.`);
  process.exit(0);
}

const APP_DIR = resolve(ROOT, flag("dir", "apps/console"));
const LIMIT = Number(flag("limit-bytes", DEPLOY_BUDGET_BYTES));

function cannotMeasure(message) {
  console.error(`check-console-sourcemap-budget: cannot measure — ${message}`);
  process.exit(2);
}

/** Where the deploy workflow must run this check: after the OpenNext build, before the deploy. */
export function wiringProblems(workflowText) {
  const lines = workflowText.split("\n");
  const indexOf = (re) => lines.findIndex((line) => re.test(line));
  const check = indexOf(/check-console-sourcemap-budget\.mjs/);
  const build = indexOf(/opennextjs-cloudflare\s+build/);
  const deploy = indexOf(/^\s*(?:-\s*name:\s*Deploy Worker|command:\s*deploy\b)/);
  const problems = [];
  if (check < 0) problems.push("deploy-console.yml does not run scripts/check-console-sourcemap-budget.mjs");
  if (build < 0) problems.push("deploy-console.yml has no OpenNext build step to measure");
  if (deploy < 0) problems.push("deploy-console.yml has no Deploy Worker step");
  if (check >= 0 && build >= 0 && check < build) problems.push("the sourcemap budget runs before the OpenNext build, so it measures a stale bundle");
  if (check >= 0 && deploy >= 0 && check > deploy) problems.push("the sourcemap budget runs after Deploy Worker, so Cloudflare fails first");
  return problems;
}

/**
 * The bundle wrangler would upload: `main` from wrangler.toml, which the OpenNext build writes. Read
 * from the config rather than hardcoded so a moved output is measured, not assumed (the default is
 * wrangler.toml's own `.open-next/worker.js`).
 */
export function workerMain(appDir) {
  try {
    const match = readFileSync(join(appDir, "wrangler.toml"), "utf8").match(/^\s*main\s*=\s*["']([^"']+)["']/m);
    if (match) return match[1];
  } catch {
    /* no wrangler.toml — the OpenNext default is the only input this check can name */
  }
  return ".open-next/worker.js";
}

if (argv.includes("--wiring")) {
  const workflowPath = resolve(ROOT, flag("workflow", ".github/workflows/deploy-console.yml"));
  let workflow;
  try {
    workflow = readFileSync(workflowPath, "utf8");
  } catch (error) {
    cannotMeasure(`cannot read ${workflowPath}: ${String(error?.message ?? error)}`);
  }
  const problems = wiringProblems(workflow);
  for (const problem of problems) console.error(`check-console-sourcemap-budget: ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log("check-console-sourcemap-budget: deploy-console runs the budget after the build and before the deploy");
  process.exit(0);
}

/** A writable scratch directory: the OS temp dir first, then the repo's own tmp/ (#1991 lane note). */
function scratchDir(prefix) {
  for (const base of [tmpdir(), join(ROOT, "tmp")]) {
    try {
      mkdirSync(base, { recursive: true });
      return mkdtempSync(join(base, prefix));
    } catch {
      // try the next writable base
    }
  }
  cannotMeasure("no writable temp directory");
}

const main = resolve(APP_DIR, workerMain(APP_DIR));
if (!existsSync(main)) {
  console.error(`check-console-sourcemap-budget: expected the OpenNext bundle at ${main}`);
  cannotMeasure("no opennext build in this tree; the deploy-console workflow runs this check after console-opennext");
}

const wrangler = join(APP_DIR, "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
let outdir;
try {
  outdir = scratchDir("console-sourcemap-budget-");
  execFileSync(wrangler, ["deploy", "--dry-run", "--upload-source-maps", "--outdir", outdir], {
    cwd: APP_DIR,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10 * 60_000,
  });
} catch (error) {
  rmSync(outdir ?? "", { recursive: true, force: true });
  cannotMeasure(
    `wrangler dry-run failed in ${APP_DIR}: ${String(error?.stderr ?? error?.message ?? error).trim().split("\n").slice(-3).join(" ")}`,
  );
}

const maps = [];
try {
  for (const name of readdirSync(outdir)) {
    if (!name.endsWith(".map")) continue;
    const path = join(outdir, name);
    maps.push({ name, bytes: statSync(path).size });
  }
} finally {
  rmSync(outdir, { recursive: true, force: true });
}

const total = maps.reduce((sum, map) => sum + map.bytes, 0);
const over = total > LIMIT;

/**
 * Whether this app actually uploads its sourcemaps. When `upload_source_maps = false` (the console's
 * setting since #1991), the maps are not part of the upload, so the 60 MiB limit cannot be hit — the
 * measurement is printed as a warning and the deploy proceeds. Re-enabling the maps makes the budget
 * fail the build again before wrangler reaches Cloudflare.
 */
function sourceMapsUploaded() {
  try {
    return !/^\s*upload_source_maps\s*=\s*false\b/m.test(readFileSync(join(APP_DIR, "wrangler.toml"), "utf8"));
  } catch {
    return true;
  }
}
const uploading = sourceMapsUploaded();

if (AS_JSON) {
  console.log(JSON.stringify({ app: APP_DIR, limitBytes: LIMIT, totalBytes: total, over, maps }, null, 2));
} else if (maps.length === 0) {
  console.error(
    `check-console-sourcemap-budget: wrangler uploaded no sourcemap from ${APP_DIR} — the budget is not measurable, so this is a failure, not a pass`,
  );
} else if (over) {
  console.error(
    `check-console-sourcemap-budget: encoded sourcemaps ${total} bytes (${(total / 1024).toFixed(0)} KiB) exceed the ${LIMIT} byte budget ` +
      `(${(LIMIT / 1024).toFixed(0)} KiB; Cloudflare's limit is 60 MiB) — wrangler deploy would fail with 10021`,
  );
} else {
  console.log(
    `check-console-sourcemap-budget: encoded sourcemaps ${total} bytes (${(total / 1024).toFixed(0)} KiB) within the ${LIMIT} byte budget ` +
      `(${maps.length} map(s): ${maps.map((m) => `${m.name} ${m.bytes}`).join(", ")})`,
  );
}

if (maps.length === 0) process.exit(1);
if (over && !uploading) {
  console.log(
    `check-console-sourcemap-budget: encoded sourcemaps ${total} bytes (${(total / 1024).toFixed(0)} KiB) exceed the ${LIMIT} byte budget, ` +
      "but upload_source_maps = false, so they are not uploaded and the deploy is not blocked",
  );
  process.exit(0);
}
process.exit(over ? 1 : 0);

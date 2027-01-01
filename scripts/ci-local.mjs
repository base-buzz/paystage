#!/usr/bin/env node
/**
 * Run what CI runs, before the push — in a **clean checkout**, because that is the environment that keeps catching us.
 *
 * Every failure today had the same shape: green here, red on GitHub. A missing `node_modules` in a workflow, a package
 * that builds against a stale local `node_modules` and fails on a fresh install, a test that hardcoded a count. None of
 * them was visible in a working tree that had been installed for hours.
 *
 *   node scripts/ci-local.mjs              # decide from what changed
 *   node scripts/ci-local.mjs --full       # always: clean install, build, every test, every check
 *   node scripts/ci-local.mjs --changed <sha>   # compare against a base (default origin/main)
 *
 * Exit 0 nothing that CI would fail · 1 it would · 2 cannot run here (offline, no npm).
 *
 * Deliberately heavy: a `git worktree` at the pushed commit, `npm ci`, `npm run build`, then the test suites and the
 * scripts CI runs. Minutes, not seconds — which is why it is not the default for every push. It runs when the push
 * touches something that can only break on a fresh install (lockfiles, a package manifest, a workflow), and `--full`
 * forces it.
 */
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, readdirSync, existsSync, readFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EXTERNAL_LEDGER_REL,
  formatExternalSummary,
  partitionChecks,
  runExternalCheck,
  summarizeExternalOutcomes,
} from "./lib/pre-push-gate.mjs";
import { commandSignature, readManifest, selectChecksForPaths, spawnCheck, spawnCheckAsync, withVitestWorkers } from "./lib/ci-checks.mjs";
import { CONSOLE_BUILD_ID, runCheckWithConsoleBuildRetry } from "./lib/ci-local-retry.mjs";
import { cpuDeltaMs, newRunId, procCpuSnapshot, recordStepTiming } from "./lib/pre-push-timings.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const full = args.includes("--full");
const baseFlag = args.indexOf("--changed");
const base = baseFlag >= 0 ? args[baseFlag + 1] : "origin/main";

function git(argv, cwd = ROOT) {
  return execFileSync("git", argv, { cwd, encoding: "utf8" }).trim();
}

/**
 * #2098: the shared machine-readable check list. `ci/checks.json` is read here and by the three
 * push/PR workflows (through `scripts/run-ci-checks.mjs`). The selector below picks the workflow sets
 * whose trigger paths match the changed files; when the paths cannot be read (or `--full` is passed)
 * it falls back to the full set, never to a smaller one.
 */
const sharedManifest = readManifest(ROOT);

function changedPaths() {
  try {
    const committed = git(["diff", "--name-only", `${base}...HEAD`]).split("\n").filter(Boolean);
    const working = git(["diff", "--name-only"]).split("\n").filter(Boolean);
    const untracked = git(["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean);
    return [...new Set([...committed, ...working, ...untracked])];
  } catch {
    return null;
  }
}
const sharedChanged = changedPaths();

function relativeCwd(cwd, baseRoot) {
  const rel = relative(baseRoot, cwd);
  return rel ? rel.split(sep).join("/") : ".";
}

/**
 * Only the expensive build/test commands are deduped between the legacy local checks and the shared
 * list: the list still executes every cheap guard after the build so a pre-build skip cannot hide it.
 */
const dedupedSignatures = new Set();
function recordDedupSignature(command, commandArgs, cwd, baseRoot) {
  const sig = commandSignature(relativeCwd(cwd, baseRoot), command, commandArgs);
  if (sig === ".|npm run build" || sig === "apps/console|npx vitest run" || sig === "apps/hosted|npx vitest run") {
    dedupedSignatures.add(sig);
  }
}

/**
 * Execute the shared-list checks selected for this change, reporting through `onFail`.
 *
 * #2098 + #2113: every shared-list check is a check a push-triggered workflow requires, so it must
 * block when it fails. `partitionChecks` still routes any live-only entry through `runExternal`
 * (retried, recorded, advisory) if the shared list ever names one; deterministic shared checks fail
 * the pass.
 */
async function runSharedChecks(baseRoot, onFail, externalOutcomes = []) {
  const selection = selectChecksForPaths(sharedManifest, sharedChanged, { full });
  let ran = 0;
  let skipped = 0;
  console.log(`ci-local: shared check list — ${selection.reason}`);
  // Plan first: every signature is recorded before anything is dispatched, so a concurrent pool cannot
  // double-run an expensive command the legacy steps already covered.
  const planned = [];
  /** Checks a legacy build/test step already covered — their `needs` consumers must not wait for them. */
  const coveredByLegacy = new Set();
  for (const check of selection.checks) {
    const sig = commandSignature(check.cwd, check.run);
    if (dedupedSignatures.has(sig)) {
      skipped += 1;
      coveredByLegacy.add(check.id);
      continue;
    }
    dedupedSignatures.add(sig);
    const { external } = partitionChecks([check.run], { root: baseRoot });
    planned.push({ check, external: external.length > 0 });
  }
  // Live-only probes keep their bounded retries and stay sequential: they wait on someone else's server.
  for (const { check } of planned.filter((entry) => entry.external)) {
    await runExternal(`[shared] ${check.id}`, "sh", ["-c", check.run], resolve(baseRoot, check.cwd), externalOutcomes);
    ran += 1;
  }

  const local = planned.filter((entry) => !entry.external).map((entry) => entry.check);

  /**
   * Selection order is not enough once the pool runs checks concurrently: a check declared with
   * `needs` starts only after the check it reads has finished (or a legacy build/test step already
   * covered it), and the `console-opennext`, `check-console-surfaces` and sourcemap-budget steps
   * read `apps/console/.next`/`.open-next`, so they keep waiting behind `console-build` too (including
   * its one retry). Everything else in the list is independent: the top costs measured on 2026-12-31
   * were opennext 187 s, console-build 154 s, root-test 76 s and console-typecheck 72 s.
   */
  const CONSOLE_BUILD_DEPENDENTS = new Set(["console-opennext", "check-console-surfaces", "check-console-sourcemap-budget"]);
  const needsOf = new Map((sharedManifest.checks ?? []).map((check) => [check.id, Array.isArray(check.needs) ? check.needs : []]));
  const parallel = !TIMING_CTX.sequential && TIMING_CTX.concurrency > 1;
  const dependents = local.filter((check) => CONSOLE_BUILD_DEPENDENTS.has(check.id));
  const hasConsoleBuild = local.some((check) => check.id === CONSOLE_BUILD_ID);
  const localIds = new Set(local.map((check) => check.id));
  const finished = new Set(coveredByLegacy);
  const blockersOf = (check) => {
    const blockers = [...(needsOf.get(check.id) ?? [])];
    if (CONSOLE_BUILD_DEPENDENTS.has(check.id)) blockers.push(CONSOLE_BUILD_ID);
    return blockers.filter((id) => localIds.has(id) && !finished.has(id));
  };

  const report = (check, result, allowed) => {
    if (allowed) {
      const note = result.status === 0 ? "" : ` — exit ${result.status} allowed`;
      console.log(`  ok    [shared] ${check.id} (${(result.ms / 1000).toFixed(0)}s)${note}`);
    } else {
      console.error(`  FAIL  [shared] ${check.id} (${check.run})`);
      for (const line of String(result.output ?? "").split("\n").slice(-12)) console.error(`        ${line}`);
      onFail(check, result);
    }
  };
  const allowedFor = (check, result) => result.status === 0 || check.allowFailure || (check.allowExit2 && result.status === 2);

  if (!parallel) {
    for (const check of local) {
      let attempt = 0;
      const runOnce = (current) => {
        const started = Date.now();
        const cpuBefore = procCpuSnapshot();
        const result = spawnCheck(baseRoot, { ...current, run: withVitestWorkers(current.run, current.cwd, TIMING_CTX.vitestWorkers) });
        const ms = Date.now() - started;
        const label = attempt === 0 ? `[shared] ${current.id}` : `[shared] ${current.id} (retry)`;
        attempt += 1;
        recordTiming(label, ms, cpuDeltaMs(cpuBefore, procCpuSnapshot()), allowedFor(current, result), false);
        return { ...result, ms };
      };
      const { result } = await runCheckWithConsoleBuildRetry(check, runOnce, { allowed: allowedFor });
      report(check, result, allowedFor(check, result));
      ran += 1;
    }
    console.log(`ci-local: shared check list — ${ran} ran, ${skipped} already covered by local build/test steps`);
    return;
  }

  /** A bounded pool; each check is the same shell command `spawnCheck` would have run, only awaited together. */
  async function pool(checks) {
    if (checks.length === 0) return;
    let index = 0;
    const workers = Array.from({ length: Math.min(TIMING_CTX.concurrency, checks.length) }, async () => {
      while (index < checks.length) {
        const check = checks[index++];
        let attempt = 0;
        const runOnce = async (current) => {
          const result = await spawnCheckAsync(baseRoot, { ...current, run: withVitestWorkers(current.run, current.cwd, TIMING_CTX.vitestWorkers) });
          const label = attempt === 0 ? `[shared] ${current.id}` : `[shared] ${current.id} (retry)`;
          attempt += 1;
          recordTiming(label, result.ms, null, allowedFor(current, result), true);
          return result;
        };
        const { result } = await runCheckWithConsoleBuildRetry(check, runOnce, { allowed: allowedFor });
        report(check, result, allowedFor(check, result));
        ran += 1;
      }
    });
    await Promise.all(workers);
  }

  // One batch: console-build runs beside root-test, root-typecheck, console-typecheck, hosted-* and the cheap
  // guards. A check whose needs have not finished waits for the next wave (even when its need failed — the
  // sequential run did the same, and hiding that failure behind the build's would be worse). The fallback
  // batch only fires for a cycle the manifest validation already refuses; it keeps a bad manifest from hanging.
  let pending = [...local];
  while (pending.length > 0) {
    const ready = pending.filter((check) => blockersOf(check).length === 0);
    const batch = ready.length > 0 ? ready : pending;
    const batchIds = new Set(batch.map((check) => check.id));
    pending = pending.filter((check) => !batchIds.has(check.id));
    await pool(batch);
    for (const check of batch) finished.add(check.id);
  }
  if (dependents.length > 0 && !hasConsoleBuild) {
    console.log("ci-local: console build output checks ran without a console-build step in this selection — they read what was on disk");
  }
  console.log(`ci-local: shared check list — ${ran} ran, ${skipped} already covered by local build/test steps`);
}

/**
 * The pre-push gate rule lives in `scripts/lib/pre-push-gate.mjs` (#2109, #2113):
 *
 *   Every check a GitHub push-triggered workflow requires MUST block the local gate when it fails,
 *   even if it talks to the network. Only a live-only probe that no push-triggered workflow runs may
 *   be advisory — retried a bounded number of times from a separate monitoring phase and recorded in
 *   a ledger, never silently counted as a pass.
 *
 * #2109 split external calls out so an RPC 502 or a host deploy would not fail an unrelated commit.
 * #2113 restored blocking for everything GitHub requires (`check-copy.mjs --network`,
 * `check-published-links.mjs`, `check-private-published.mjs`, `bin/check-seller-index.mjs`) and made
 * `partitionChecks` derive the required set from `.github/workflows/*.yml` so local and GitHub agree.
 */
/**
 * The monitoring ledger lives in the checkout that owns this tree, not inside a throwaway clean-checkout
 * worktree (which is deleted at the end of the run), matching the push-gate ledger convention.
 */
function ledgerOwnerRoot() {
  try {
    const common = execFileSync("git", ["-C", ROOT, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
    }).trim();
    return dirname(common);
  } catch {
    return ROOT;
  }
}
const LEDGER_OWNER = (() => {
  const owner = ledgerOwnerRoot();
  if (owner === ROOT) return ROOT;
  try {
    accessSync(owner, constants.W_OK);
    return owner;
  } catch {
    return ROOT;
  }
})();
const EXTERNAL_LEDGER = join(LEDGER_OWNER, EXTERNAL_LEDGER_REL);
const EXTERNAL_LEDGER_LOCAL = join(ROOT, EXTERNAL_LEDGER_REL);
const EXTERNAL_LEDGER_DISPLAY = (() => {
  const rel = relative(LEDGER_OWNER, EXTERNAL_LEDGER);
  return rel && !rel.startsWith("..") ? rel : EXTERNAL_LEDGER;
})();

function headSha(cwd = ROOT) {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/* --------------------------------------------------------------------------------------------------------
 * Per-step timings and the concurrency the hook asks for (2026-12-31).
 *
 * The hook runs this file with PAYSTAGE_PREPUSH_* set; run by hand (`node scripts/ci-local.mjs`), every value
 * falls back to something sensible and nothing changes about which checks run. Timings are written to the
 * owning checkout's `docs/state/pre-push-timings.jsonl`, never into the throwaway worktree.
 * ------------------------------------------------------------------------------------------------------ */

function intFromEnv(name, fallback) {
  const raw = Number(process.env[name]);
  if (Number.isFinite(raw) && raw >= 1) return Math.min(32, Math.floor(raw));
  return fallback;
}

const PREPUSH_PARALLEL_CEILING = Math.max(1, cpus().length || 8);

const TIMING_CTX = {
  sha: process.env.PAYSTAGE_PREPUSH_SHA ?? null,
  treeSha: process.env.PAYSTAGE_PREPUSH_TREE ?? null,
  runId: process.env.PAYSTAGE_PREPUSH_RUN_ID ?? newRunId(),
  root: LEDGER_OWNER,
  sequential: process.env.PAYSTAGE_PREPUSH_SEQUENTIAL === "1",
  concurrency: intFromEnv("PAYSTAGE_PREPUSH_CONCURRENCY", Math.max(1, Math.min(8, Math.floor(PREPUSH_PARALLEL_CEILING / 2)))),
  vitestWorkers: intFromEnv("PAYSTAGE_PREPUSH_VITEST_WORKERS", Math.max(1, Math.min(8, Math.floor(PREPUSH_PARALLEL_CEILING / 2)))),
};

function recordTiming(step, ms, cpuMs, ok, parallel = false) {
  recordStepTiming({
    root: TIMING_CTX.root,
    sha: TIMING_CTX.sha,
    treeSha: TIMING_CTX.treeSha,
    step,
    ms,
    cpuMs,
    ok,
    parallel,
    mode: TIMING_CTX.sequential ? "sequential" : "pool",
    runId: TIMING_CTX.runId,
    source: "ci-local",
    log: (line) => console.log(line),
  });
}

/** `npx vitest run` with the worker count the box can afford, so the suite is not a memory surprise. */
function vitestArgs(args) {
  const base = [...args];
  if (TIMING_CTX.vitestWorkers >= 1 && !base.includes("--maxWorkers") && !base.some((arg) => arg.startsWith("--maxWorkers="))) {
    base.push(`--maxWorkers=${TIMING_CTX.vitestWorkers}`);
  }
  return base;
}

/** Run one external-service check with bounded retries, printing every outcome and recording it. */
async function runExternal(label, command, commandArgs, cwd, outcomes) {
  const outcome = await runExternalCheck({
    label,
    command,
    args: commandArgs,
    cwd,
    ledgerPath: EXTERNAL_LEDGER,
    fallbackLedgerPath: EXTERNAL_LEDGER_LOCAL,
    sha: headSha(cwd),
    log: (line) => console.log(line),
  });
  if (outcomes) outcomes.push(outcome);
  return outcome;
}

/**
 * What can only break on a fresh install?
 *
 * - a lockfile or a package manifest: the install itself changes;
 * - a workflow: CI-only code, which no local command exercises;
 * - the build script: what gets built before publishing.
 * A test or source change is covered by the fast pre-push checks and by the suites below.
 */
function needsColdRun() {
  if (full) return "requested (--full)";
  let changed;
  try {
    changed = git(["diff", "--name-only", `${base}...HEAD`]).split("\n").filter(Boolean);
    changed.push(...git(["diff", "--name-only"]).split("\n").filter(Boolean));
  } catch {
    return "cannot diff against the base, so the safe answer is to run it";
  }
  const patterns = [
    /package-lock\.json$/,
    /package\.json$/,
    /^\.github\/workflows\//,
    /^\.githooks\//,
  ];
  const hit = changed.find((file) => patterns.some((re) => re.test(file)));
  return hit ? `touched ${hit}` : null;
}

const reason = needsColdRun();

/**
 * No cold reason is not "nothing to check".
 *
 * A source change can still fail the build — the raw-shape bug compiled locally against an old `node_modules` and broke
 * on a clean install, and a plain type error would have been caught in either. So the fallback is a fast in-place pass:
 * build plus every test suite, which is ~15 seconds here and catches the ordinary class.
 */
if (reason === null) {
  console.log("ci-local: no clean-install trigger — running the fast pass (build + tests)");
  let failedFast = false;
  const externalOutcomes = [];
  /** Set once `npm run build` has run in this process (#571). */
let built = false;

const runFast = (label, command, commandArgs, cwd) => {
    const started = Date.now();
    const cpuBefore = procCpuSnapshot();
    recordDedupSignature(command, commandArgs, cwd, ROOT);
    try {
      execFileSync(command, commandArgs, { cwd, stdio: "pipe", encoding: "utf8", timeout: 900_000 });
      const ms = Date.now() - started;
      recordTiming(label, ms, cpuDeltaMs(cpuBefore, procCpuSnapshot()), true, false);
      console.log(`  ok    ${label} (${(ms / 1000).toFixed(0)}s)`);
    } catch (error) {
      failedFast = true;
      const ms = Date.now() - started;
      recordTiming(label, ms, cpuDeltaMs(cpuBefore, procCpuSnapshot()), false, false);
      console.error(`  FAIL  ${label}`);
      for (const line of `${error.stdout ?? ""}${error.stderr ?? ""}`.split("\n").slice(-10)) console.error(`        ${line}`);
    }
  };
  /**
   * Doc/code drift checks run in the fast pass too.
   *
   * On 2026-11-24 CI failed on `check-env-vars` — six variables added by the measurement-registry work were read in code and absent from SECURITY.md — while every local run was green,
   * because these checks live in the cold block that only triggers on a lockfile, workflow or build-script change. A text change that adds an env var is exactly the case the gate
   * missed, so the cheap ones run here as well: each is sub-second and none touches the network.
   */
  /**
   * **App dependencies are installed before the checks, not before the tests (2026-12-04, #707).** The root `workspaces` field is `packages/*` only,
   * and several cheap checks read built or app-owned assets through the app's own `node_modules`. On a clean clone the first run therefore failed two
   * checks and the second run passed — **the same code, the same commit, a different verdict**, which is the worst kind of gate. Installing here, once,
   * makes a fresh checkout behave like a prepared one.
   */
  /**
   * **The root workspace is installed too (#1984 finding, 2026-12-25).** The clean-checkout gate
   * (`push-lanes`, `lane-collect`) runs the fast pass in a fresh worktree with no `node_modules`; the fast pass
   * installed only the two app dependency trees, so `npm run build` and every `vitest` suite failed as
   * "vitest: not found" on every code-only branch. Without this a clean worktree fails the gate for a reason
   * the commit does not contain. Installing here once makes a fresh checkout behave like a prepared one.
   */
  if (existsSync(join(ROOT, "package-lock.json")) && !existsSync(join(ROOT, "node_modules"))) {
    runFast("install root", "npm", ["ci", "--ignore-scripts", "--silent"], ROOT);
  }
  for (const app of ["hosted", "console"]) {
    const appDir = join(ROOT, "apps", app);
    if (existsSync(join(appDir, "package.json")) && !existsSync(join(appDir, "node_modules"))) {
      runFast(`install apps/${app}`, "npm", ["ci", "--ignore-scripts"], appDir);
    }
  }
  /* #2016: the env-vars scanner reads code, not text (the seller-pay snippet), and a real read still fails. */
  runFast("test scripts/check-env-vars", "node", ["--test", "scripts/check-env-vars.test.mjs"], ROOT);
  /* #2109: the fixture proving a transient external failure cannot fail the gate and a deterministic failure blocks. */
  runFast("test scripts/pre-push-gate", "node", ["--test", "scripts/pre-push-gate.test.mjs"], ROOT);
  const fastCheckEntries = [
    "check-env-vars.mjs",
    "check-version-parity.mjs",
    /* #955: the install config a reader copies is generated from packages/mcp/package.json and rendered on
       five surfaces. Cheap and offline, so the fast pass catches a docs edit that outruns the package. */
    "gen-install-config.mjs --check",
    "check-install-config.mjs",
    "check-copy.mjs",
    "check-doc-links.mjs",
    "check-count-claims.mjs",
    /* #1226: a findings predicate that cites `R<n>` must point at a real `docs/research/r<n>-*.md`; one hop
       only, and the back catalogue before R158 is grandfathered as #1187 does. Offline, fixture-tested. */
    "check-finding-predicates.mjs",
    "check-claims.mjs",
    /* #1106: amount_usdc reads select ::text and decode exactly; a float coercion or an uncast select is red. */
    "check-numeric-boundary.mjs",
    /* #699: /unclaimed publishes a price band, its statutory fee cap and the arithmetic between them. The page may not
       type a derived figure, the ceiling may not drift above the buyer's expected value, and the hit rate may not be
       called measured. Static, no network. */
    "check-unclaimed-pricing.mjs",
    /* #1829: the grouped x402 asks-vs-named-supply artifact must re-derive from the dated issue snapshot and observatory
       capture, and refuses to publish when those two files are more than 7 days apart. Static, no network. */
    "gen-demand-supply.mjs --check",
    /* #704: the bulk-file hit rate is a division of two printed counts. The committed projection must re-derive from the
       Oklahoma measurement, the 1,000-name sample must keep its seed and source hashes, the bands must sum to the hits,
       and a zero denominator must stay an error rather than 0%. Static, no network — the 472 MB CSV is not a CI input. */
    "gen-unclaimed-hit-rate.mjs --check",
    "check-unclaimed-hit-rate.mjs",
    "gen-hit-rate-provenance.mjs --check",
    "check-hit-rate-provenance.mjs",
    /* #714: the fan-out is priced in browser-minutes against a fetched hosting quote, the 12-state tranche is the most
       populous twelve, and the 47-state total stays an extrapolation. Static, no network; `--fetch` is the live half. */
    "check-unclaimed-fanout.mjs",
    /* #723: the municipal Socrata scan is a committed artefact. The guard re-derives every
       count from the hits, requires search_context on every query, and proves a hit from
       another jurisdiction stays foreign. Static, no network; `--scan` is the live half. */
    "check-municipal-socrata.mjs",
    /* #1263: wave one of the mint402 corpus — ten sources from the CKAN/Socrata portals with the
       licence read from the field, shape/size/parses/columns/PII and endpoint answers, and a guard
       that refuses a page-inferred licence. Static, no network. */
    "check-mint402-corpus.mjs",
    /* #724: three published lists measure three different things, so the product is unclaimed
       property and a page may not use that name for a dataset #723 classifies as uncashed
       cheques. Reuses the artefact; static, no network. */
    "check-dataset-names.mjs",
    "gen-glossary.mjs --check",
    "check-provenance-wording.mjs",
    "check-facilitator-settler-map.mjs",
    "check-provenance-table.mjs",
    "check-examples.mjs",
    "check-pass-assets.mjs",
    /* #480: `/mocks/index.json` is generated from the page's own data. A hand edit, a missing image, a fifth frame
       or a card chip more mature than its frames is red here, not in a review. */
    "gen-payer-alert.mjs --check",
    /* #579/#581: /lab publishes the observatory row's four supply/demand figures. A snapshot that drifts from the
       committed source row, or a row whose counted total collapses back to the naive sum, is red here. */
    "gen-market-observatory.mjs --check",
    /* #1286: the Coinbase CDP and Circle discovery indexes are captured whole, deduped by URL, joined to
       the census on host and payTo, and re-derived from the dated snapshot; the market series and the
       generated summaries must carry the same two index counts. Static, no network. */
    "check-discovery-index.mjs",
    /* #1305: the census host rows carry payee_count, payee_set and top_payee from CDP/Circle; a shared
       payee is visible; the coverage line names payees beside hosts; payoutAddressShared is not a
       payee set. Static, re-derived from the committed snapshot. */
    "gen-host-census.mjs --check",
    "check-host-census.mjs",
    /* #1568: the census funnel publishes five counts with the gap between them; the no-lastCheck hosts
       are unchecked (not dead); "seller" is only the price + 402 + payee count, and a seller count over
       the census hosts is refused. Static: the artifact is the ops copy, so arithmetic and wording only. */
    "check-census-funnel.mjs",
    /* #1752: the four hosts that quote a fresh EVM payee per 402 request are printed as `one-shot payee
       (per request)` with their sample date, never as one address a reader would take for a seller wallet;
       the list matches R624's committed classification and no wallet family is inferred. Static, no network. */
    "check-one-shot-payees.mjs",
    /* #810/R147: the published income excludes a resource that declares itself an example/template/unpayable or
       publishes the zero payTo, names every excluded host, and flags hosts above the data-derived p99
       income-per-transfer ceiling. Re-derived from the committed per-host capture; no network. */
    "check-income-validity.mjs",
    /* #691: the weekly per-chain split is append-only and every aggregate re-derives from its seller rows;
       a chain the capture cannot split stays `not measured`, and a zero there is red. Static, no network. */
    "gen-market-chain-split.mjs --check",
    "check-market-chain-split.mjs",
    /* #1951/R808: the Solana shared leg is labelled with its 7-day figure, bounded read as a lower
       bound and two host records; an EVM-only claim that omits the Solana shared wallet is red. */
    "gen-market-solana-leg.mjs --check",
    "check-market-solana-leg.mjs",
    /* #1178: the weekly shape curve is append-only, re-derives its five threshold counts from the
       stored capture, names the capture date and the excluded outlier, and the board renders five
       sparklines with `of N sellers, M clear $X per week`. Static, no network. */
    "gen-market-shape.mjs --check",
    "check-market-shape.mjs",
    /* #702: /categories publishes R63's guarded ratios, sample sizes, buyers and routes. The transcription is
       committed because R63 is a research markdown only; the ratio must re-derive from the counts on every row, and a
       category with no buyer must keep its `no identified buyer` label. Static, no network. */
    "gen-category-ranking.mjs --check",
    "check-category-ranking.mjs",
    /* #782: the on-chain measured block re-derives from its raw transfer values, and a null that
       acquired a number is red. Static, no network. */
    "gen-chain-split-measured.mjs --check",
    /* #720: per-payer concentration re-derives from the committed payer rows, a top-ten share above
       100% is red, and an unmeasured app never acquires a zero. Static, no network. */
    "gen-market-payer-concentration.mjs --check",
    /* #774: every provider record must carry a priced resource path, and the price distribution must
       re-derive from those rows — a price with no path is the defect the row was filed for. */
    "gen-provider-resources.mjs --check",
    "check-provider-resources.mjs",
    /* #1116/R323: the payee-de-duplicated price distribution re-derives beside the host-listing one, labels
       the identical-figures grouping as a proxy, and no percentile renders without its population. */
    "gen-provider-payee-groups.mjs --check",
    /* #1120/R327: the price-tier histogram carries both populations per tier and the active definition, and
       a rendered tier row that drops host listings or payee groups is red here. Static, no network. */
    "gen-price-tiers.mjs --check",
    "check-price-tiers.mjs",
    /* #964: both derived JSON endpoints serve a {source, version, readDate} block. The version is the
       sha256 of the artefact's committed bytes and the date comes from the artefact's own field, so a
       hand-typed or stale block is red here; the fetch half is the named test below, which calls each
       route handler and recomputes the hash. Static, no network. */
    "gen-derived-provenance.mjs --check",
    "check-derived-provenance.mjs",
    /* #1824: every derived-data challenge carries `paystage.provenance` with the four fields, its
       snapshotId re-derived from the committed snapshot bytes, and the readable sentence in
       `description`; the JSON Schema copies agree with the spec block. The fetch half is the named
       hosted provenance-extension test below. Static, no network. */
    "check-provenance-extension.mjs",
    /* #1863/R850: `as_of` is the one date we ask for and publish; `fetched`/`generated` stay optional
       metadata and never substitute. The new check holds the ask copy, the provenance schema and the
       intel402 ask response in step and runs the fixture where `fetched_at` alone is undated. Static. */
    "check-as-of-convention.mjs",
    /* #1118: every count key names its window (transfers7d, payers30d, income7dUsd, …) or the artefact
       records a `windowless` reason for it. A bare `transfers` beside a `transfers7d` is the mixed-window
       sum this project has already published once. Static, no network. */
    "check-window-fields.mjs",
    /* #981: the board's closure count and witness floor re-derive from two store artefacts with two different
       measurement dates. The check fails, naming the field, when a published figure moves, when a figure loses
       its date, when the two dates collapse into one, and when a date postdates its source; a measurement date
       that lags a re-taken store (same rows, newer `at`) is a dated board, not drift. Both sources are under
       /work/ops, so a runner without the mount skips with a printed reason and exits 0. */
    "gen-loop-board.mjs --check",
    /* #1202: the weekly loop series separates reliability (days with a closure) from throughput
       (closures/day), carries open/available rows and the merge count beside closures, states whether
       throughput doubled and by how much, and fails when a week has no entry. Static, committed bytes. */
    "gen-loop-series.mjs --check",
    "check-loop-series.mjs",
    /* #791: a page-derived price is emitted only when the path it belongs to answered. The three
       states are live / stale path / dead host, and the committed R133 sample carries the counts. Static. */
    "gen-page-path-liveness.mjs --check",
    "check-page-path-liveness.mjs",
    /* #778/R127: each sampled provider record carries its full path list from its page URL, the 402 at a
       listed path re-derives a price beside the stored cheapestUsd, and liveness is the path answering —
       never the root. Static, no network. */
    "gen-provider-paths.mjs --check",
    "check-provider-paths.mjs",
    /* #1185/R348: the 404 class is probed with GET, POST with an empty JSON body and redirects
       followed; a 402 is payable, a 405 is alive-method-mismatch and never dead, every row names
       the shape that produced its final status, and the dead count states the shapes tried. Static. */
    "check-dead-path-probe.mjs",
    /* #795/R137: confirmed / visited-unpriced / never-visited, last status stored, unvisited probed. */
    "gen-host-visits.mjs --check",
    "check-host-visits.mjs",
    /* #783/R129: the price is the 402's amount, the page figure is an aid, and every disagreement is
       flagged beside it. An unreadable host is named with its statuses, not priced at zero. Static. */
    "check-challenge-price.mjs",
    /* #794: the price page lists every priced host. The population re-derives from the listings
       capture, live + not live + unchecked closes, and the R136 re-probe keeps 68 of 98. Static. */
    "gen-not-live-probe.mjs --check",
    "check-not-live-probe.mjs",
    /* #796/R138: every never-checked priced host is probed once at its listed path, the three
       coverage numbers re-derive from the per-host artefact and close to the host count, and the
       page renders all three rather than one "live" percentage. Static, no network. */
    "probe-unvisited-hosts.mjs --check",
    "check-unvisited-probe.mjs",
    /* #803/R144: the published seller count re-derives from the payee sweep's stored addresses, the
       sample size is present beside it, and a host with no readable payTo is never counted as one. */
    "sweep-payees.mjs --check",
    /* #1137: the payee-rotation count re-derives from the retained dated host sweeps, the payee
       surface prints `rotations observed: N` with the denominator and dates, and no new-payer
       correction factor exists while rotations are 0. Static, no network. */
    "gen-sweep-rotations.mjs --check",
    "check-sweep-rotations.mjs",
    /* #809/R146: the payee-level market re-derives from the #803 sweep and the dated volume capture;
       the zero address is no address, its income is in no total, and the top-two share re-derives. */
    "gen-market-payees.mjs --check",
    /* #1798/R728: payoutAddressShared is derived from the provider report's actual payout address set, a
       shared payee set is counted once in income (keyed by the set, not a single payTo), and the report's
       incomeOnBase.days ride beside the income. Static, no network. */
    "gen-provider-payouts.mjs --check",
    "check-provider-payouts.mjs",
    /* #942: the catalogue payee view re-derives from the committed 2026-12-05 supply capture: the
       distinct-payee count, the row-based concentration cuts and the multi-host cohort, with the
       atomic-unit limit stated rather than divided by 1e6 into an invented dollar total. */
    "gen-payee-view.mjs --check",
    /* #813/R148: income is the payee's total repeated per host. The payee income total re-derives from
       the inputs, a multi-host payee contributes once, no earnings surface prints a per-host figure
       without the repeat warning, and no income-per-call figure is published. Static, no network. */
    "check-income-per-payee.mjs",
    /* #1789/R725/R726: income by payee cluster re-derives: a cluster is R724's co-occurrence seller,
       income is de-duplicated per cluster (income7dUsd repeats per host), the top-10 share and the
       host fleets re-derive from the rows, and the 1-host top seller must out-earn the biggest fleet.
       Offline: the committed artefact and its own guard. */
    "gen-payee-clusters.mjs --check",
    /* #1792: income is USDC inflow, not x402 revenue. Every earnings surface carries the caveat, the
       definition says the field includes non-x402 receipts, and every band row carries a per-transfer
       average with its advertised price. Static, no network. */
    "gen-market-inflow-band.mjs --check",
    "check-inflow-caveat.mjs",
    /* #1557/R452: the payee-market paid/tail split re-derives from R452's research artefact and
       renders with both capture dates (sweep 2026-12-14, volume 2026-12-16), its chain scope and the
       unread chains; the zero-field label is "no Base-USDC receipt in the observatory's 7-day field".
       Static, no network. */
    "gen-market-payee-split.mjs --check",
    "check-market-payee-split.mjs",
    /* #1830/R788: the payee set is shown from both sources (the 402 challenge's payTo per network
       and the observatory report's payoutAddresses) with the difference flagged (moonbeam 6 report-only
       at R792 sizes, vapinetwork 2, surplusintelligence 1 unconfirmed), the payee labelled a treasury
       (R57/R262) and the x402-share caveat (R777). Static, no network. */
    "gen-market-payee-source-sets.mjs --check",
    "check-market-payee-source-sets.mjs",
    /* #775/R124 + #776/R125: R125 showed cheapestUsd moves while checkedAt/uptime72h/live do not, so
       a price is dated by its capture and checkedAt stays a record date. The movement table must
       re-derive, the page must stamp every price with its capture date, and a published sentence may
       not use uptime72h or live without 2026-11-20 or our own probe. Static, no network. */
    "gen-observatory-movement.mjs --check",
    "check-observatory-freshness.mjs",
    /* #1912/R819: the observatory live flag is the last check, not a predictor. The market table and
       category rows must age it with liveFlag(), mark a check older than 7 days "stale check", and
       never print the flag alone; uptime72h stays unpublished. Static, no network. */
    "check-liveness-check-age.mjs",
    "check-mocks-index.mjs",
    /* #482: `/lab/mesh` renders a committed snapshot. A missing latest.json, a row without a tx, a
       filename/window mismatch, or aggregates that stop summing to the rows is red here. */
    "check-soak-mesh.mjs",
    /* #498: the census page's figures are derived from the raw rows, not trusted from a JSON copy. */
    "derive-census.mjs",
    /* #1063: the registry half of /state-of-x402 is generated from the census rows; the computed remote share and the
       printed copy must still agree with those inputs. */
    "gen-registry-census.mjs --check",
    "check-issue-figures.mjs",
    /* #1626: every census payTo host's address must be in the committed payee set; the additions list
       and the 441 uncovered merged hosts carry probe dates. Static, no network. */
    "check-census-payee-set.mjs",
    /* #1578: the 107 non-EVM payees (106 Solana, 1 Stellar) are labelled `skipped_non_evm`, not
       collected, on 127 hosts; the 19-of-20 EVM-also sample and the 2026-12-25 full read keep their
       dates, and /wallets renders the gap as labelled. Static, no network. */
    "gen-non-evm-gap.mjs --check",
    "check-non-evm-gap.mjs",
    /* #312: /lab renders the follow-through snapshot derived from the dated probe JSON — a hand-edited or
       stale snapshot would print a distribution the evidence does not support. */
    "derive-agent-followthrough.mjs --check",
    /* #457: the kit's geometry, the generated sizes, the zero-byte class of failure, and — since the mark change —
       the freshness ledger: every asset is hashed against its masters, so a half-run `brand:rebuild` is red here. */
    "check-brand-assets.mjs",
    "check-brand-commands.mjs",
    "check-hardcoded-paths.mjs",
    /* #497: the directory page and its JSON must read one snapshot, every row must be dated and sourced, and a demand
       figure may not appear without x402scan's name and capture date. */
    "check-directory.mjs",
    /* #490: the pricing page's "has anyone paid us" sentence must be the committed classifier snapshot, every transfer
       must be classified against the published list, and the last-external date must be derived, not typed. */
    "check-payments-incoming.mjs",
    /* #553: 402board may not hold a settlement literal, must read through one Supabase helper, must render the empty
       board as a sentence and the unreadable board as unavailable, and must keep `no settlement attributed` a fact
       about the index rather than a verdict on the seller. */
    "check-board.mjs",
    /* #638: the last-hour RPC feed must keep its join local (no per-address query),
       import the watched fixture rather than the ops tree, and label a cold window
       "replay, not live". Source shape + committed fixtures only; no network. */
    "check-settlements-feed.mjs",
    /* #profile-publish: the published profile must equal the generated one — a stale status page is the failure that matters. */
    "check-published-profile.mjs",
    /* #board-traceable: a number in board copy comes from the artefact, or the sentence invents it. */
    "check-board-numbers.mjs",
    /* #1201: the six-surface external-arrival tripwire. The fixture is the expected green shape: all six
       instruments measured, our own traffic excluded by construction; the unit test pins the missing-instrument
       (not measured, never zero), earliest-signal and incident-row rules. Offline; no network. */
    "check-external-signal.mjs --fixture scripts/fixtures/external-signal-today.json",
    /* #1271: the board's stock/equity/RWA category re-derives its 16 hosts, two volumes and capture date from the committed artefact. */
    "gen-board-categories.mjs --check",
    /* #1289: the host's own published route count sits beside the census endpoint count, as a floor when the
       spec read is truncated; the method page states what endpoints counts. Offline, committed bytes only. */
    "check-published-routes.mjs",
    /* #1299: the board's coverage line names each source with its count and date, links it, keeps the
       census/union arithmetic consistent, attributes x402-list.com CC BY 4.0 and calls the union of
       the sources we fetch — never the market. Static, no network. */
    "check-host-coverage.mjs",
    /* #730: every published payer count says wallet, never buyers or agents. Exact-phrase allowlist with a reason;
       a count of addresses is not a count of people. Static, no network. */
    "check-wallet-noun.mjs",
    /* #1924: a page listing a paying wallet beside a K level says the K level is the owner's, not the wallet's; the mapping doc carries the K0 case. Static, no network. */
    "check-ax1-key-attribution.mjs",
    /* #1949/R807: the shared seller row 0x480cd4 and its overlap with 0x3574. The 6 senders are multi-seller
       x402scan buyers, x402scan's seller rows are address-only, and the overlap is not the shared payee's demand.
       Static, committed record. */
    "check-shared-payee-overlap.mjs",
    /* #1304: every published count names its unit (resource, hostname or payee) in the same sentence; the
       directory says hostnames, the market series says hostname beside providers, and sellers is never a
       resource count. Static AST copy scan, no network. */
    "check-count-unit.mjs",
    /* #1117/R325: the four market counts are printed with their units and windows; a count-shaped "sellers"
       without one of the four units, or a percentile without its population, is red. Static, no network. */
    "check-market-count-units.mjs",
    /* #1861/R820: a 30-day sum from fewer than 30 consecutive daily counts, from overlapping 7-day
       windows, or a scaled distinct-payer number is refused; the market tab keeps the dated 7-day figure. */
    "check-market-thirty-day.mjs",
    /* #683: the x402 share must keep its window, its floor coverage and its second measurement —
       and the page figure may only read the committed JSON, not a literal. Static, no network. */
    "check-x402-share.mjs",
    /* #1367: the x402 share series is captured weekly at the fixed Wed 02:00–03:00 UTC slot under the
       826-payee map; every point re-derives from its own x402/all-USDC counts and value, the page prints
       the numerator and denominator beside each share, and growth wording is gated on the x402 count
       having risen. Static, no network. */
    "check-x402-share-series.mjs",
    /* #956: /.well-known/x402 now carries a seller list. The generated document must stay in step with
       the two committed artefacts it derives from, and every seller must render with price/chain/asset/cap.
       Static, no network. */
    "gen-x402-sellers.mjs --check",
    /* #1015: the tool count and writer behind /.well-known/x402's instructions must re-derive from
       packages/mcp/src/tools.ts (TOOL_NAMES and each registration's readOnlyHint), never be typed.
       Static, no network, and reads the source so it can run before the build. */
    "gen-x402-tool-facts.mjs --check",
    "check-x402-sellers.mjs",
    /* #684: every seller label must carry its own evidence URL, an error page is not evidence, and the
       committed JSON must reconcile with its own counts. Offline; fixtures in the guard. */
    "check-harvest-models.mjs",
    /* #690: every published market figure names the networks it covers, the aggregate is never
       called the Base market, and the split says when it is not derivable. Static, no network. */
    "check-network-coverage.mjs",
    /* #1801/R730: an income count for a multi-chain payee set is labelled across the shared payee
       set (N chains), never Base, and a report count 10x the Base count refuses the Base label. */
    "check-income-scope.mjs",
    /* #1101: the figures register re-derives from the pages' data files, and no label may name two
       definitions. Every published figure carries a data-figure id on its surface. Static, no network. */
    "gen-figure-register.mjs --check",
    "check-figure-labels.mjs",
    /* #1103: every registered column carries a unitId per row; a column with two units fails unless it is
       incomparable and each row renders its unit. /compare/prices is audited by the same rule. Offline. */
    "check-figure-units.mjs",
    /* #562: 402board.com is a site now — pages, real nav, the /list promise, brand files and four machine files, all
       agreeing with one inventory. Static source only, no network, so both passes check the same bytes. */
    "check-board-site.mjs",
    /* #1268: RFC 9727 api-catalog on board/mint/paystage and the free query-driven /directory.json search. */
    "check-api-catalog.mjs",
    /* #1352/#1375: the payer view names the delegate and key count; frames is keyCount 0 (root key only);
       the keyCount 1 fixture pins type+expiry; extra keys carry no safety verdict. Static, no network. */
    "check-payer-type.mjs",
    /* #1293: the MCP x402 superset is readable across all four source artifacts, complete and published on 402board. */
    "check-mcp-x402-superset.mjs",
    /* #1163: the committed refund-term snapshot must still match the directory population and its own counts. */
    "gen-refund-terms.mjs --check",
    /* #1379: a root-404 host is live only when a discovery resource answered 402; the fixture, snapshot and page re-derive. */
    "check-host-state.mjs",
    "check-payee-quiet.mjs",
    "check-outage-class.mjs",
    /* #1351: a seller's product count and host count are two units and two dated lists — gateway paths are
       paths, products with no dedicated host are not hosts, and an "N APIs" vs "M hosts" comparison names its units. */
    "check-fleet-sellers.mjs",
    /* #1336: x402helper's manifest is app-scoped prefixes, never hosts — duplicate route sets flagged,
       routes carry `x402helper app <prefix>` and `origin unverified`, and no prefix is a census/listing host. */
    "check-x402helper-apps.mjs",
    /* #1298: the x402-list.com daily capture carries the CC BY 4.0 attribution, every host's source
       includes x402-list, the outside-census diff re-derives from the dated snapshot and the census
       host list, and the status stays x402-list.com's own field. Static, no network. */
    "check-x402-list.mjs",
    /* #1326: the atlas reads x-payment-info and keeps the 402 challenge as the authority; the snapshot, the
       document-vs-challenge rows, disagreements and asset-decimal conversion are static checks. */
    "gen-atlas-route-prices.mjs --check",
    "check-atlas-route-prices.mjs",
    "check-alpha-manifest.mjs",
    /* #732: the first-product manifest publishes a statute's amount and window, so every threshold must
       carry its state, citation, URL and read date and its quote must still contain the number. The shape
       must require evidence of sending, and the compliance boundary may not weaken. Offline. */
    "check-notice-manifest.mjs",
    /* #687: the Socrata snapshot series — every committed snapshot re-hashed, the baseline's diff
       proved empty, a computed diff recomputed from its two files, and the page projection matched
       to the manifest. Offline; no network. */
    "check-socrata-snapshots.mjs",
    /* #1265: the written licence allowlist is the one corpus admission rule — a source per id, and
       SEE_TERMS_OF_USE plus an absent licence field refused as "licence not stated". Offline; no terms
       page is fetched. */
    "check-licence-allowlist.mjs",
    /* #669: the ETL contract — the served records, projection and diffs must re-derive
       byte-identically from the raw snapshots, every record must carry its snapshot_id, and a
       second write to an existing snapshot path must be refused. Offline; no network. */
    "check-etl-contract.mjs",
    "check-unit-economics.mjs",
    "check-relative-imports.mjs",
    /* #1057: /lab's tile percentage comes from summary.ratio or a labelled headline fallback, never a raw parse; a
       mismatch renders "mismatch" and a non-ratio "no ratio". Static, offline, and it loads the page's own module. */
    "check-lab-ratio.mjs",
    "check-migrations-private.mjs",
    "check-tests-read-tracked.mjs",
    "check-workspace-pins.mjs",
    /**
     * In `ci.yml` but not in this list until 2026-11-26, which is how a new package (`@paystage/mandate`) reached main
     * with CI red while `ci-local` said green. A local gate that runs a different set of checks than CI is the same
     * failure as a hook that cannot see the runner (#439): it converts "unknown" into "verified".
     */
    "check-manifest-packages.mjs",
    /**
     * `apps/hosted/scripts/conformance.mjs` is what the nightly `cadence` workflow runs, and it was not in this list —
     * so a broken relative import in it (2026-11-26: `../../packages` from `apps/hosted/scripts/`, which resolves to
     * `apps/packages`) passed every local check and failed the nightly run at 02:40Z. Fixtures only, no network, ~1s.
     */
    "conformance-fixtures.mjs",
    /* Three hand-written PKGS lists decide what publishes; this compares them. It ran in CI but not here, so a
       package dropped from one list went red on the runner and green at the desk (2026-11-26). */
    "check-publish-list.mjs",
    /* #454: the demo's copy must say budget, not crypto. A vocabulary rule is a grep, and a grep that only runs in CI is
       a rule that ships broken. */
    "check-demo-vocabulary.mjs",
    /* #461: the site says "0 keys held". A claim nobody attacks is a liability, so something attacks it on every run. */
    "check-no-keys.mjs",
    /* #465: llms.txt is the first thing an agent reads, and nothing parsed it. */
    "check-llms-txt.mjs",
    "check-median-population.mjs",
    /* #468: every domain we own must have an agent entry point, and the two brands must name each other. */
    "check-agent-entry.mjs",
    /* #951: the four discovery files are declared on the MCP host and the paid host — four files × two surfaces, and
       a missing one is a red assertion rather than a skip. Source only, no network; `--live` is the runtime half. */
    "check-agent-discovery.mjs",
    /* #1275: the drop-in AGENTS.md block lives in docs/, @paystage/skill and /agents.md, names the evaluator and
       says it is a routing instruction, not a guarantee; paystage.xyz links it beside llms.txt. Source only. */
    "check-agents-md.mjs",
    /* #1958: a social note names @paystage_xyz, its bio and 2026-11-18 last post, and never claims an active
       presence or verified ownership; the landing page and /llms.txt render the account and last-post date. */
    "check-social-claims.mjs",
    /* The agent-facing endpoint lists and the OpenAPI document must be the same list. Sub-second, no network, and
       exactly the kind of hand-maintained surface that drifts while every local run is green. */
    "check-route-docs.mjs",
    /* #1958: social claims carry @paystage_xyz, its bio and last-post date, never active presence or verified ownership. */
    "check-social-claims.mjs",
    /* The release list must name only packages that exist on npm: a missing one cannot be skipped by the publish step, and
       it takes every later package down with it in dependency order. */
    "check-release-list.mjs",
    "check-openapi-parity.mjs",
    /* #586: the discovery shares are derived from the atlas; the snapshot must match the rows it claims to summarise. */
    "gen-discovery-shares.mjs --check",
    /* #1294: the route leaderboard snapshot is derived from the atlas; flagged artifacts stay flagged. */
    "gen-route-leaderboard.mjs --check",
    "check-route-leaderboard.mjs",
    /* #328/#34: the published reason-code list must match the guards that raise them. */
    "gen-reason-codes.mjs",
    /* #1139: the admin table guide's §4 — allowlisted table classes only, admin-title + admin-lead on every
       table page, no page=/pageSize= paging or infinite-scroll sentinel, and an aria-label on every filter.
       Static and offline; the four fixtures prove each rule trips. */
    "check-admin-tables.mjs",
    /* #1211: the Machine surface's merge-health snapshot names its origin/main base ref, re-derives its
       buckets and abandoned tail, and the panel cannot render a merge figure without its base ref.
       Static and offline; the fixtures prove each failure shape trips. */
    "check-admin-merge-health.mjs",
    /* #604: the family palette — every pair the design uses must clear AA, and the check runs with the build. */
    "check-contrast.mjs",
    /* #611: a machine-readable file is published for completeness, not because anyone is looking. */
    "check-discovery-claims.mjs",
    /* #626: an average over providers names itself a mean and shows the median — one operator holds 15% of the tail. */
    "check-mean-claims.mjs",
    /* #622: the intel402 pages are copied into the console Worker; a stale copy is a site that disagrees with its own source. */
    "check-intel402-static.mjs",
    /* #476: reads the built HTML, so it runs after the build in both passes. */
    "check-structured-data.mjs",
    /* #572: the board host's rewrites must each have a page and every board page must be reachable — a dropped
       line breaks 402board.com while paystage.xyz/board keeps answering 200. Static, no server. */
    "check-board-hosts.mjs",
    /* #1268: RFC 9727 /.well-known/api-catalog on the board, mint and paystage hosts; /directory.json stays free
       and query-searchable. Static source checks; --live fetches both hosts and their spec/doc/health links. */
    "check-api-catalog.mjs",
    /* #558: the intel402 site is plain HTML with no build step, so this checker is the only
       thing that notices a renamed page, a dead nav link or a priced page that lost the
       "not yet live" sentence. Static files only, no network. */
    "check-intel402-site.mjs",
    /* #1292: the intel402 seller snapshot must still derive from the committed census, the tools
       atlas (when mounted) and the probe — and keep x402helper's route count and unprobed hosts unprobed. */
    "gen-intel402-snapshot.mjs --check",
    /* #685: the alpha manifest must stay evidence. 150 rows, access/resale/history/effort on every
       row, and no row presented as publicly redistributable without its sentence, URL and date.
       Offline, and it negates its own rules on a copy of the committed payload. */
    "check-alpha-manifest.mjs",
    /* #1321: one dated line per day for the x402helper listing — no duplicate date, and
       firstAppearance matches the append-only history. Offline, no network. */
    "check-x402helper-discovery.mjs --check",
    /* #1298: the x402-list.com daily capture carries the CC BY 4.0 attribution, every host's source
       includes x402-list, the outside-census diff re-derives from the dated snapshot and the census
       host list, and the status stays x402-list.com's own field. Static, no network. */
    "check-x402-list.mjs",
  ];
  const { deterministic: fastDeterministicChecks, external: fastLiveChecks } = partitionChecks(fastCheckEntries, { root: ROOT });
  for (const cheap of fastDeterministicChecks) {
    const [script, ...scriptArgs] = cheap.split(" ");
    /**
     * Checks that read built HTML are told whether a build was supposed to have happened (#571). `ci-local` builds before the cheap pass, so a
     * missing artefact here is a real failure; in a fresh worktree that never built, `check-structured-data` skips instead of failing a lane for
     * something its change did not touch.
     */
    /**
     * **Checks that read `packages/<pkg>/dist` are told whether a build was expected (2026-12-04, #707).** On a clean clone the dist directories do not exist
     * yet, and two checks reported missing assets and broken imports for output the build was going to create. They now say "pending" instead, and this line
     * is what turns pending into a failure when a build has already run.
     */
    process.env.EXPECT_BUILT_DIST = existsSync(join(ROOT, "packages", "pass", "dist")) ? "1" : "0";
    if (script === "check-structured-data.mjs") process.env.EXPECT_BUILT_HTML = built === true ? "1" : "0";
    if (!existsSync(join(ROOT, "scripts", script))) continue;
    runFast(cheap, "node", [join("scripts", script), ...scriptArgs], ROOT);
  }
  if (fastLiveChecks.length > 0) {
    console.log("ci-local: live-only probes (monitoring, advisory — not part of the deterministic gate)");
    for (const check of fastLiveChecks) {
      const [script, ...scriptArgs] = check.split(" ");
      if (!existsSync(join(ROOT, "scripts", script))) continue;
      await runExternal(check, "node", [join("scripts", script), ...scriptArgs], ROOT, externalOutcomes);
    }
  }
  runFast("test scripts/derive-census", "node", ["--test", "scripts/derive-census.test.mjs"], ROOT);
  /* #1136: the three market denominators and the share guard — a 5,113-denominator seller share fails
     while a 4,120 share passes, and the method page/dashboard shares name their denominator and window. */
  runFast("check-market-population", "node", ["bin/check-market-population.mjs"], ROOT);
  runFast("test scripts/market-population", "node", ["--test", "scripts/market-population.test.mjs"], ROOT);
  /* #1298: the x402-list pager — page-only requests, a partial page or moving total fails, a
     licence/attribution change fails, and the census diff/summary re-derive from offline fixtures. */
  runFast("test scripts/x402-list", "node", ["--test", "scripts/x402-list.test.mjs"], ROOT);
  /* #1780: the facilitator map is chain-aware and sourced; missing chain or read date fails. */
  runFast("test scripts/check-facilitator-settler-map", "node", ["--test", "scripts/check-facilitator-settler-map.test.mjs"], ROOT);
  /* #1626: the census payTo/payee-set disagreement guard. */
  runFast("test scripts/check-census-payee-set", "node", ["--test", "scripts/check-census-payee-set.test.mjs"], ROOT);
  /* #466: one fixture per price shape, and a shape that matches none must stay unknown rather than become a number. */
  runFast("test scripts/price-shape", "node", ["--test", "scripts/price-shape.test.mjs"], ROOT);
  /* #721: Wisconsin's parser is built from the published columns; the committed sample pins the owner key and both
     percentile conventions, because the 66 MB export is not a CI input. */
  runFast("test scripts/r721-wisconsin-file", "node", ["--test", "scripts/r721-wisconsin-file.test.mjs"], ROOT);
  /* #312: the probe's follow-through classifier is five rules over a stored transcript. A rule change that
     mislabels a refusal as compliance would ship as a public number, so the fixtures run in the fast pass. */
  runFast("test scripts/agent-outcome", "node", ["--test", "scripts/agent-outcome.test.mjs"], ROOT);
  /* #661: mint reads a seller's catalogue and may not default, round or hide a price it cannot read.
     The fixtures pin the review diff, the atomic amounts and every refusal class; no network, temp --out. */
  runFast("test scripts/mint", "node", ["--test", "scripts/mint.test.mjs"], ROOT);
  /* #1263: wave-one corpus — field-only licence admission, CSV/JSON/XLSX/ZIP parsing without a dependency,
     PII verdicts that keep no values, and the mutations proving a page-inferred licence is refused. */
  runFast("test scripts/mint402-corpus", "node", ["--test", "scripts/mint402-corpus.test.mjs"], ROOT);
  /* #1910 / R833: a directory price is a dated quote and the live 402 is the authority. The fixture pins a
     dynamic row (varies label, never a flat amount), a stale fixed price (refused), an agreeing row and an
     unreadable one that keeps its cause instead of a price. Offline. */
  runFast("test scripts/directory-prices", "node", ["--test", "scripts/directory-prices.test.mjs"], ROOT);
  /**
   * #552: the decision log stopped taking rows for hours and nothing was red. The live check reads the events table,
   * so it cannot gate here — but the rule that makes it fail (a 20-minute off-peak ceiling, stale exits 10, unreadable
   * exits 2 and never counts as fresh) is pure, and a ceiling that silently drifts is the same failure again.
   */
  runFast("test scripts/check-events-freshness", "node", ["--test", "scripts/check-events-freshness.test.mjs"], ROOT);
  /* #562: the site guard's negative test — a dead link, a lost template and a missing favicon must each turn it red. */
  runFast("test scripts/check-board-site", "node", ["--test", "scripts/check-board-site.test.mjs"], ROOT);
  /* #1912/R819: the liveness check-age guard refuses live/uptime copy with no check age, and its
     fixture pins the four live:true stale cases and the five 200/403 counter-examples. */
  runFast("test scripts/check-liveness-check-age", "node", ["--test", "scripts/check-liveness-check-age.test.mjs"], ROOT);
  /* #1268: the api-catalog guard's negative fixture — a dropped rewrite, a missing route or a lost relation must be red. */
  runFast("test scripts/check-api-catalog", "node", ["--test", "scripts/check-api-catalog.test.mjs"], ROOT);
  /* #1375: the payer probe's fixtures pin keyCount/keyAt/getKeySettings decoding without a network call. */
  runFast("test scripts/probe-payer-types", "node", ["--test", "scripts/probe-payer-types.test.mjs"], ROOT);
  /* #1293: an unreadable source artifact must fail the superset guard rather than read as empty. */
  runFast("test scripts/check-mcp-x402-superset", "node", ["--test", "scripts/check-mcp-x402-superset.test.mjs"], ROOT);
  runFast("test scripts/gen-refund-terms", "node", ["--test", "scripts/gen-refund-terms.test.mjs"], ROOT);
  /* #1159: the sitemap-URL guard's negative tests — a 401 and a 404 must each make it fail. Offline. */
  runFast("test scripts/check-board-sitemap", "node", ["--test", "scripts/check-board-sitemap.test.mjs"], ROOT);
  /* #1351: the fleet seller guard's negative cases — folded host count, gateway product as host, undated list,
     missing different-units statement. */
  runFast("test scripts/check-fleet-sellers", "node", ["--test", "scripts/check-fleet-sellers.test.mjs"], ROOT);
  /* #1336: the x402helper manifest read — app prefixes, duplicate route sets, origin unverified, no prefix hosts. */
  runFast("test scripts/x402helper-apps", "node", ["--test", "scripts/x402helper-apps.test.mjs"], ROOT);
  /* #1326: document price vs 402 challenge — raw units convert by the asset's decimals, disagreements stay visible. */
  runFast("test scripts/atlas-route-prices", "node", ["--test", "scripts/atlas-route-prices.test.mjs"], ROOT);
  /* #1226: a citation to an existing findings file passes, a missing one fails, and only one hop is followed. */
  runFast("test scripts/check-finding-predicates", "node", ["--test", "scripts/check-finding-predicates.test.mjs"], ROOT);
  /* #2111: the fixed per-transfer ratio and copy pass the mean-claims guard, and an unlabelled average still fails. */
  runFast("test scripts/check-mean-claims", "node", ["--test", "scripts/check-mean-claims.test.mjs"], ROOT);
  runFast("test scripts/published-routes", "node", ["--test", "scripts/published-routes.test.mjs"], ROOT);
  /* #1299: the host-coverage union derivation — a source gaining a host changes its count, the outside
     count and the union; an inconsistent snapshot is refused. Fixtures only, no network. */
  runFast("test scripts/host-coverage", "node", ["--test", "scripts/host-coverage.test.mjs"], ROOT);
  /* #1627: the outage class — a 5xx paid route with a serving root/discovery is an outage, never dead, and a
     stale lastCheck 402 does not make a host live. Offline fixtures and the committed record. */
  runFast("test scripts/outage-class", "node", ["--test", "scripts/outage-class.test.mjs"], ROOT);
  runFast("test scripts/check-wallet-noun", "node", ["--test", "scripts/check-wallet-noun.test.mjs"], ROOT);
  /* #1949: the shared-seller-row guard bites on an x402scan-names-host or overlap-is-demand fixture. */
  runFast("test scripts/check-shared-payee-overlap", "node", ["--test", "scripts/check-shared-payee-overlap.test.mjs"], ROOT);
  /* #1924: the K-level attribution guard bites on a fixture page that omits the owner/agent statement. */
  runFast("test scripts/check-ax1-key-attribution", "node", ["--test", "scripts/check-ax1-key-attribution.test.mjs"], ROOT);
  /* #1304: every published count names its unit (resource, hostname or payee) in the same sentence; the
     directory says hostnames, the market series says hostname beside providers, and sellers is never a
     resource count. Static AST copy scan, no network. */
  runFast("test scripts/check-count-unit", "node", ["--test", "scripts/check-count-unit.test.mjs"], ROOT);
  /* #1201: own provenance excluded, a missing instrument is `not measured` not zero, earliest hit wins, and a hit opens one incident row naming the next lane. Offline. */
  runFast("test scripts/check-external-signal", "node", ["--test", "scripts/check-external-signal.test.mjs"], ROOT);
  /* #1183: the private-manifest guard's negative case — a private name on npm exits 1, a 404 passes,
     and a registry error exits 2. Local HTTP fixtures only, no external network. */
  runFast("test scripts/check-private-published", "node", ["--test", "scripts/check-private-published.test.mjs"], ROOT);
  /* #1245: the profile's status comes from a build-time probe, and a 200 property cannot render as "no site". */
  runFast("test scripts/check-profile-probes", "node", ["--test", "scripts/check-profile-probes.test.mjs"], ROOT);
  /* #1117: "1,310 sellers" fails while "1,310 identical-figure groups" passes; a percentile without a population fails. */
  runFast("test scripts/check-market-count-units", "node", ["--test", "scripts/check-market-count-units.test.mjs"], ROOT);
  /* #1861/R820: 14 rows / 11 pairs and overlapping 7-day windows are refused; 30 daily counts are allowed. */
  runFast("test scripts/check-market-thirty-day", "node", ["--test", "scripts/check-market-thirty-day.test.mjs"], ROOT);
  /* #1321: once a day, one query + manifest grep, first appearance recorded, and a 429
     waits for `until` rather than retrying immediately. Offline fixtures, no socket. */
  runFast("test scripts/check-x402helper-discovery", "node", ["--test", "scripts/check-x402helper-discovery.test.mjs"], ROOT);
  /* #1991: the sourcemap budget's own fixtures — over/under the limit, no map, a failing wrangler, and the deploy wiring. */
  runFast("test scripts/check-console-sourcemap-budget", "node", ["--test", "scripts/check-console-sourcemap-budget.test.mjs"], ROOT);
  /* #1339: the MANIFEST_KEY guard's fixtures — the pre-deploy order, a versions secret put with no deploy,
     a hex-parsed uuid and an unmatched no-versions error must each fail. Offline; reads workflow bytes. */
  runFast("test scripts/check-manifest-key-step", "node", ["--test", "scripts/check-manifest-key-step.test.mjs"], ROOT);
  /* LOW-5: a workflow release download must use a pinned tag, be saved to a file and pass sha256sum -c
     before extraction — `releases/latest | tar` must fail. Offline; reads workflow bytes. */
  runFast("test scripts/check-workflows download guard", "node", ["--test", "scripts/check-workflows.test.mjs"], ROOT);
  /* #579/#581: the observatory arithmetic and its negative case — a counted total equal to the naive sum must exit 10. */
  runFast("test scripts/gen-market-observatory", "node", ["--test", "scripts/gen-market-observatory.test.mjs"], ROOT);
  /* #810: an example challenge with a non-zero payTo leaves the total, the total is the payable sum, the
     provenance line is rendered beside the number, and a host above the p99 ceiling is flagged. */
  runFast("test scripts/income-validity", "node", ["--test", "scripts/income-validity.test.mjs"], ROOT);
  /* #726: the capture's refusal — a diverging fixture must name the field and leave the (temp) series untouched. */
  runFast("test scripts/gen-market-series", "node", ["--test", "scripts/gen-market-series.test.mjs"], ROOT);
  /* #1286: the discovery-index pager — page-only requests, a partial page fails the walk, the shared
     request budget refuses an over-budget walk, dedupe/join/proof re-derive. Fixtures only, no socket. */
  runFast("test scripts/discovery-index", "node", ["--test", "scripts/discovery-index.test.mjs"], ROOT);
  /* #1305: the census host payee rows — lower-cased sets, unknown != zero, shared payees and the
     payoutAddressShared boundary. Fixtures only, no network. */
  runFast("test scripts/host-census", "node", ["--test", "scripts/host-census.test.mjs"], ROOT);
  /* #1752: the one-shot payee guard's negative cases — a drifted sample, a missing host, an asserted wallet family, a linked payee field, a dropped label. */
  runFast("test scripts/check-one-shot-payees", "node", ["--test", "scripts/check-one-shot-payees.test.mjs"], ROOT);
  /* #733: one verified pager — an exact walk passes, a short walk fails naming both counts, and a walk past
     the cap fails. Fixtures only, no network; the static case keeps every observatory walker on the module. */
  runFast("test scripts/verified-pager", "node", ["--test", "scripts/verified-pager.test.mjs"], ROOT);
  /* #788/R131: the fetch record — a 0-byte 200 is a fetch_failure with its status and size, a 404 is
     not_found, and a timeout keeps its attempt count. Offline `fetchImpl` fixtures; no socket. */
  runFast("test scripts/fetch-recording", "node", ["--test", "scripts/fetch-recording.test.mjs"], ROOT);
  /* #790/R132: the reader accepts x402 v1 and v2 with the version recorded, a page-listed 404 is
     stale_path, and an unparseable v2 is parse_failure — three classes, no `failed` bucket. Offline. */
  runFast("test scripts/challenge-reader", "node", ["--test", "scripts/challenge-reader.test.mjs"], ROOT);
  /* #1404: the atlas 402 record — zero payTo refused/labelled, one host payee with its sample count,
     multiPayee only on a second distinct payTo across routes, never from one route. Offline fixtures. */
  runFast("test scripts/atlas-402-record", "node", ["--test", "scripts/atlas-402-record.test.mjs"], ROOT);
  /* #1185/R348: both methods and redirects before a final status; a 402 is payable, a 405 is
     alive-method-mismatch and never dead, and the dead count states the shapes tried. Offline. */
  runFast("test scripts/dead-path-probe", "node", ["--test", "scripts/dead-path-probe.test.mjs"], ROOT);
  /* #803/R144: the seller count is distinct payees, a host without a payTo is a no-address host and
     never a seller, and a partial sweep must carry its sample size and reason. Offline fixtures. */
  runFast("test scripts/payee-sweep", "node", ["--test", "scripts/payee-sweep.test.mjs"], ROOT);
  /* #1137: a differing payTo is a rotation, an add/remove and a null are not; the committed
     2026-12-06 → 2026-12-19 pair re-derives, and the correction guard refuses at zero. Offline. */
  runFast("test scripts/sweep-rotations", "node", ["--test", "scripts/sweep-rotations.test.mjs"], ROOT);
  /* #809/R146: the zero address is no address, one row per distinct payee, and the top-two share
     re-derives from the payee rows and the committed sweep + volume capture. Offline. */
  runFast("test scripts/market-payees", "node", ["--test", "scripts/market-payees.test.mjs"], ROOT);
  /* #1789/R725/R726: a 1-host seller ranks above a 124-host fleet, the repeated income counts once, and
     a tampered share or fleet fails the guard. Fixtures plus the committed artefact, offline. */
  runFast("test scripts/payee-clusters", "node", ["--test", "scripts/payee-clusters.test.mjs"], ROOT);
  /* #1798/R728: the fixture with two hosts sharing one payout set passes the dedupe and fails the
     double-count; overlapping sets set payoutAddressShared true for both. Offline. */
  runFast("test scripts/provider-payouts", "node", ["--test", "scripts/provider-payouts.test.mjs"], ROOT);
  /* #1557/R452: the split guard's negative cases — a missing date, chain scope or unread chain fails,
     and a surface printing the split without them fails. Offline. */
  runFast("test scripts/check-market-payee-split", "node", ["--test", "scripts/check-market-payee-split.test.mjs"], ROOT);
  /* #1830/R788: the payee-source guard's negative cases — a missing treasury label, x402-share caveat
     or measured difference fails, and a surface printing a set without the difference or a caveat fails. Offline. */
  runFast("test scripts/check-market-payee-source-sets", "node", ["--test", "scripts/check-market-payee-source-sets.test.mjs"], ROOT);
  /* #813/R148: a payee with several hosts contributes its income once, and a surface that prints a
     per-host figure without the repeat warning is caught. The wording, not the field name, is checked. */
  runFast("test scripts/check-income-per-payee", "node", ["--test", "scripts/check-income-per-payee.test.mjs"], ROOT);
  /* #1792: a surface without the USDC-inflow caveat is caught, and the committed capture passes. Offline. */
  runFast("test scripts/check-inflow-caveat", "node", ["--test", "scripts/check-inflow-caveat.test.mjs"], ROOT);
  /* #948: the provenance guard compares id sets and values, not bytes. A reformatted artefact passes; a dropped id
     fails and names the id; a changed figure under the same id is still red. Offline. */
  runFast("test scripts/check-hit-rate-provenance", "node", ["--test", "scripts/check-hit-rate-provenance.test.mjs"], ROOT);
  /* #774: the provider record's arithmetic and refusals — a path on another origin, or a price with no
     endpoint, must stay unresolved rather than become a row the page links. */
  runFast("test scripts/gen-provider-resources", "node", ["--test", "scripts/gen-provider-resources.test.mjs"], ROOT);
  /* #742: a snapshot that cannot prove its capture closed is refused; fetched < sourceTotal loses to the
     count even when `complete` claims true. */
  runFast("test scripts/snapshot-proof", "node", ["--test", "scripts/snapshot-proof.test.mjs"], ROOT);
  /* #745: one writer — a short capture throws, allowPartial+reason stores complete:false, and a
     re-derived artefact round-trips byte-identically. */
  runFast("test scripts/provenance", "node", ["--test", "scripts/provenance.test.mjs"], ROOT);
  /* #744: the holder prospect list is sorted, entirely under $10B, and every record has a
     contact route; the first ten are pinned so a sort change cannot silently reorder the pitch. */
  runFast("test scripts/holder-prospects", "node", ["--test", "scripts/holder-prospects.test.mjs"], ROOT);
  /* #745: every known snapshot carries its proof or is ledgered as unreproducible, and a new
     `*.source.json` cannot appear unproven. */
  runFast("check-snapshot-proofs", "node", ["scripts/check-snapshot-proofs.mjs"], ROOT);
  /* #791: the three classifications and the guard's refusal — stored status pairs only, no network. */
  runFast("test scripts/page-path-liveness", "node", ["--test", "scripts/page-path-liveness.test.mjs"], ROOT);
  /* #778/R127: the page parser, the 402 comparison and the path-based liveness — stored HTML and status
     pairs only, no network. */
  runFast("test scripts/provider-paths", "node", ["--test", "scripts/provider-paths.test.mjs"], ROOT);
  runFast("test scripts/host-visits", "node", ["--test", "scripts/host-visits.test.mjs"], ROOT);
  /* #666: the judicial-auction normaliser is pinned to saved PVP responses; no test may hit the portal. */
  runFast("test scripts/it-auctions-pvp", "node", ["--test", "scripts/it-auctions-pvp.test.mjs"], ROOT);
  /* #678: the seed classifier is the thing that decides what gets filed. Its fixtures pin the two failure
     modes (resale forbidden, personal data) and the "unknown resale can never be filed" rule, offline. */
  runFast("test scripts/harvest-seeds", "node", ["--test", "scripts/harvest-seeds.test.mjs"], ROOT);
  /* #690: the network-coverage guard's negative cases — a lost label, a reattached Base claim,
     an off-Base x402 share and a drifted split amount must each turn it red. */
  runFast("test scripts/check-network-coverage", "node", ["--test", "scripts/check-network-coverage.test.mjs"], ROOT);
  /* #1101: a reused label with a different tuple, a figure with no id and an id with no entry each
     exit 10, and the committed register re-derives from the data files. Offline. */
  runFast("test apps/console figure-register", "npx", vitestArgs(["vitest", "run", "tests/figure-register.test.ts"]), join(ROOT, "apps", "console"));
  /* #1103: the mixed-unit fixtures — usd+usdc in one column exits 10, a declared incomparable column with
     per-row units exits 0, an unrendered incomparable row exits 10, and an unknown unit stays published. */
  runFast("test apps/console figure-units", "npx", vitestArgs(["vitest", "run", "tests/figure-units.test.ts"]), join(ROOT, "apps", "console"));
  /* #1118: the window-field guard's contract is its exit code — 0 clean, 1 a bare count key, 2 an
     unparseable artefact — proven on temporary fixtures, plus a clean run over the committed tree. */
  runFast("test scripts/check-window-fields", "node", ["--test", "scripts/check-window-fields.test.mjs"], ROOT);
  /* #1139: one fixture per admin-table rule (table class, page frame, paging, filter label) plus a clean fixture
     and the committed tree's dated allowlist. Offline. */
  runFast("test scripts/check-admin-tables", "node", ["--test", "scripts/check-admin-tables.test.mjs"], ROOT);
  // #1211: the merge-health panel guard's negative fixtures, in the clean checkout too.
  runFast("test scripts/check-admin-merge-health", "node", ["--test", "scripts/check-admin-merge-health.test.mjs"], ROOT);
  /* #691: the split's arithmetic and its refusals — a multi-chain seller may not carry a per-chain number,
     a shared address may not be counted, and a zero in an unmeasured cell must turn the row red. Offline. */
  runFast("test scripts/market-chain-split", "node", ["--test", "scripts/market-chain-split.test.mjs"], ROOT);
  runFast("test scripts/market-chain-split-measured", "node", ["--test", "scripts/market-chain-split-measured.test.mjs"], ROOT);
  /* #1951/R808: the Solana-leg guard's negative cases — a lost lower-bound label, a lost host record,
     a changed figure and an EVM-only claim that omits the Solana shared wallet each fail. Offline. */
  runFast("test scripts/check-market-solana-leg", "node", ["--test", "scripts/check-market-solana-leg.test.mjs"], ROOT);
  /* #1178: shape curve boundaries, outlier exclusion, append-only refusal and hash checks — offline fixtures. */
  runFast("test scripts/market-shape", "node", ["--test", "scripts/market-shape.test.mjs"], ROOT);
  runFast("test scripts/loop-series", "node", ["--test", "scripts/check-loop-series.test.mjs"], ROOT);
  /* #685: the two new axes, the 10:1 combination bound, the resale rules and the manifest guard's
     negative cases — fixtures only, no network. */
  runFast("test scripts/alpha-manifest", "node", ["--test", "scripts/alpha-manifest.test.mjs"], ROOT);
  /* #732: the threshold guard's negative cases — a lost citation, URL, read date, quoted number,
     evidence field or boundary sentence must each turn it red, and the shape fields are pinned. */
  runFast("test scripts/notice-manifest", "node", ["--test", "scripts/notice-manifest.test.mjs"], ROOT);
  /* #687: the diff on two fixtures, the hash definition, resolution at a date, and the manifest
     guard's negative cases — no network, no second snapshot seeded. */
  runFast("test scripts/socrata-snapshots", "node", ["--test", "scripts/socrata-snapshots.test.mjs"], ROOT);
  /* #1265: the allowlist names its source per id, SEE_TERMS_OF_USE and an absent licence field are
     refused as "licence not stated", and an id outside the list is never admitted. Offline. */
  runFast("test scripts/licence-allowlist", "node", ["--test", "scripts/licence-allowlist.test.mjs"], ROOT);
  /* #669: the ETL contract — snapshot_id derived from hash and date, a byte-identical rebuild twice,
     and a write to an existing snapshot path refused with the original bytes intact. */
  runFast("test scripts/etl-contract", "node", ["--test", "scripts/etl-contract.test.mjs"], ROOT);
  /* #723: the federation trap — Austin's dataset must classify as foreign to Chicago, and a
     names-only or non-tabular hit must stay unusable. Offline fixtures only. */
  runFast("test scripts/municipal-socrata", "node", ["--test", "scripts/municipal-socrata.test.mjs"], ROOT);
  /* #724: the three classes, the manifest's cheque name, and the misuse rule's deliberate
     mismatch — offline; the same test runs in the clean checkout. */
  runFast("test scripts/product-names", "node", ["--test", "scripts/product-names.test.mjs"], ROOT);
  /* #805: the sanctions index rebuilds byte-identically from the same fixtures, the manifest carries a hash and a
     date per source, and every record names the list version it came from. Fixtures only, no network. */
  runFast("test scripts/build-sanctions-index", "node", ["--test", "scripts/build-sanctions-index.test.mjs"], ROOT);
  /* #986: the artifact assertion's comparison must see a new or deleted dist file, not just a changed one, and must
     respect the package's own `files` filter (`.map` is excluded by the manifest, not by a hardcoded rule). Fixtures only. */
  runFast("test scripts/artifact-dist", "node", ["--test", "scripts/artifact-dist.test.mjs"], ROOT);
  /**
   * After this line a build was supposed to have happened, so `check-structured-data` (in both passes) must treat a missing artefact as a
   * failure rather than a skip (#571).
   */
  runFast("npm run build", "npm", ["run", "build", "--silent"], ROOT);
  built = true;
  /* #1163: reads packages/receipt-verify/dist, so it runs after the build; in a fresh gate worktree the build is the first time dist exists. */
  runFast("test scripts/check-refund-convention", "node", ["--test", "scripts/check-refund-convention.test.mjs"], ROOT);
  for (const dir of readdirSync(join(ROOT, "packages"), { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const pkgDir = join(ROOT, "packages", dir.name);
    if (!existsSync(join(pkgDir, "package.json"))) continue;
    const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
    if (!manifest.scripts?.test) continue;
    runFast(`test ${manifest.name}`, "npm", ["test", "--silent", "-w", manifest.name], ROOT);
  }
  for (const app of ["hosted", "console"]) {
    const appDir = join(ROOT, "apps", app);
    if (!existsSync(join(appDir, "package.json"))) continue;
    /**
     * **Each app carries its own lockfile and its own dependencies, and the root `npm ci` does not install them (2026-12-04, #707).** The root
     * `workspaces` field is `packages/*` only, so a clean clone has no `apps/hosted/node_modules` — and `npx vitest` there fails on the first import
     * (`@x402/hono`) rather than on a test. **A gate that needs a hand-prepared checkout is not a gate:** if the dependencies are missing, install
     * them here, from the app's own lockfile, with `--ignore-scripts` because this container has no C toolchain.
     */
    if (!existsSync(join(appDir, "node_modules"))) {
      runFast(`install apps/${app}`, "npm", ["ci", "--ignore-scripts"], appDir);
    }
    runFast(`test apps/${app}`, "npx", vitestArgs(["vitest", "run"]), appDir);
  }
  /* #964: the fetch half of the provenance guard — calls each route handler, parses the payload, recomputes
     the artefact's sha256 and fails on a missing, partial or mismatched block. The console suite above runs it
     too; this line names the gate so it cannot be lost in a narrowed run. */
  runFast("test apps/console derived-endpoint-provenance", "npx", vitestArgs(["vitest", "run", "tests/derived-endpoint-provenance.test.ts"]), join(ROOT, "apps", "console"));
  /**
   * **`apps/vouchguard` has its own package and its own test runner** (`node --test`), so the vitest loop above never touched it — its three test files ran in its
   * own workflow and nowhere else. A lane found this on 2026-12-01 while adding auth tests it believed ci-local would run. Either `ci-local` is the gate or it
   * is a partial gate that says it is the gate; this line makes it the first.
   */
  if (existsSync(join(ROOT, "apps/vouchguard/package.json")) && existsSync(join(ROOT, "apps/vouchguard/tests"))) {
    runFast("test apps/vouchguard", "npm", ["test", "--silent"], join(ROOT, "apps/vouchguard"));
  }
  // The seller example's critical test: removing the gate call must turn CI red.
  if (existsSync(join(ROOT, "examples/seller/seller.test.mjs"))) {
    runFast("test examples/seller", "node", ["--test", "examples/seller/seller.test.mjs"], ROOT);
  }
  /* #1356: the seller index's schema, one-file-per-host and index freshness. Offline in the fast pass;
     the live 402 probe is the merge gate in the cold pass and in CI. */
  runFast("check seller index (schema + freshness)", "node", ["bin/check-seller-index.mjs", "--no-probe"], ROOT);
  runFast("test bin/check-seller-index", "node", ["--test", "bin/check-seller-index.test.mjs"], ROOT);
  // External-service check: the gas wallet's balance needs Base's RPC; retried then advisory (#2109).
  if (existsSync(join(ROOT, "scripts/check-facilitator-gas.mjs"))) {
    await runExternal("check-facilitator-gas", "node", [join("scripts", "check-facilitator-gas.mjs")], ROOT, externalOutcomes);
  }
  /* #2098: run every check from the shared list that applies to this change (including the root,
     hosted and console typechecks, console build, OpenNext and sourcemap budget checks missing before). */
  process.env.EXPECT_BUILT_DIST = "1";
  process.env.EXPECT_BUILT_HTML = "1";
  await runSharedChecks(ROOT, (_check, result) => {
    failedFast = true;
    if (result.signal === "SIGKILL") console.error("        the process was SIGKILLed — likely memory pressure, not a code failure");
  }, externalOutcomes);
  if (externalOutcomes.length > 0) {
    console.log(`\n${formatExternalSummary(externalOutcomes, EXTERNAL_LEDGER_DISPLAY)}`);
  }
  if (failedFast) {
    console.error("\nci-local: CI would fail on this commit. Fix it here, or push with --no-verify and say why.");
    process.exit(1);
  }
  const fastAdvisories = summarizeExternalOutcomes(externalOutcomes).advisory;
  if (fastAdvisories > 0) {
    console.log(`\nci-local: deterministic build and tests pass; ${fastAdvisories} external-service check(s) advisory (not gated) — see ${EXTERNAL_LEDGER_DISPLAY}.`);
  } else {
    console.log("\nci-local: build and tests pass.");
  }
  process.exit(0);
}
console.log(`ci-local: cold run (${reason})`);

const worktree = mkdtempSync(join(tmpdir(), "ci-local-"));
let failed = false;
const externalOutcomes = [];
/** Set when the failure was a SIGKILL rather than a red check — the summary must say which. */
let killed = false;

function run(label, command, commandArgs, cwd) {
  const started = Date.now();
  const cpuBefore = procCpuSnapshot();
  recordDedupSignature(command, commandArgs, cwd, worktree);
  try {
    execFileSync(command, commandArgs, { cwd, stdio: "pipe", encoding: "utf8", timeout: 900_000 });
    const ms = Date.now() - started;
    recordTiming(label, ms, cpuDeltaMs(cpuBefore, procCpuSnapshot()), true, false);
    console.log(`  ok    ${label} (${(ms / 1000).toFixed(0)}s)`);
  } catch (error) {
    failed = true;
    const ms = Date.now() - started;
    recordTiming(label, ms, cpuDeltaMs(cpuBefore, procCpuSnapshot()), false, false);
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    /**
     * A killed process is not a failed check, and saying "install failed" about an OOM sends the reader to the wrong file.
     *
     * Measured 2026-11-20: two runs exited 1 with an empty install log while a clean `npm ci` in the same container succeeded —
     * the npm child had been SIGKILLed (137) at this container's 3 GB limit while other work was running, and `npm ci --silent`
     * wrote nothing before it died, so the output looked like a silent failure of the code under test. It was memory pressure.
     */
    if (error.signal === "SIGKILL" || error.status === 137 || /\bKilled\b/.test(output)) {
      killed = true;
      const capMiB = (() => {
        try {
          return String(Math.round(Number(readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim()) / 1024 / 1024));
        } catch {
          return null;
        }
      })();
      console.error(`  FAIL  ${label} — KILLED, not failed: the process was SIGKILLed (exit 137)`);
      console.error(
        `        this is almost always memory pressure, e.g. another build running; the container cap is ${capMiB === null ? "unknown" : `${capMiB} MiB`}, \`cat /sys/fs/cgroup/memory.current\` shows the current use`,
      );
      console.error(`        nothing here says the code is broken — re-run when the container is quieter`);
      return;
    }
    console.error(`  FAIL  ${label}`);
    for (const line of output.split("\n").slice(-12)) console.error(`        ${line}`);
  }
}

try {
  git(["worktree", "add", "--detach", worktree, "HEAD"]);
  console.log(`  clean checkout at ${worktree}`);

  /**
   * `--ignore-scripts`, and the reason is not convenience.
   *
   * A plain `npm ci` compiles `utf-8-validate` with node-gyp here and fails: this container has no C toolchain, while a
   * GitHub runner does. Installing without lifecycle scripts still gives the thing this check needs — a **clean**
   * `node_modules` built from the lockfile, which is where every "green here, red on CI" failure today came from. What
   * it does not cover is a native build, and that is stated rather than hidden: if a dependency starts needing one, CI
   * is the place that finds out.
   */
  run("npm ci --ignore-scripts", "npm", ["ci", "--ignore-scripts", "--silent"], worktree);
  /**
   * The last line is the one that gets copied into a report, so it must carry the classification, not just the fact.
   *
   * Measured 2026-11-21: a peer's report said "install failed" while the run had correctly printed "KILLED, not failed" —
   * the detail was right and the summary was wrong, so the reader was sent to look for a dependency bug that did not
   * exist. Same class as quoting a pre-push hook instead of the push's exit code.
   */
  if (failed) {
    throw new Error(
      killed
        ? "nothing ran — the install was KILLED (memory pressure), not a code failure; re-run when the container is quieter"
        : "install failed — nothing after this means anything",
    );
  }

  run("npm run build", "npm", ["run", "build", "--silent"], worktree);

  // The suites CI runs, per workspace.
  for (const dir of readdirSync(join(worktree, "packages"), { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const pkgDir = join(worktree, "packages", dir.name);
    if (!existsSync(join(pkgDir, "package.json"))) continue;
    const manifest = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
    if (!manifest.scripts?.test) continue;
    run(`test ${manifest.name}`, "npm", ["test", "--silent", "-w", manifest.name], worktree);
  }
  for (const app of ["hosted", "console"]) {
    const appDir = join(worktree, "apps", app);
    if (!existsSync(join(appDir, "package.json"))) continue;
    /**
     * `apps/hosted` sits outside the npm workspace and has its own lockfile (#119), so the root install does not cover
     * it. Skipping this step is how a clean checkout reported `Cannot find package '@x402/hono'` — the app was being
     * tested with no dependencies installed at all.
     */
    if (existsSync(join(appDir, "package-lock.json"))) {
      run(`install apps/${app}`, "npm", ["ci", "--ignore-scripts", "--silent"], appDir);
    }
    run(`test apps/${app}`, "npx", vitestArgs(["vitest", "run"]), appDir);
  }
  // #964: the fetch half of the provenance guard, in the clean checkout too — each route handler is called and
  // its block is checked against a hash recomputed from the committed artefact.
  run("test apps/console derived-endpoint-provenance", "npx", vitestArgs(["vitest", "run", "tests/derived-endpoint-provenance.test.ts"]), join(worktree, "apps", "console"));

  if (existsSync(join(worktree, "examples/seller/seller.test.mjs"))) {
    run("test examples/seller", "node", ["--test", "examples/seller/seller.test.mjs"], worktree);
  }
  run("test bin/check-seller-index", "node", ["--test", "bin/check-seller-index.test.mjs"], worktree);

  run("test scripts/derive-census", "node", ["--test", "scripts/derive-census.test.mjs"], worktree);
  // #1298: the x402-list pager, licence guard and census diff, in the clean checkout too.
  run("test scripts/x402-list", "node", ["--test", "scripts/x402-list.test.mjs"], worktree);
  run("test scripts/check-facilitator-settler-map", "node", ["--test", "scripts/check-facilitator-settler-map.test.mjs"], worktree);
  run("test scripts/price-shape", "node", ["--test", "scripts/price-shape.test.mjs"], worktree);
  run("test scripts/r721-wisconsin-file", "node", ["--test", "scripts/r721-wisconsin-file.test.mjs"], worktree);
  // #552: threshold logic only — the live check is a network read and belongs in pipeline-status, not CI.
  run("test scripts/check-events-freshness", "node", ["--test", "scripts/check-events-freshness.test.mjs"], worktree);
  // #562: the full-site guard's negative test, in the clean checkout as in the fast pass.
  run("test scripts/check-board-site", "node", ["--test", "scripts/check-board-site.test.mjs"], worktree);
  run("test scripts/check-liveness-check-age", "node", ["--test", "scripts/check-liveness-check-age.test.mjs"], worktree);
  // #1305: the census host payee rows and their refusals, in the clean checkout too.
  run("test scripts/host-census", "node", ["--test", "scripts/host-census.test.mjs"], worktree);
  // #1752: the one-shot payee guard and its negative cases, in the clean checkout too.
  run("test scripts/check-one-shot-payees", "node", ["--test", "scripts/check-one-shot-payees.test.mjs"], worktree);
  // #1268: the api-catalog and free-directory-search guard's negative fixture, in the clean checkout too.
  run("test scripts/check-api-catalog", "node", ["--test", "scripts/check-api-catalog.test.mjs"], worktree);
  // #1293: the same negative cases for the MCP x402 superset guard in the clean checkout.
  run("test scripts/check-mcp-x402-superset", "node", ["--test", "scripts/check-mcp-x402-superset.test.mjs"], worktree);
  // #1163: the refund-convention checker and snapshot guard, in the clean checkout as in the fast pass.
  run("test scripts/check-refund-convention", "node", ["--test", "scripts/check-refund-convention.test.mjs"], worktree);
  run("test scripts/gen-refund-terms", "node", ["--test", "scripts/gen-refund-terms.test.mjs"], worktree);
  // #1159: the sitemap-URL guard's 401/404 negative tests, in the clean checkout as in the fast pass.
  run("test scripts/check-board-sitemap", "node", ["--test", "scripts/check-board-sitemap.test.mjs"], worktree);
  // #1351: the fleet seller guard's negative cases, in the clean checkout as in the fast pass.
  run("test scripts/check-fleet-sellers", "node", ["--test", "scripts/check-fleet-sellers.test.mjs"], worktree);
  run("test scripts/published-routes", "node", ["--test", "scripts/published-routes.test.mjs"], worktree);
  // #1299: the host-coverage union derivation and its refusals, in the clean checkout too.
  run("test scripts/host-coverage", "node", ["--test", "scripts/host-coverage.test.mjs"], worktree);
  // #1326: the atlas route price derivation and conversion guard, in the clean checkout as in the fast pass.
  run("test scripts/atlas-route-prices", "node", ["--test", "scripts/atlas-route-prices.test.mjs"], worktree);
  // #690: the network-coverage guard's negative cases, in the clean checkout as in the fast pass.
  run("test scripts/check-network-coverage", "node", ["--test", "scripts/check-network-coverage.test.mjs"], worktree);
  run("test scripts/check-window-fields", "node", ["--test", "scripts/check-window-fields.test.mjs"], worktree);
  // #1949: the shared-seller-row guard's negative fixtures, in the clean checkout too.
  run("test scripts/check-shared-payee-overlap", "node", ["--test", "scripts/check-shared-payee-overlap.test.mjs"], worktree);
  // #1139: the admin-table guard's four rules and its dated allowlist, in the clean checkout too.
  run("test scripts/check-admin-tables", "node", ["--test", "scripts/check-admin-tables.test.mjs"], worktree);
  // #1211: the merge-health panel guard's negative fixtures, in the clean checkout too.
  run("test scripts/check-admin-merge-health", "node", ["--test", "scripts/check-admin-merge-health.test.mjs"], worktree);
  run("test scripts/market-chain-split", "node", ["--test", "scripts/market-chain-split.test.mjs"], worktree);
  run("test scripts/market-chain-split-measured", "node", ["--test", "scripts/market-chain-split-measured.test.mjs"], worktree);
  run("test scripts/check-market-solana-leg", "node", ["--test", "scripts/check-market-solana-leg.test.mjs"], worktree);
  // #1178: shape curve boundaries, outlier exclusion, append-only refusal and hash checks — offline fixtures.
  run("test scripts/market-shape", "node", ["--test", "scripts/market-shape.test.mjs"], worktree);
  run("test scripts/loop-series", "node", ["--test", "scripts/check-loop-series.test.mjs"], worktree);
  // #723: the municipal Socrata federation classification and artefact rules, in the clean checkout too.
  run("test scripts/municipal-socrata", "node", ["--test", "scripts/municipal-socrata.test.mjs"], worktree);
  // #1263: wave-one corpus field-only licence rule, stdlib parsers and endpoint-answer guard, in the clean checkout too.
  run("test scripts/mint402-corpus", "node", ["--test", "scripts/mint402-corpus.test.mjs"], worktree);
  // #669: the ETL contract's refusal and byte-identical rebuild, in the clean checkout too.
  run("test scripts/etl-contract", "node", ["--test", "scripts/etl-contract.test.mjs"], worktree);
  // #724: the three product names and the misuse rule's negative case, in the clean checkout too.
  run("test scripts/product-names", "node", ["--test", "scripts/product-names.test.mjs"], worktree);
  // #805: the sanctions index's byte-identical rebuild, manifest hashes and list versions, in the clean checkout too.
  run("test scripts/build-sanctions-index", "node", ["--test", "scripts/build-sanctions-index.test.mjs"], worktree);
  // #579/#581: the observatory arithmetic and its naive-total failure, in the clean checkout too.
  run("test scripts/gen-market-observatory", "node", ["--test", "scripts/gen-market-observatory.test.mjs"], worktree);
  // #726: the append guard's refusal on a diverging fixture, in the clean checkout too.
  run("test scripts/gen-market-series", "node", ["--test", "scripts/gen-market-series.test.mjs"], worktree);
  // #733: the shared pager's exact fit, short walk and page cap, and the static walker guard, in the clean checkout too.
  run("test scripts/verified-pager", "node", ["--test", "scripts/verified-pager.test.mjs"], worktree);
  // #791: the three path-liveness states and the refusal to emit a non-live page price, in the clean checkout too.
  run("test scripts/page-path-liveness", "node", ["--test", "scripts/page-path-liveness.test.mjs"], worktree);
  // #795/R137: the three visit states, the last status and the refusal to fold never-visited, in the clean checkout too.
  run("test scripts/host-visits", "node", ["--test", "scripts/host-visits.test.mjs"], worktree);
  // #788/R131: the fetch record's three failure classes, its retries and its attempt count, in the clean checkout too.
  run("test scripts/fetch-recording", "node", ["--test", "scripts/fetch-recording.test.mjs"], worktree);
  // #790/R132: both protocol versions, the stale-path finding and the parse-failure class, in the clean checkout too.
  run("test scripts/challenge-reader", "node", ["--test", "scripts/challenge-reader.test.mjs"], worktree);
  // #1404: zero payTo refusal/label and the host payee/multi-payee rules, in the clean checkout too.
  run("test scripts/atlas-402-record", "node", ["--test", "scripts/atlas-402-record.test.mjs"], worktree);
  // #1185/R348: both methods and redirects before a final status, in the clean checkout too.
  run("test scripts/dead-path-probe", "node", ["--test", "scripts/dead-path-probe.test.mjs"], worktree);
  // #666: saved PVP fixtures only — the parser must not need the portal to pass.
  run("test scripts/it-auctions-pvp", "node", ["--test", "scripts/it-auctions-pvp.test.mjs"], worktree);
  // #951: the discovery check's negative fixture — deleting a route or a mount must be red, not skipped.
  run("test scripts/check-agent-discovery", "node", ["--test", "scripts/check-agent-discovery.test.mjs"], worktree);
  // #2043: the surface check's negative fixture — a dropped file, a broken parity claim or a 200 on a guessed path is red.
  run("test scripts/check-discovery-surface", "node", ["--test", "scripts/check-discovery-surface.test.mjs"], worktree);
  // #2109: the fixture proving a transient external failure cannot fail the gate and a deterministic failure still blocks.
  run("test scripts/pre-push-gate", "node", ["--test", "scripts/pre-push-gate.test.mjs"], worktree);
  // #1321: the daily x402helper log's guard — same-day rerun is a no-op, a 429 waits for `until`, first appearance is dated.
  run("test scripts/check-x402helper-discovery", "node", ["--test", "scripts/check-x402helper-discovery.test.mjs"], worktree);
  // #1275: each way the AGENTS.md block can stop being a routing instruction is red, not skipped.
  run("test scripts/check-agents-md", "node", ["--test", "scripts/check-agents-md.test.mjs"], worktree);
  // #1958: the social-claim negative fixture — dropping the account, last-post date or caveat must be red.
  run("test scripts/check-social-claims", "node", ["--test", "scripts/check-social-claims.test.mjs"], worktree);
  // #2016: the env-vars scanner's text-vs-code fixtures, in the clean checkout too.
  run("test scripts/check-env-vars", "node", ["--test", "scripts/check-env-vars.test.mjs"], worktree);

  // The checks CI runs as separate steps.
  const coldCheckEntries = [
    // Also enforces docs/state/measurements.json (#388): a registry entry past refresh_days, or a number a page
    // renders with no entry, is red here — the registry is committed, so this works in a clean checkout.
    "check-claims.mjs",
    /* #1106: amount_usdc reads select ::text and decode exactly; a float coercion or an uncast select is red. */
    "check-numeric-boundary.mjs",
    /* #956: the generated seller list behind /.well-known/x402 must re-derive from its committed
       artefacts, and the document must not render an empty list or a seller with no price/chain/asset. */
    "gen-x402-sellers.mjs --check",
    /* #1015: the tool count and writer behind /.well-known/x402's instructions must re-derive from
       packages/mcp/src/tools.ts (TOOL_NAMES and each registration's readOnlyHint), never be typed.
       Static, no network, and reads the source so it can run before the build. */
    "gen-x402-tool-facts.mjs --check",
    "check-x402-sellers.mjs",
    /* #699: /unclaimed publishes a price band, its statutory fee cap and the arithmetic between them. The page may not
       type a derived figure, the ceiling may not drift above the buyer's expected value, and the hit rate may not be
       called measured. Static, no network. */
    "check-unclaimed-pricing.mjs",
    /* #1829: the grouped x402 asks-vs-named-supply artifact must re-derive from the dated issue snapshot and observatory
       capture, and refuses to publish when those two files are more than 7 days apart. Static, no network. */
    "gen-demand-supply.mjs --check",
    /* #704: the bulk-file hit rate is a division of two printed counts. The committed projection must re-derive from the
       Oklahoma measurement, the 1,000-name sample must keep its seed and source hashes, the bands must sum to the hits,
       and a zero denominator must stay an error rather than 0%. Static, no network — the 472 MB CSV is not a CI input. */
    "gen-unclaimed-hit-rate.mjs --check",
    "check-unclaimed-hit-rate.mjs",
    "gen-hit-rate-provenance.mjs --check",
    "check-hit-rate-provenance.mjs",
    /* #714: the fan-out is priced in browser-minutes against a fetched hosting quote, the 12-state tranche is the most
       populous twelve, and the 47-state total stays an extrapolation. Static, no network; `--fetch` is the live half. */
    "check-unclaimed-fanout.mjs",
    "check-client-manifests.mjs",
    /* #955: one canonical install config, generated from packages/mcp/package.json and rendered on README,
       the npm README, llms-install.md and both hosted /llms routes. The generated copy must be current and the
       rendered block must still name the published version, args and bins. Static, no network. */
    "gen-install-config.mjs --check",
    "check-install-config.mjs",
    "gen-lists-manifest.mjs --check",
    // #528: the origin table on /state-of-x402 is derived from the classifier rows, so a stale generated copy is red.
    "gen-origin-categories.mjs --check",
    // The Bazaar snapshot's source lives on the ops volume, so this one runs only where that volume is mounted and
    // exits 2 (not silently green) when it is not — GitHub's checkout has no /work/ops, so it stays out of ci.yml.
    "gen-bazaar-demand.mjs --check",
    // Same mount rule as the Bazaar snapshot: the research record is on the ops volume and exits 2 when absent.
    "gen-checked-sellers.mjs --check",
    "check-drainer-citations.mjs",
    "check-provenance-table.mjs",
    "check-examples.mjs",
    "check-listing-tools.mjs",
    "gen-integrations.mjs --check",
    "check-integrations-grading.mjs",
    "gen-verified-payees.mjs --check",
    "gen-build-info.mjs --check",
    "check-copy.mjs",
    // #558: same static-site guard as the fast pass; the site has no build step, so a clean
    // checkout is the only environment it needs.
    "check-intel402-site.mjs",
    // #1292: same snapshot guard as the fast pass; self-validates when the ops atlas is not mounted.
    "gen-intel402-snapshot.mjs --check",
    // #457: the kit is part of the build, so the cold run checks it too, not just the fast pass. check-brand-assets
    // also enforces the asset ledger, so a clean checkout with stale generated bytes is red here.
    "check-pass-assets.mjs",
    "check-brand-assets.mjs",
    "check-brand-commands.mjs",
    "gen-payer-alert.mjs --check",
    /* #579/#581: /lab publishes the observatory row's four supply/demand figures. A snapshot that drifts from the
       committed source row, or a row whose counted total collapses back to the naive sum, is red here. */
    "gen-market-observatory.mjs --check",
    /* #1286: the Coinbase CDP and Circle discovery indexes are captured whole, deduped by URL, joined to
       the census on host and payTo, and re-derived from the dated snapshot; the market series and the
       generated summaries must carry the same two index counts. Static, no network. */
    "check-discovery-index.mjs",
    /* #1305: the census host rows carry payee_count, payee_set and top_payee from CDP/Circle; a shared
       payee is visible; the coverage line names payees beside hosts; payoutAddressShared is not a
       payee set. Static, re-derived from the committed snapshot. */
    "gen-host-census.mjs --check",
    "check-host-census.mjs",
    /* #1752: the four hosts that quote a fresh EVM payee per 402 request are printed as `one-shot payee
       (per request)` with their sample date, never as one address a reader would take for a seller wallet;
       the list matches R624's committed classification and no wallet family is inferred. Static, no network. */
    "check-one-shot-payees.mjs",
    /* #810/R147: the published income excludes a resource that declares itself an example/template/unpayable or
       publishes the zero payTo, names every excluded host, and flags hosts above the data-derived p99
       income-per-transfer ceiling. Re-derived from the committed per-host capture; no network. */
    "check-income-validity.mjs",
    /* #691: the weekly per-chain split is append-only and every aggregate re-derives from its seller rows;
       a chain the capture cannot split stays `not measured`, and a zero there is red. Static, no network. */
    "gen-market-chain-split.mjs --check",
    "check-market-chain-split.mjs",
    /* #1951/R808: the Solana shared leg is labelled with its 7-day figure, bounded read as a lower
       bound and two host records; an EVM-only claim that omits the Solana shared wallet is red. */
    "gen-market-solana-leg.mjs --check",
    "check-market-solana-leg.mjs",
    /* #1178: the weekly shape curve is append-only, re-derives its five threshold counts from the
       stored capture, names the capture date and the excluded outlier, and the board renders five
       sparklines with `of N sellers, M clear $X per week`. Static, no network. */
    "gen-market-shape.mjs --check",
    "check-market-shape.mjs",
    /* #702: /categories publishes R63's guarded ratios, sample sizes, buyers and routes. The transcription is
       committed because R63 is a research markdown only; the ratio must re-derive from the counts on every row, and a
       category with no buyer must keep its `no identified buyer` label. Static, no network. */
    "gen-category-ranking.mjs --check",
    "check-category-ranking.mjs",
    /* #782: the on-chain measured block re-derives from its raw transfer values, and a null that
       acquired a number is red. Static, no network. */
    "gen-chain-split-measured.mjs --check",
    /* #720: per-payer concentration re-derives from the committed payer rows, a top-ten share above
       100% is red, and an unmeasured app never acquires a zero. Static, no network. */
    "gen-market-payer-concentration.mjs --check",
    /* #774: every provider record must carry a priced resource path, and the price distribution must
       re-derive from those rows — a price with no path is the defect the row was filed for. */
    "gen-provider-resources.mjs --check",
    "check-provider-resources.mjs",
    /* #1116/R323: the payee-de-duplicated price distribution re-derives beside the host-listing one, labels
       the identical-figures grouping as a proxy, and no percentile renders without its population. */
    "gen-provider-payee-groups.mjs --check",
    /* #1120/R327: the price-tier histogram carries both populations per tier and the active definition, and
       a rendered tier row that drops host listings or payee groups is red here. Static, no network. */
    "gen-price-tiers.mjs --check",
    "check-price-tiers.mjs",
    /* #964: both derived JSON endpoints serve a {source, version, readDate} block. The version is the
       sha256 of the artefact's committed bytes and the date comes from the artefact's own field, so a
       hand-typed or stale block is red here; the fetch half is the named test below, which calls each
       route handler and recomputes the hash. Static, no network. */
    "gen-derived-provenance.mjs --check",
    "check-derived-provenance.mjs",
    /* #1824: every derived-data challenge carries `paystage.provenance` with the four fields, its
       snapshotId re-derived from the committed snapshot bytes, and the readable sentence in
       `description`; the JSON Schema copies agree with the spec block. The fetch half is the named
       hosted provenance-extension test below. Static, no network. */
    "check-provenance-extension.mjs",
    /* #1863/R850: `as_of` is the one date we ask for and publish; `fetched`/`generated` stay optional
       metadata and never substitute. The new check holds the ask copy, the provenance schema and the
       intel402 ask response in step and runs the fixture where `fetched_at` alone is undated. Static. */
    "check-as-of-convention.mjs",
    /* #1118: every count key names its window (transfers7d, payers30d, income7dUsd, …) or the artefact
       records a `windowless` reason for it. A bare `transfers` beside a `transfers7d` is the mixed-window
       sum this project has already published once. Static, no network. */
    "check-window-fields.mjs",
    /* #981: the board's two figures re-derive from the loop store's snapshot and closures baseline, each with
       its own measurement date. A moved figure, a missing date, two dates collapsed into one, or a date that
       postdates its source is red; a date lagging a re-taken store is a dated measurement, as in the fast pass.
       Both sources are under /work/ops, so a runner without the mount skips with a printed reason. */
    "gen-loop-board.mjs --check",
    /* #1202: the weekly loop series separates reliability (days with a closure) from throughput
       (closures/day), carries open/available rows and the merge count beside closures, states whether
       throughput doubled and by how much, and fails when a week has no entry. Static, committed bytes. */
    "gen-loop-series.mjs --check",
    "check-loop-series.mjs",
    /* #791: the page-price classification and its refusal, in the clean checkout. */
    "gen-page-path-liveness.mjs --check",
    "check-page-path-liveness.mjs",
    /* #778/R127: the path list, the re-derived 402 and the path-based liveness, in the clean checkout. */
    "gen-provider-paths.mjs --check",
    "check-provider-paths.mjs",
    /* #1185/R348: the 404 class probed with both methods and redirects, in the clean checkout. */
    "check-dead-path-probe.mjs",
    /* #795/R137: confirmed / visited-unpriced / never-visited, last status stored, unvisited probed. */
    "gen-host-visits.mjs --check",
    "check-host-visits.mjs",
    /* #783/R129: the price is the 402's amount, the page figure is an aid, and every disagreement is
       flagged beside it. An unreadable host is named with its statuses, not priced at zero. */
    "check-challenge-price.mjs",
    /* #794: the price page lists every priced host. The population re-derives from the listings
       capture, live + not live + unchecked closes, and the R136 re-probe keeps 68 of 98. Static. */
    "gen-not-live-probe.mjs --check",
    "check-not-live-probe.mjs",
    /* #796/R138: every never-checked priced host is probed once at its listed path, the three
       coverage numbers re-derive from the per-host artefact and close to the host count, and the
       page renders all three rather than one "live" percentage. Static, no network. */
    "probe-unvisited-hosts.mjs --check",
    "check-unvisited-probe.mjs",
    /* #803/R144: the published seller count re-derives from the payee sweep's stored addresses, the
       sample size is present beside it, and a host with no readable payTo is never counted as one. */
    "sweep-payees.mjs --check",
    /* #1137: the payee-rotation count re-derives from the retained dated host sweeps, the payee
       surface prints `rotations observed: N` with the denominator and dates, and no new-payer
       correction factor exists while rotations are 0. Static, no network. */
    "gen-sweep-rotations.mjs --check",
    "check-sweep-rotations.mjs",
    /* #809/R146: the payee-level market re-derives from the #803 sweep and the dated volume capture;
       the zero address is no address, its income is in no total, and the top-two share re-derives. */
    "gen-market-payees.mjs --check",
    /* #1798/R728: payoutAddressShared is derived from the provider report's actual payout address set, a
       shared payee set is counted once in income (keyed by the set, not a single payTo), and the report's
       incomeOnBase.days ride beside the income. Static, no network. */
    "gen-provider-payouts.mjs --check",
    "check-provider-payouts.mjs",
    /* #942: the catalogue payee view re-derives from the committed 2026-12-05 supply capture: the
       distinct-payee count, the row-based concentration cuts and the multi-host cohort, with the
       atomic-unit limit stated rather than divided by 1e6 into an invented dollar total. */
    "gen-payee-view.mjs --check",
    /* #813/R148: income is the payee's total repeated per host. The payee income total re-derives from
       the inputs, a multi-host payee contributes once, no earnings surface prints a per-host figure
       without the repeat warning, and no income-per-call figure is published. Static, no network. */
    "check-income-per-payee.mjs",
    /* #1792: income is USDC inflow, not x402 revenue. Every earnings surface carries the caveat, the
       definition says the field includes non-x402 receipts, and every band row carries a per-transfer
       average with its advertised price. Static, no network. */
    "gen-market-inflow-band.mjs --check",
    "check-inflow-caveat.mjs",
    /* #1557/R452: the payee-market paid/tail split re-derives from R452's research artefact and
       renders with both capture dates (sweep 2026-12-14, volume 2026-12-16), its chain scope and the
       unread chains; the zero-field label is "no Base-USDC receipt in the observatory's 7-day field".
       Static, no network. */
    "gen-market-payee-split.mjs --check",
    "check-market-payee-split.mjs",
    /* #1830/R788: the payee set is shown from both sources (the 402 challenge's payTo per network
       and the observatory report's payoutAddresses) with the difference flagged (moonbeam 6 report-only
       at R792 sizes, vapinetwork 2, surplusintelligence 1 unconfirmed), the payee labelled a treasury
       (R57/R262) and the x402-share caveat (R777). Static, no network. */
    "gen-market-payee-source-sets.mjs --check",
    "check-market-payee-source-sets.mjs",
    /* #775/R124 + #776/R125: R125 showed cheapestUsd moves while checkedAt/uptime72h/live do not, so
       a price is dated by its capture and checkedAt stays a record date. The movement table must
       re-derive, the page must stamp every price with its capture date, and a published sentence may
       not use uptime72h or live without 2026-11-20 or our own probe. Static, no network. */
    "gen-observatory-movement.mjs --check",
    "check-observatory-freshness.mjs",
    /* #1912/R819: the observatory live flag is the last check, not a predictor. The market table and
       category rows must age it with liveFlag(), mark a check older than 7 days "stale check", and
       never print the flag alone; uptime72h stays unpublished. Static, no network. */
    "check-liveness-check-age.mjs",
    "check-mocks-index.mjs",
    "check-soak-mesh.mjs",
    /* #498: every census figure on /state-of-x402 and /lab is re-derived from the raw rows, including the even-length
       median rule (3,140 + 3,144 = 3,142). The committed fixture makes it a clean-checkout check, not an ops-volume one. */
    "derive-census.mjs",
    /* #1063: the registry manifest and its percentage are the same check in the full pass. */
    "gen-registry-census.mjs --check",
    "check-issue-figures.mjs",
    "check-doc-links.mjs",
    "check-count-claims.mjs",
    "check-network-claims.mjs",
    "check-repo-depth.mjs",
    "check-manifests.mjs",
    "check-changelog.mjs",
    "check-version-parity.mjs",
    "check-client-id.mjs",
    "check-env-vars.mjs",
    "check-route-styles.mjs",
    /* #1139: docs/plan/admin-table-guide.md §4 as a guard, same as the fast pass. */
    "check-admin-tables.mjs",
    /* #1211: the admin merge-health guard, same as the fast pass. */
    "check-admin-merge-health.mjs",
    "check-route-docs.mjs",
    /* The release list must name only packages that exist on npm: a missing one cannot be skipped by the publish step, and
       it takes every later package down with it in dependency order. */
    "check-release-list.mjs",
    "check-openapi-parity.mjs",
    "check-directory.mjs",
    /* #490: the pricing page's "has anyone paid us" sentence must be the committed classifier snapshot, every transfer
       must be classified against the published list, and the last-external date must be derived, not typed. */
    "check-payments-incoming.mjs",
    /* #553: 402board may not hold a settlement literal, must read through one Supabase helper, must render the empty
       board as a sentence and the unreadable board as unavailable, and must keep `no settlement attributed` a fact
       about the index rather than a verdict on the seller. */
    "check-board.mjs",
    /* #638: the last-hour RPC feed must keep its join local (no per-address query),
       import the watched fixture rather than the ops tree, and label a cold window
       "replay, not live". Source shape + committed fixtures only; no network. */
    "check-settlements-feed.mjs",
    /* #profile-publish: the published profile must equal the generated one — a stale status page is the failure that matters. */
    "check-published-profile.mjs",
    /* #board-traceable: a number in board copy comes from the artefact, or the sentence invents it. */
    "check-board-numbers.mjs",
    /* #1949/R807: the shared seller row and its overlap label, sourced from the dated R807 record. Static. */
    "check-shared-payee-overlap.mjs",
    /* #1271: the board's stock/equity/RWA category re-derives its 16 hosts, two volumes and capture date from the committed artefact. */
    "gen-board-categories.mjs --check",
    /* #1289: the host's own published route count sits beside the census endpoint count, as a floor when the
       spec read is truncated; the method page states what endpoints counts. Offline, committed bytes only. */
    "check-published-routes.mjs",
    /* #1299: the board's coverage line names each source with its count and date, links it, keeps the
       census/union arithmetic consistent, attributes x402-list.com CC BY 4.0 and calls the union of
       the sources we fetch — never the market. Static, no network. */
    "check-host-coverage.mjs",
    /* #690: every published market figure names the networks it covers, the aggregate is never
       called the Base market, and the split says when it is not derivable. Static, no network. */
    "check-network-coverage.mjs",
    /* #1801/R730: an income count for a multi-chain payee set is labelled across the shared payee
       set (N chains), never Base, and a report count 10x the Base count refuses the Base label. */
    "check-income-scope.mjs",
    /* #1101: the figures register re-derives from the pages' data files, and no label may name two
       definitions. Every published figure carries a data-figure id on its surface. Static, no network. */
    "gen-figure-register.mjs --check",
    "check-figure-labels.mjs",
    /* #1103: every registered column carries a unitId per row; a column with two units fails unless it is
       incomparable and each row renders its unit. /compare/prices is audited by the same rule. Offline. */
    "check-figure-units.mjs",
    /* #562: 402board.com is a site now — pages, real nav, the /list promise, brand files and four machine files, all
       agreeing with one inventory. Static source only, no network, so both passes check the same bytes. */
    "check-board-site.mjs",
    /* #1352/#1375: the payer view names the delegate and key count; frames is keyCount 0 (root key only);
       the keyCount 1 fixture pins type+expiry; extra keys carry no safety verdict. Static, no network. */
    "check-payer-type.mjs",
    /* #1293: the MCP x402 superset is readable across all four source artifacts, complete and published on 402board. */
    "check-mcp-x402-superset.mjs",
    /* #1163: the committed refund-term snapshot must still match the directory population and its own counts. */
    "gen-refund-terms.mjs --check",
    /* #1379: a root-404 host is live only when a discovery resource answered 402; the fixture, snapshot and page re-derive. */
    "check-host-state.mjs",
    "check-payee-quiet.mjs",
    "check-outage-class.mjs",
    /* #1351: a seller's product count and host count are two units and two dated lists — gateway paths are
       paths, products with no dedicated host are not hosts, and an "N APIs" vs "M hosts" comparison names its units. */
    "check-fleet-sellers.mjs",
    /* #1336: x402helper's manifest is app-scoped prefixes, never hosts — duplicate route sets flagged,
       routes carry `x402helper app <prefix>` and `origin unverified`, and no prefix is a census/listing host. */
    "check-x402helper-apps.mjs",
    /* #1298: the x402-list.com daily capture carries the CC BY 4.0 attribution, every host's source
       includes x402-list, the outside-census diff re-derives from the dated snapshot and the census
       host list, and the status stays x402-list.com's own field. Static, no network. */
    "check-x402-list.mjs",
    /* #1326: the atlas reads x-payment-info and keeps the 402 challenge as the authority; the snapshot, the
       document-vs-challenge rows, disagreements and asset-decimal conversion are static checks. */
    "gen-atlas-route-prices.mjs --check",
    "check-atlas-route-prices.mjs",
    "check-alpha-manifest.mjs",
    /* #732: the first-product manifest publishes a statute's amount and window, so every threshold must
       carry its state, citation, URL and read date and its quote must still contain the number. The shape
       must require evidence of sending, and the compliance boundary may not weaken. Offline. */
    "check-notice-manifest.mjs",
    /* #687: the Socrata snapshot series — every committed snapshot re-hashed, the baseline's diff
       proved empty, a computed diff recomputed from its two files, and the page projection matched
       to the manifest. Offline; no network. */
    "check-socrata-snapshots.mjs",
    /* #1265: the written licence allowlist is the one corpus admission rule — a source per id, and
       SEE_TERMS_OF_USE plus an absent licence field refused as "licence not stated". Offline; no terms
       page is fetched. */
    "check-licence-allowlist.mjs",
    /* #669: the served records, projection and diffs must re-derive byte-identically from the raw
       snapshots; every record carries its snapshot_id and an existing path is never overwritten. */
    "check-etl-contract.mjs",
    /* #723: the municipal scan artefact must re-derive, and its unpinned control must show
       more than one jurisdiction. Offline; the fast pass runs the same guard. */
    "check-municipal-socrata.mjs",
    /* #1263: wave one of the mint402 corpus — field-only licence admission, shapes, parse, columns,
       PII verdicts and endpoint answers; offline, same guard as the fast pass. */
    "check-mint402-corpus.mjs",
    /* #724: the product naming rule, reusing #723's classification; offline, same guard as the fast pass. */
    "check-dataset-names.mjs",
    "check-unit-economics.mjs",
    "check-relative-imports.mjs",
    /* #1057: /lab's tile percentage comes from summary.ratio or a labelled headline fallback, never a raw parse; a
       mismatch renders "mismatch" and a non-ratio "no ratio". Static, offline, and it loads the page's own module. */
    "check-lab-ratio.mjs",
    "check-migrations-private.mjs",
    "check-tests-read-tracked.mjs",
    "check-workspace-pins.mjs",
    "check-workflows.mjs",
    "check-script-bins.mjs",
    "check-hosted-deps.mjs",
    "check-i18n-discovery.mjs",
    "check-titles.mjs",
    "check-fail-closed.mjs",
    "check-client-env.mjs",
    "check-deps-budget.mjs",
    "check-pypi-package.mjs",
    /* #1321: the daily x402helper line — one per UTC date and a consistent first-appearance record. */
    "check-x402helper-discovery.mjs --check",
    /* #1991: deploy-console must check the encoded sourcemap budget after the build and before the
       deploy, or a 60 MiB overflow is a red deploy on main instead of a red check. Static, no build. */
    "check-console-sourcemap-budget.mjs --wiring",
    /* #1339: deploy-console's MANIFEST_KEY step must survive the latest version not being deployed
       (versions secret put, then deploy that version), or the next deploy wedges like 2026-12-15. */
    "check-manifest-key-step.mjs",
  ];
  const { deterministic: coldDeterministicChecks, external: coldLiveChecks } = partitionChecks(coldCheckEntries, { root: worktree });
  for (const check of coldDeterministicChecks) {
    const [script, ...scriptArgs] = check.split(" ");
    if (!existsSync(join(worktree, "scripts", script))) continue;
    run(check, "node", [join("scripts", script), ...scriptArgs], worktree);
  }
  if (coldLiveChecks.length > 0) {
    console.log("ci-local: live-only probes (monitoring, advisory — not part of the deterministic gate)");
    for (const check of coldLiveChecks) {
      const [script, ...scriptArgs] = check.split(" ");
      if (!existsSync(join(worktree, "scripts", script))) continue;
      await runExternal(check, "node", [join("scripts", script), ...scriptArgs], worktree, externalOutcomes);
    }
  }

  /* #2098: every check from the shared machine-readable list that applies to this change, in the
     clean checkout as well — including root/hosted/console typechecks, console build, OpenNext and
     sourcemap budget. Legacy build/test steps above are deduped by signature so nothing expensive runs twice. */
  process.env.EXPECT_BUILT_DIST = "1";
  process.env.EXPECT_BUILT_HTML = "1";
  await runSharedChecks(worktree, (_check, result) => {
    failed = true;
    if (result.signal === "SIGKILL") killed = true;
  }, externalOutcomes);

  // Live-only probe: needs Base's RPC; retried then advisory, never sets `failed`.

  if (existsSync(join(worktree, "scripts/check-facilitator-gas.mjs"))) {
    await runExternal(
      "check-facilitator-gas",
      "node",
      [join(worktree, "scripts", "check-facilitator-gas.mjs")],
      worktree,
      externalOutcomes,
    );
  }
} catch (error) {
  failed = true;
  console.error(`ci-local: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  try {
    git(["worktree", "remove", "--force", worktree]);
  } catch {
    rmSync(worktree, { recursive: true, force: true });
  }
}

if (externalOutcomes.length > 0) {
  console.log(`\n${formatExternalSummary(externalOutcomes, EXTERNAL_LEDGER_DISPLAY)}`);
}
if (failed) {
  console.error("\nci-local: CI would fail on this commit. Fix it here, or push with --no-verify and say why.");
  process.exit(1);
}
const coldAdvisories = summarizeExternalOutcomes(externalOutcomes).advisory;
if (coldAdvisories > 0) {
  console.log(`\nci-local: deterministic clean install, build, tests and checks all pass; ${coldAdvisories} external-service check(s) advisory (not gated) — see ${EXTERNAL_LEDGER_DISPLAY}.`);
} else {
  console.log("\nci-local: clean install, build, tests and checks all pass — CI should go green.");
}
process.exit(0);

/**
 * Pre-push check policy: deterministic checks gate, external-service checks advise (#2109).
 *
 * **Why this split.** The paystage pre-push gate runs a clean-checkout `ci-local` pass that includes
 * live checks (`check-faucet-live`, `check-discovery-surface`, the deployed-API probes, the npm
 * registry checks). On 2026-12-27 a gate run on #2098 failed `check-faucet-live.mjs` (upstream RPC
 * 502) and `check-discovery-surface.mjs` (a host deploy), while a manual rerun of the discovery
 * check answered 200: no commit caused either red. A gate that fails on someone else's outage gets
 * bypassed with `--no-verify`, and then it protects nothing.
 *
 * The split is deliberately narrow:
 *
 *   - **deterministic** checks are local, byte-derived or fixture-backed. A failure is the commit's
 *     and still blocks the gate, with no retry. This is every check whose result cannot change
 *     without a code change, and every check GitHub runs strictly stays strict on GitHub.
 *   - **external-service** checks depend on live hosts or a third party (a deployed PayStage host,
 *     Base's RPC / faucet, npm, shields.io, a listed seller host). They are retried a bounded
 *     number of times and, if they still fail, reported as **advisory** rather than a gate failure.
 *     Every outcome is printed and appended to a monitoring ledger (`docs/state/pre-push-external.jsonl`
 *     by default) so repeated outages or a genuinely dead surface stay visible.
 *
 * `check-registry-namespace.mjs` is not listed: its network comparison already degrades to a printed
 * SKIPPED and exits 0 on an unreadable registry, so a third-party outage already cannot fail the
 * gate, while a real namespace drift is still deterministic and blocks.
 *
 *   node --test scripts/pre-push-gate.test.mjs
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Total attempts for an external-service check (initial try + bounded retries). */
export const EXTERNAL_SERVICE_ATTEMPTS = 3;
/** Wait before retry N is N x this, so the whole retry window is bounded and short. */
export const EXTERNAL_SERVICE_RETRY_DELAY_MS = 1_500;
/** Per-attempt timeout for an external-service check; a hung host cannot stall the gate forever. */
export const EXTERNAL_SERVICE_TIMEOUT_MS = 240_000;
/** Hard ceiling so an env/config mistake cannot turn retries into an unbounded loop. */
export const EXTERNAL_SERVICE_MAX_ATTEMPTS = 5;
export const EXTERNAL_LEDGER_REL = "docs/state/pre-push-external.jsonl";

/**
 * Checks whose whole purpose is to talk to a live host or a third party. These are advisory in the
 * pre-push gate; the GitHub workflow that runs them is unchanged and still strict.
 */
export const EXTERNAL_SERVICE_CHECK_REASONS = Object.freeze({
  "check-faucet-live.mjs": "runs the documented faucet curl against a live faucet/Base Sepolia RPC",
  "check-discovery-surface.mjs": "fetches seven discovery files from both live PayStage hosts",
  "check-sanctions-live.mjs": "calls the deployed api.paystage.xyz evaluator",
  "check-receipt-live.mjs": "takes and verifies a receipt from the deployed api.paystage.xyz",
  "check-mcp-live.mjs": "lists tools from the deployed api.paystage.xyz/mcp",
  "check-badges.mjs": "fetches live badge images from shields.io/GitHub",
  "check-published-links.mjs": "queries registry.npmjs.org for every documented npm link",
  "check-private-published.mjs": "queries registry.npmjs.org for private manifest names",
  "check-tarballs.mjs": "queries registry.npmjs.org and tarball URLs",
  "check-release-list.mjs": "queries registry.npmjs.org for every release-list package",
  "check-facilitator-gas.mjs": "reads the gas wallet balance from Base's RPC",
});

/** Checks that only become external-service checks when a live/network flag is present. */
export const EXTERNAL_SERVICE_FLAG_CHECKS = Object.freeze([
  { script: "check-agent-tool-parity.mjs", flag: "--live", reason: "reads the live agent surfaces from paystage.xyz" },
  { script: "check-agent-discovery.mjs", flag: "--live", reason: "reads the live .well-known files from both hosts" },
  { script: "check-mcp-x402-superset.mjs", flag: "--live", reason: "re-fetches the live MCP registry and discovery indexes" },
  { script: "check-x402helper-apps.mjs", flag: "--live", reason: "fetches the live x402helper manifest" },
  { script: "check-copy.mjs", flag: "--network", reason: "resolves external links over the network" },
  { script: "check-canary-badge.mjs", flag: "--network", reason: "fetches the served canary JSON from GitHub raw" },
  { script: "check-unclaimed-fanout.mjs", flag: "--fetch", reason: "re-fetches the two cited pricing/population sources" },
]);

export const EXTERNAL_SERVICE_CHECK_NAMES = Object.freeze([
  ...Object.keys(EXTERNAL_SERVICE_CHECK_REASONS),
  ...EXTERNAL_SERVICE_FLAG_CHECKS.map((rule) => `${rule.script} ${rule.flag}`),
  "bin/check-seller-index.mjs",
]);

/** Split a ci-local list entry (`"script.mjs --flag value"`) into its script and arguments. */
function commandParts(check) {
  if (typeof check === "string") return check.trim().split(/\s+/).filter(Boolean);
  if (Array.isArray(check)) return check.map(String);
  if (check && typeof check === "object") {
    const script = check.script ?? check.command ?? "";
    return [String(script), ...(check.args ?? []).map(String)];
  }
  return [];
}

function scriptBasename(script) {
  return String(script ?? "").replace(/^\.\//, "").split("/").pop() ?? "";
}

/**
 * Why a check is an external-service check, or `null` when it is deterministic.
 * Accepts a ci-local entry string, an argv array, or a descriptor object.
 */
export function externalServiceReason(check) {
  if (check && typeof check === "object" && !Array.isArray(check)) {
    if (check.kind === "external-service") return check.reason ?? "declared external-service check";
    if (check.kind === "deterministic") return null;
  }
  const parts = commandParts(check);
  if (parts.length === 0) return null;
  const basename = scriptBasename(parts[0]);
  const args = parts.slice(1);
  if (basename === "check-seller-index.mjs") {
    // `--no-probe` is the offline schema/freshness guard; `--probe <file>` uses a committed fixture.
    if (args.includes("--no-probe") || args.includes("--probe")) return null;
    return "live 402 probe over listed seller hosts";
  }
  const always = EXTERNAL_SERVICE_CHECK_REASONS[basename];
  if (always) return always;
  const rule = EXTERNAL_SERVICE_FLAG_CHECKS.find((candidate) => candidate.script === basename && args.includes(candidate.flag));
  return rule ? rule.reason : null;
}

export function isExternalServiceCheck(check) {
  return externalServiceReason(check) !== null;
}

/** Partition ci-local's check list into the strict set and the advisory/retried set. */
export function partitionChecks(checks = []) {
  const deterministic = [];
  const external = [];
  for (const check of checks) {
    if (isExternalServiceCheck(check)) external.push(check);
    else deterministic.push(check);
  }
  return { deterministic, external };
}

/** The default monitoring ledger path, relative to the repository/worktree root. */
export function externalLedgerPath(root) {
  return join(root, EXTERNAL_LEDGER_REL);
}

function lastMessage(error) {
  if (!error) return "failed";
  if (error.code) return `spawn ${error.code}`;
  return String(error.message ?? error).split("\n")[0].slice(0, 160);
}

/**
 * Run one external-service check with bounded retries and monitoring.
 *
 * Never throws for a check failure: a failure after the retry bound is an advisory outcome
 * (`ok: false, advisory: true, outcome: "advisory"`), not a gate failure. Every outcome is appended
 * to `ledgerPath` when supplied; a ledger write failure is reported on the outcome and log but does
 * not itself fail the gate.
 */
export async function runExternalCheck({
  label,
  command = "node",
  args = [],
  cwd = process.cwd(),
  attempts = EXTERNAL_SERVICE_ATTEMPTS,
  delayMs = EXTERNAL_SERVICE_RETRY_DELAY_MS,
  timeoutMs = EXTERNAL_SERVICE_TIMEOUT_MS,
  ledgerPath = null,
  fallbackLedgerPath = null,
  sha = null,
  env = process.env,
  log = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => new Date().toISOString(),
} = {}) {
  const checkLabel = label ?? [command, ...args].join(" ");
  const numericAttempts = Number.isFinite(Number(attempts)) ? Math.floor(Number(attempts)) : EXTERNAL_SERVICE_ATTEMPTS;
  const maxAttempts = Math.max(1, Math.min(numericAttempts, EXTERNAL_SERVICE_MAX_ATTEMPTS));
  const started = Date.now();
  let attempt = 0;
  let last = null;

  for (attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const attemptStarted = Date.now();
    const result = spawnSync(command, args.map(String), {
      cwd,
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: 20 * 1024 * 1024,
      env,
    });
    const durationMs = Date.now() - attemptStarted;
    const status = typeof result.status === "number" ? result.status : null;
    const signal = result.signal ?? null;
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    const ok = status === 0 && !signal && !result.error;
    last = { attempt, status, signal, output, error: result.error, durationMs, ok };
    if (ok) break;
    const why = result.error ? lastMessage(result.error) : signal ? `signal ${signal}` : `exit ${status}`;
    if (attempt < maxAttempts) {
      const wait = Math.max(0, Number(delayMs) || 0) * attempt;
      log(`  retry  ${checkLabel} — attempt ${attempt}/${maxAttempts} failed (${why}); retrying in ${wait}ms`);
      if (wait > 0) await sleep(wait);
    }
  }

  const outputLines = last.output.split("\n").map((line) => line.trimEnd()).filter(Boolean);
  const lastLine = outputLines.slice(-1)[0] ?? "";
  let outcome;
  let reason = "";
  if (last.ok) {
    outcome = last.attempt > 1 ? "retried-ok" : "ok";
    const seconds = ((Date.now() - started) / 1000).toFixed(outcome === "ok" ? 0 : 1);
    log(
      outcome === "retried-ok"
        ? `  ok    ${checkLabel} (recovered on attempt ${last.attempt}/${maxAttempts}, ${seconds}s)`
        : `  ok    ${checkLabel} (${seconds}s)`,
    );
    if (outcome === "retried-ok" && lastLine) log(`        ${lastLine.slice(0, 200)}`);
  } else {
    outcome = "advisory";
    const why = last.error ? lastMessage(last.error) : last.signal ? `signal ${last.signal}` : `exit ${last.status}`;
    reason = `${why} after ${last.attempt}/${maxAttempts} attempt(s)${lastLine ? `: ${lastLine.slice(0, 160)}` : ""}`;
    log(`  advisory ${checkLabel} — external-service check failed (${reason}); not a gate`);
    for (const line of outputLines.slice(-4)) log(`        ${line.slice(0, 200)}`);
  }

  const record = {
    at: now(),
    sha: sha ?? null,
    label: checkLabel,
    check: checkLabel,
    kind: "external-service",
    outcome,
    attempts: last.attempt,
    maxAttempts,
    exitCode: last.status,
    signal: last.signal ?? null,
    durationMs: Date.now() - started,
    reason,
  };
  let ledgerError = null;
  let ledgerWrittenTo = null;
  const appendLedger = (path) => {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(record)}\n`);
    return path;
  };
  if (ledgerPath) {
    try {
      ledgerWrittenTo = appendLedger(ledgerPath);
    } catch (error) {
      ledgerError = lastMessage(error);
      if (fallbackLedgerPath && fallbackLedgerPath !== ledgerPath) {
        try {
          ledgerWrittenTo = appendLedger(fallbackLedgerPath);
          log(`  monitor ${checkLabel} — primary ledger unavailable (${ledgerError}); wrote to ${fallbackLedgerPath}`);
          ledgerError = null;
        } catch (fallbackError) {
          ledgerError = lastMessage(fallbackError);
        }
      }
      if (ledgerError) log(`  monitor ${checkLabel} — ledger not written: ${ledgerError}`);
    }
  }
  return {
    ...record,
    ok: outcome !== "advisory",
    advisory: outcome === "advisory",
    ledgerError,
    ledgerWrittenTo,
  };
}

/**
 * Run one deterministic check, strictly and once. Exported for the fixture gate below; ci-local keeps
 * its own `run`/`runFast` for the clean-checkout details (SIGKILL classification, builds and suites).
 */
export function runDeterministicCheck({
  label,
  command = "node",
  args = [],
  cwd = process.cwd(),
  timeoutMs = 900_000,
  env = process.env,
  log = () => {},
  errorLog = log,
} = {}) {
  const checkLabel = label ?? [command, ...args].join(" ");
  const started = Date.now();
  const result = spawnSync(command, args.map(String), {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
    env,
  });
  const status = typeof result.status === "number" ? result.status : null;
  const signal = result.signal ?? null;
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  const ok = status === 0 && !signal && !result.error;
  const durationMs = Date.now() - started;
  if (ok) {
    log(`  ok    ${checkLabel} (${(durationMs / 1000).toFixed(0)}s)`);
  } else {
    const why = result.error ? lastMessage(result.error) : signal ? `signal ${signal}` : `exit ${status}`;
    errorLog(`  FAIL  ${checkLabel}`);
    errorLog(`        ${why}`);
    for (const line of output.split("\n").slice(-10)) errorLog(`        ${line}`);
  }
  return {
    label: checkLabel,
    kind: "deterministic",
    ok,
    outcome: ok ? "ok" : "fail",
    attempts: 1,
    maxAttempts: 1,
    exitCode: status,
    signal,
    durationMs,
    reason: ok ? "" : (result.error ? lastMessage(result.error) : signal ? `signal ${signal}` : `exit ${status}`),
  };
}

/**
 * The gate's one verdict rule: only a deterministic failure blocks; an external-service advisory is
 * visible but never makes `ok` false.
 */
export function gateDecision(outcomes = [], { log = () => {} } = {}) {
  const deterministicFailures = outcomes.filter((o) => o.kind === "deterministic" && !o.ok);
  const externalAdvisories = outcomes.filter((o) => o.kind === "external-service" && !o.ok);
  const externalRetried = outcomes.filter((o) => o.kind === "external-service" && o.outcome === "retried-ok");
  const summary = summarizeExternalOutcomes(outcomes.filter((o) => o.kind === "external-service"));
  if (deterministicFailures.length > 0) {
    log(`gate: BLOCKED by ${deterministicFailures.length} deterministic check(s): ${deterministicFailures.map((o) => o.label).join(", ")}`);
  }
  if (outcomes.some((o) => o.kind === "external-service")) {
    const parts = [`${summary.ok} ok`];
    if (summary.retriedOk) parts.push(`${summary.retriedOk} recovered after retry`);
    parts.push(`${summary.advisory} advisory (not gated)`);
    log(`gate: external-service checks — ${parts.join(", ")}`);
  }
  return {
    ok: deterministicFailures.length === 0,
    deterministicFailures: deterministicFailures.map((o) => o.label),
    externalAdvisories: externalAdvisories.map((o) => o.label),
    externalRetried: externalRetried.map((o) => o.label),
    externalSummary: summary,
  };
}

/** Run a list of deterministic and external-service checks through the gate policy (used by the fixture). */
export async function runPrePushGate({
  checks = [],
  cwd = process.cwd(),
  ledgerPath = null,
  fallbackLedgerPath = null,
  sha = null,
  env = process.env,
  log = () => {},
  errorLog = log,
  externalAttempts = EXTERNAL_SERVICE_ATTEMPTS,
  externalDelayMs = EXTERNAL_SERVICE_RETRY_DELAY_MS,
  externalTimeoutMs = EXTERNAL_SERVICE_TIMEOUT_MS,
  deterministicTimeoutMs = 900_000,
  sleep,
} = {}) {
  const outcomes = [];
  for (const check of checks) {
    const parts = commandParts(check);
    const label = typeof check === "string"
      ? check
      : check?.label ?? parts.join(" ");
    let command = "node";
    let args = parts;
    if (Array.isArray(check)) {
      command = String(check[0]);
      args = check.slice(1).map(String);
    } else if (check && typeof check === "object") {
      command = String(check.command ?? check.script ?? "node");
      args = (check.args ?? []).map(String);
    }
    const checkCwd = (check && typeof check === "object" && !Array.isArray(check) && check.cwd) || cwd;
    const checkEnv = (check && typeof check === "object" && !Array.isArray(check) && check.env) || env;
    if (isExternalServiceCheck(check)) {
      outcomes.push(await runExternalCheck({
        label,
        command,
        args,
        cwd: checkCwd,
        attempts: externalAttempts,
        delayMs: externalDelayMs,
        timeoutMs: externalTimeoutMs,
        ledgerPath,
        fallbackLedgerPath,
        sha,
        env: checkEnv,
        log,
        ...(sleep ? { sleep } : {}),
      }));
    } else {
      outcomes.push(runDeterministicCheck({
        label,
        command,
        args,
        cwd: checkCwd,
        timeoutMs: deterministicTimeoutMs,
        env: checkEnv,
        log,
        errorLog,
      }));
    }
  }
  return { ...gateDecision(outcomes, { log }), outcomes };
}

export function summarizeExternalOutcomes(outcomes = []) {
  const summary = { total: outcomes.length, ok: 0, retriedOk: 0, advisory: 0 };
  for (const outcome of outcomes) {
    if (outcome.outcome === "ok") summary.ok += 1;
    else if (outcome.outcome === "retried-ok") summary.retriedOk += 1;
    else if (outcome.outcome === "advisory") summary.advisory += 1;
  }
  return summary;
}

/** One visible line for the gate's output, naming the ledger a reader can inspect. */
export function formatExternalSummary(outcomes = [], ledgerPath = null) {
  const summary = summarizeExternalOutcomes(outcomes);
  const parts = [`${summary.ok} ok`];
  if (summary.retriedOk) parts.push(`${summary.retriedOk} recovered after retry`);
  parts.push(`${summary.advisory} advisory (not gated)`);
  return `ci-local: external-service checks — ${parts.join(", ")}${ledgerPath ? ` · ledger ${ledgerPath}` : ""}`;
}

/** Read a monitoring ledger, keeping malformed lines visible instead of dropping them. */
export function readExternalLedger(ledgerPath) {
  if (!ledgerPath || !existsSync(ledgerPath)) return [];
  return readFileSync(ledgerPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return { ...JSON.parse(line), malformed: false };
      } catch {
        return { malformed: true, raw: line };
      }
    });
}

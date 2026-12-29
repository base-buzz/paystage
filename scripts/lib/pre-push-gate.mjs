/**
 * Pre-push check policy: GitHub-required checks block; live-only probes advise (#2109, #2113).
 *
 * **The rule (written here because this is the file the gate reads).**
 *
 *   Every check that a GitHub push-triggered workflow requires MUST block the local pre-push gate
 *   when it fails, even when it reads a live host. Only a live-only probe that no push-triggered
 *   workflow runs may be advisory monitoring.
 *
 * #2109 split deterministic checks from external-service checks so an RPC 502 or a host deploy
 * would not fail a commit that could not have caused it. The first cut put whole checks in the
 * advisory set even when `ci.yml` required them (`check-copy.mjs --network`,
 * `check-published-links.mjs`, `check-private-published.mjs`, `bin/check-seller-index.mjs`), so the
 * local gate could pass a commit GitHub push CI would reject. #2113 restores those checks to
 * blocking and makes the boundary mechanical: `githubRequiredChecks()` reads every
 * `.github/workflows/*.yml` with a `push` trigger and marks every script it runs as required, and
 * `externalServiceReason()` refuses to classify a required script as advisory.
 *
 * The split is now:
 *
 *   - **deterministic / GitHub-required** checks sit in the gate and never retry. That includes all
 *     offline checks and any check a push-triggered GitHub workflow runs strictly — including the
 *     npm/seller-index checks above. A failure is the commit's and blocks.
 *   - **live-only probes** (a deployed PayStage host, Base's RPC / faucet, shields.io, a listed
 *     seller host) that no push-triggered workflow runs are retried a bounded number of times and,
 *     if they still fail, reported as **advisory** from a separate monitoring phase. Every outcome
 *     is printed and appended to `docs/state/pre-push-external.jsonl` so outages stay visible.
 *
 * `check-copy.mjs --network` is deterministic: its network half only warns, and its exit code is
 * copy drift (stale version / dead local link), which `ci.yml` requires to fail the build.
 * `check-registry-namespace.mjs` is not listed: an unreadable registry already degrades to a printed
 * SKIPPED and exits 0, while real namespace drift still blocks.
 *
 *   node --test scripts/pre-push-gate.test.mjs
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The one rule the gate reads, stated once and asserted by the fixture test. */
export const PRE_PUSH_GATE_RULE =
  "Every check that a GitHub push-triggered workflow requires MUST block the local pre-push gate when it fails, even when it reads a live host; only a live-only probe that no push-triggered workflow runs may be advisory monitoring.";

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
 * Checks whose whole purpose is to talk to a live host or a third party. They are advisory in the
 * local monitoring phase ONLY when no GitHub push-triggered workflow requires them; the rule above
 * promotes any required script to blocking. Kept as a live-dependency catalogue so removing a
 * script from a GitHub workflow (and moving it to monitoring) makes it advisory again automatically.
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
  "mcp-registry-playback.mjs": "reads the live MCP registry entry and the hosted api.paystage.xyz/mcp endpoint",
  "mcp-handshake.mjs": "runs npx against the published @paystage/mcp package from npm",
  "check-registry-namespace.mjs": "queries registry.modelcontextprotocol.io for the published namespace",
  "check-registry-remotes.mjs": "queries registry.modelcontextprotocol.io for the published remotes",
  "check-mcp-manifest-parity.mjs": "reads the published @paystage/mcp version and tarball from npm",
  "starter/check.mjs": "calls the live api.paystage.xyz MCP and evaluate endpoints",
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

/** Strip YAML full-line comments before looking at a workflow's triggers or run commands. */
function stripCommentLines(text) {
  return text.split(/\r?\n/).map((line) => (/^\s*#/.test(line) ? "" : line));
}

/** True when a workflow file declares a `push` trigger (branch or tag). */
export function workflowTriggersOnPush(text) {
  const lines = stripCommentLines(text);
  const onIndex = lines.findIndex((line) => /^on\s*:/.test(line));
  if (onIndex === -1) return false;
  const inline = lines[onIndex].replace(/^on\s*:\s*/, "").trim();
  if (inline) return /(?:^|[\s,\[{"'])push(?:$|[\s,\]}"'])/.test(inline);
  for (let i = onIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (/^\S/.test(line)) break; // next top-level YAML key
    if (/^\s+(?:-\s+)?push\s*(?::|$)/.test(line)) return true;
  }
  return false;
}

/** Extract the shell commands of every `run:` step (inline and block scalars). */
function workflowRunCommands(text) {
  const lines = text.split(/\r?\n/);
  const commands = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (!match) continue;
    const indent = match[1].length;
    const value = match[2].replace(/\s+#.*$/, "").trim();
    if (value && !/^[|>][+-]?\d*$/.test(value)) {
      commands.push(value);
      continue;
    }
    const body = [];
    let j = i + 1;
    for (; j < lines.length; j += 1) {
      const line = lines[j];
      if (!line.trim()) {
        body.push("");
        continue;
      }
      if (line.match(/^\s*/)[0].length <= indent) break;
      body.push(line);
    }
    commands.push(body.join("\n"));
    i = j - 1;
  }
  return commands;
}

/** Script paths (`scripts/`, `bin/`, `apps/<app>/scripts/`) referenced by a shell command block. */
function scriptsInRunCommands(text) {
  const uncommented = stripCommentLines(text).join("\n");
  const out = [];
  const re = /(?:^|[\s"'(:=])((?:scripts|bin|apps\/[A-Za-z0-9_.-]+\/scripts)\/[A-Za-z0-9_.\/-]+\.mjs)\b/g;
  let match;
  while ((match = re.exec(uncommented))) out.push(match[1]);
  return out;
}

const GITHUB_REQUIRED_CACHE = new Map();

/**
 * #2098: a push-triggered workflow may delegate its checks to `scripts/run-ci-checks.mjs` and the
 * shared `ci/checks.json`. Expand those invocations so the #2113 rule sees the same required
 * scripts that GitHub actually runs, not just the runner filename. Non-gating entries
 * (`allowFailure` / `allowExit2`) are not required to block and stay deterministic anyway.
 */
function sharedManifestRequiredScripts(root, workflowFile, commands) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(root, "ci", "checks.json"), "utf8"));
  } catch {
    return [];
  }
  const byId = new Map((manifest?.checks ?? []).map((check) => [check.id, check]));
  const out = [];
  for (const command of commands) {
    for (const match of String(command).matchAll(/(?:^|\s)node\s+(?:\.\/)?scripts\/run-ci-checks\.mjs(?:\s+([^\n;]*))?/g)) {
      const args = match[1] ?? "";
      const invokedWorkflow = /--workflow\s+(\S+)/.exec(args)?.[1] ?? workflowFile;
      const meta = manifest?.workflows?.[invokedWorkflow];
      if (!meta) continue;
      const ids = new Set([...args.matchAll(/--check\s+(\S+)/g)].map((idMatch) => idMatch[1]));
      const setNames = [...args.matchAll(/--set\s+([^\s]+)/g)].flatMap((setMatch) =>
        setMatch[1].split(",").map((name) => name.trim()).filter(Boolean),
      );
      const selectedSets = /(?:^|\s)--all(?:\s|$)/.test(args) ? Object.keys(meta.sets ?? {}) : setNames;
      for (const setName of selectedSets) {
        for (const id of meta.sets?.[setName] ?? []) ids.add(id);
      }
      for (const id of ids) {
        const check = byId.get(id);
        if (!check || check.allowFailure === true || check.allowExit2 === true) continue;
        if (typeof check.run !== "string") continue;
        out.push(...scriptsInRunCommands(check.run));
      }
    }
  }
  return out;
}

/**
 * Read every push-triggered workflow under `root/.github/workflows` and return the scripts it
 * requires by basename (with the workflow names, for the reason string). Literal run commands and
 * #2098 shared-list (`run-ci-checks.mjs` + `ci/checks.json`) invocations are both expanded.
 */
export function githubRequiredChecks(root = MODULE_ROOT) {
  const key = resolve(root);
  if (GITHUB_REQUIRED_CACHE.has(key)) return GITHUB_REQUIRED_CACHE.get(key);
  const result = { workflows: [], checks: new Map() };
  const dir = join(key, ".github", "workflows");
  let entries = [];
  try {
    entries = readdirSync(dir).filter((name) => /\.ya?ml$/.test(name)).sort();
  } catch {
    entries = [];
  }
  const add = (script, file) => {
    const base = scriptBasename(script);
    if (!result.checks.has(base)) result.checks.set(base, new Set());
    result.checks.get(base).add(file);
  };
  for (const file of entries) {
    const text = readFileSync(join(dir, file), "utf8");
    if (!workflowTriggersOnPush(text)) continue;
    result.workflows.push(file);
    const commands = workflowRunCommands(text);
    for (const command of commands) {
      for (const script of scriptsInRunCommands(command)) add(script, file);
    }
    for (const script of sharedManifestRequiredScripts(key, file, commands)) add(script, file);
  }
  GITHUB_REQUIRED_CACHE.set(key, result);
  return result;
}

/** Why GitHub push CI requires this check, or `null` when no push-triggered workflow runs it. */
export function githubRequiredCheckReason(check, { root = MODULE_ROOT } = {}) {
  const parts = commandParts(check);
  if (parts.length === 0) return null;
  let script = scriptBasename(parts[0]);
  if (script === "node") {
    const target = parts.slice(1).find((part) => /\.mjs$/.test(part));
    if (target) script = scriptBasename(target);
  }
  const workflows = githubRequiredChecks(root).checks.get(script);
  if (!workflows || workflows.size === 0) return null;
  return `required by GitHub push-triggered workflow(s): ${[...workflows].sort().join(", ")}`;
}

export function isGithubRequiredCheck(check, options = {}) {
  return githubRequiredCheckReason(check, options) !== null;
}

/**
 * Why a check is an external-service check, or `null` when it is deterministic.
 * Accepts a ci-local entry string, an argv array, or a descriptor object.
 *
 * A check a GitHub push-triggered workflow requires is never advisory, even if it talks to the
 * network: that is the rule at the top of this file.
 */
export function externalServiceReason(check, { root = MODULE_ROOT } = {}) {
  if (githubRequiredCheckReason(check, { root })) return null;
  if (check && typeof check === "object" && !Array.isArray(check)) {
    if (check.kind === "external-service") return check.reason ?? "declared external-service check";
    if (check.kind === "deterministic") return null;
  }
  const parts = commandParts(check);
  if (parts.length === 0) return null;
  const rawScript = String(parts[0] ?? "").replace(/^\.\//, "");
  const basename = scriptBasename(parts[0]);
  const args = parts.slice(1);
  if (basename === "check-seller-index.mjs") {
    // `--no-probe` is the offline schema/freshness guard; `--probe <file>` uses a committed fixture.
    // The full live probe is GitHub-required (ci.yml runs it) so it blocks via the rule above; if
    // it ever leaves push CI, it falls back to advisory monitoring here.
    if (args.includes("--no-probe") || args.includes("--probe")) return null;
    return "live 402 probe over listed seller hosts";
  }
  const always = EXTERNAL_SERVICE_CHECK_REASONS[rawScript] ?? EXTERNAL_SERVICE_CHECK_REASONS[basename];
  if (always) return always;
  const rule = EXTERNAL_SERVICE_FLAG_CHECKS.find((candidate) => candidate.script === basename && args.includes(candidate.flag));
  return rule ? rule.reason : null;
}

export function isExternalServiceCheck(check, options = {}) {
  return externalServiceReason(check, options) !== null;
}

/** The live-dependent checks that are actually advisory now (GitHub-required ones are filtered out). */
export const EXTERNAL_SERVICE_CHECK_NAMES = Object.freeze([
  ...Object.keys(EXTERNAL_SERVICE_CHECK_REASONS),
  ...EXTERNAL_SERVICE_FLAG_CHECKS.map((rule) => `${rule.script} ${rule.flag}`),
  "bin/check-seller-index.mjs",
].filter((name) => externalServiceReason(name) !== null));

/** Partition ci-local's check list into the strict set and the advisory/retried set. */
export function partitionChecks(checks = [], options = {}) {
  const deterministic = [];
  const external = [];
  for (const check of checks) {
    if (isExternalServiceCheck(check, options)) external.push(check);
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
  workflowRoot = MODULE_ROOT,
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
    if (isExternalServiceCheck(check, { root: workflowRoot })) {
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

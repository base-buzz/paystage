#!/usr/bin/env node
/**
 * The spend ledger's guard (#1224).
 *
 * Red when:
 *   1. a row has no `window`, or its window has no source/read_at/source_url/rates;
 *   2. `usd` is a zero that should have been null — an unknown or expired window, or a live window whose own rates
 *      compute a positive cost;
 *   3. `usd` is null without an `unpriced` reason, or a priced row that disagrees with its own window's rates;
 *   4. the ledger's day total disagrees with the `Spend:` line the pulse prints;
 *   5. a script in this tree calls `apis.opengateway.ai` directly instead of going through `bin/paid-call.mjs`.
 *
 *   node bin/check-spend-ledger.mjs
 *   node bin/check-spend-ledger.mjs --ledger docs/state/spend.jsonl
 *   node bin/check-spend-ledger.mjs --pulse "Spend: $0.000007 today (1 priced of 1 calls, 0 unpriced) · cap $20/mo (0%)"
 *   node bin/check-spend-ledger.mjs --reconcile 0.00055 --since 2026-12-14T07:00:00Z
 *   node bin/check-spend-ledger.mjs --self-test
 *
 * Exit 0 clean · 1 at least one violation · 2 usage/unreadable. A check that only ever passes is an assumption; the
 * fixtures in `bin/spend-ledger.test.mjs` break each rule and assert this notices.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CAP_USD,
  DEFAULT_LEDGER,
  DEFAULT_MODELS_URL,
  comparePulse,
  computeUsd,
  ledgerPath,
  makeRow,
  providerTotal,
  pulseLine,
  readLedger,
  reconcile,
  summarize,
  validateLedger,
  validateRow,
  windowFromPricing,
} from "./lib/spend-ledger.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
};
const has = (name) => argv.includes(`--${name}`);

const ledger = ledgerPath(flag("ledger", DEFAULT_LEDGER));
const capUsd = Number(flag("cap", process.env.SPEND_CAP_USD ?? String(DEFAULT_CAP_USD)));
const now = flag("now", new Date().toISOString());
const root = resolve(flag("root", REPO_ROOT));
const jsonOut = has("json");
const scanCallers = !has("no-scan-callers");
const pulseScript = resolve(flag("pulse-script", join(REPO_ROOT, "bin/spend-pulse.mjs")));

if (!Number.isFinite(capUsd) || capUsd <= 0) {
  console.error("spend-ledger: --cap must be a positive number");
  process.exit(2);
}
if (!Number.isFinite(Date.parse(now))) {
  console.error("spend-ledger: --now is not an ISO-8601 timestamp");
  process.exit(2);
}

/* ── self-test: the rules, broken on purpose ─────────────────────────────────────────────────── */

function selfTest() {
  const results = [];
  const check = (name, fn) => {
    try {
      const error = fn();
      if (error) results.push({ name, ok: false, why: error });
      else results.push({ name, ok: true });
    } catch (caught) {
      results.push({ name, ok: false, why: String(caught.message).slice(0, 240) });
    }
  };

  const window = {
    source: "LIST",
    discount_percent: null,
    until: null,
    rates: { prompt: 0.0000005, completion: 0.000003, input_cache_read: 0.00000005 },
    list: { prompt: 0.0000005, completion: 0.000003, input_cache_read: 0.00000005 },
    read_at: "2026-12-14T06:00:00Z",
    source_url: DEFAULT_MODELS_URL,
  };
  const usage = { prompt_tokens: 1000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 0 } };
  const base = {
    at: "2026-12-14T06:00:01Z",
    model: "google/gemini-3-flash-preview",
    provider: "opengateway",
    window,
    prompt_tokens: 1000,
    completion_tokens: 100,
    cached_tokens: 0,
    usd: 0.0008,
    caller: "research",
    call_id: "self-test",
    repo: "paystage",
  };

  check("a valid row passes", () => (validateRow(base).length === 0 ? null : validateRow(base).join("; ")));
  check("a row without a window fails", () => {
    const row = { ...base };
    delete row.window;
    return validateRow(row).some((error) => /window is missing/.test(error)) ? null : "missing window was not caught";
  });
  check("a zero with an unknown window fails", () => {
    const row = { ...base, usd: 0, window: { ...window, source: "UNKNOWN", rates: null } };
    return validateRow(row).some((error) => /unknown or expired window must be unpriced/.test(error)) ? null : "zero with unknown window was not caught";
  });
  check("a null usd without an unpriced reason fails", () => {
    const row = { ...base, usd: null };
    return validateRow(row).some((error) => /no unpriced reason/.test(error)) ? null : "missing unpriced reason was not caught";
  });
  check("a usd that disagrees with the window fails", () => {
    const row = { ...base, usd: 0.0007 };
    return validateRow(row).some((error) => /disagrees with the computed/.test(error)) ? null : "mismatched usd was not caught";
  });
  check("a valid unpriced row passes", () => {
    const row = {
      ...base,
      usd: null,
      unpriced: "the catalogue has no rate for this model",
      window: { ...window, source: "UNKNOWN", rates: null },
    };
    return validateRow(row).length === 0 ? null : validateRow(row).join("; ");
  });
  check("cached tokens are priced at the cache rate", () => {
    const out = computeUsd(
      { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } },
      { source: "LIST", rates: { prompt: 0.000001, completion: 0.000002, input_cache_read: 0.0000001 } },
    );
    return out.usd === 0.000084 ? null : `expected 0.000084, got ${out.usd}`;
  });
  check("a started next window is the live window", () => {
    const pricing = {
      prompt: "0.00000015",
      completion: "0.0000005",
      source: "SCHEDULE_FIXED",
      until: "2026-12-14T15:00:00Z",
      next: {
        at: "2026-12-14T15:00:00Z",
        until: "2026-12-15T01:00:00Z",
        prompt: "0.000000045",
        completion: "0.00000015",
        discount_percent: "70",
        source: "SCHEDULE_FIXED",
      },
    };
    const out = windowFromPricing(pricing, { at: "2026-12-14T16:00:00Z" });
    return out.source === "SCHEDULE_FIXED" && out.rates.prompt === 0.000000045 ? null : `wrong live window: ${JSON.stringify(out)}`;
  });
  check("a day total that disagrees with the pulse fails", () => {
    const row = makeRow({
      at: "2026-12-14T06:00:01Z",
      model: "google/gemini-3-flash-preview",
      usage,
      window,
      caller: "research",
      callId: "self-test",
    });
    const summary = summarize([row], { day: "2026-12-14", capUsd: 20, exists: true });
    const wrong = pulseLine({ exists: true, usd: summary.usd + 0.01, priced: 1, calls: 1, unpriced: 0, cap: 20, capPct: 1 });
    return comparePulse(summary, wrong).length > 0 ? null : "a wrong pulse total was not caught";
  });
  check("the provider's own cost and our window arithmetic agree", () => {
    const row = makeRow({
      at: "2026-12-14T06:00:01Z",
      model: "google/gemini-3-flash-preview",
      usage: { ...usage, cost: 0.0008 },
      window,
      caller: "research",
      callId: "self-test",
    });
    return row.usd === 0.0008 && row.provider_usd === 0.0008 && row.computed_usd === 0.0008 && validateRow(row).length === 0
      ? null
      : `provider cost was not recorded: ${JSON.stringify(row)}`;
  });
  check("a ledger more than 5% from the provider fails reconciliation", () => {
    const row = makeRow({
      at: "2026-12-14T06:00:01Z",
      model: "google/gemini-3-flash-preview",
      usage,
      window,
      caller: "research",
      callId: "self-test",
    });
    const out = reconcile({ rows: [row], since: "2026-12-14T00:00:00Z", providerUsd: row.usd * 2 });
    return out.ok === false && /ledger \$/.test(out.reason) ? null : "a 100% overstatement reconciled";
  });

  const failed = results.filter((result) => !result.ok);
  if (jsonOut) {
    console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2));
  } else {
    for (const result of results) {
      if (result.ok) console.log(`  ok   ${result.name}`);
      else console.error(`  FAIL ${result.name} — ${result.why}`);
    }
    console.log(`spend-ledger self-test: ${results.length - failed.length} pass, ${failed.length} fail`);
  }
  process.exit(failed.length === 0 ? 0 : 1);
}

if (has("self-test")) selfTest();

/* ── direct-call scan: the wrapper is the enforcement, not a suggestion ─────────────────────── */

const SOURCE = /\.(?:mjs|js|ts|tsx)$/;
const SCAN_DIRS = ["bin", "scripts", "apps", "packages"];
const ALLOWED = new Set(
  [
    "bin/paid-call.mjs",
    "bin/lib/spend-ledger.mjs",
    "bin/check-spend-ledger.mjs",
    "bin/spend-ledger.test.mjs",
    "bin/spend-pulse.mjs",
  ].map((path) => path.split(sep).join("/")),
);
const GATEWAY = /apis\.opengateway\.ai/;

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (["node_modules", "dist", ".next", ".open-next", "artefacts", ".git"].includes(entry)) continue;
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) yield* walk(path);
    else if (SOURCE.test(entry)) yield path;
  }
}

function scanForDirectCalls(base) {
  const problems = [];
  for (const dir of SCAN_DIRS) {
    for (const file of walk(join(base, dir))) {
      const rel = relative(base, file).split(sep).join("/");
      if (ALLOWED.has(rel) || rel.endsWith(".test.mjs")) continue;
      const text = readFileSync(file, "utf8");
      if (GATEWAY.test(text)) {
        problems.push(`${rel}: calls the gateway directly — route it through bin/paid-call.mjs so the call is metered`);
      }
    }
  }
  return problems;
}

/* ── the check ──────────────────────────────────────────────────────────────────────────────── */

const errors = [];
const ledgerFile = readLedger(ledger);
errors.push(...validateLedger(ledgerFile));

let callers = { ok: true, problems: [] };
if (scanCallers) {
  const problems = scanForDirectCalls(root);
  callers = { ok: problems.length === 0, problems };
  errors.push(...problems);
}

const summary = summarize(ledgerFile.rows, { now, capUsd, exists: ledgerFile.exists });

/**
 * The ledger's own reconciliation signal, with no network: if every row carries the gateway's `usage.cost`, the
 * sum of that column and the sum of `usd` must agree. Older rows without the column are reported as coverage, not
 * silently treated as zero — the same "n priced of m" rule the pulse follows.
 */
const provider = providerTotal(ledgerFile.rows, { since: flag("since"), until: flag("until") });
let usageReconciliation = null;
if (provider.complete) {
  usageReconciliation = reconcile({
    rows: ledgerFile.rows,
    since: flag("since") ?? "1970-01-01T00:00:00Z",
    until: flag("until"),
    providerUsd: provider.usd,
    tolerancePct: 5,
  });
  if (!usageReconciliation.ok) errors.push(`provider-cost reconciliation failed: ${usageReconciliation.reason}`);
}
if (has("strict-provider") && !provider.complete) {
  errors.push(`only ${provider.provided} of ${provider.rows} row(s) carry the gateway's own usage.cost; --strict-provider requires all of them`);
}

let pulse = { line: null, source: "none", comparison: [] };
if (has("no-pulse")) {
  pulse = { line: null, source: "skipped", comparison: [] };
} else if (flag("pulse") !== null) {
  pulse = { line: String(flag("pulse")), source: "argument", comparison: [] };
} else {
  const pulseArgs = [pulseScript, "--ledger", ledger, "--cap", String(capUsd)];
  if (has("now")) pulseArgs.push("--now", flag("now"));
  const result = spawnSync(process.execPath, pulseArgs, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 120_000,
  });
  pulse = {
    line: String(result.stdout ?? "").trim().split(/\r?\n/).filter(Boolean).pop() ?? null,
    source: "bin/spend-pulse.mjs",
    comparison: [],
  };
  if (result.error) errors.push(`the pulse command failed: ${result.error.message}`);
  else if (result.status !== 0) errors.push(`the pulse command exited ${result.status}${result.stderr ? `: ${String(result.stderr).trim().split(/\r?\n/).pop()}` : ""}`);
}
if (pulse.line) {
  pulse.comparison = comparePulse(summary, pulse.line);
  errors.push(...pulse.comparison);
}

let reconciliation = null;
if (flag("reconcile") !== null || flag("reconcile-file") !== null) {
  let providerUsd = flag("reconcile");
  let since = flag("since");
  let until = flag("until");
  if (flag("reconcile-file") !== null) {
    try {
      const record = JSON.parse(readFileSync(resolve(flag("reconcile-file")), "utf8"));
      providerUsd = record.provider_usd ?? record.usage_usd ?? record.balance_delta_usd ?? providerUsd;
      since = record.since ?? since;
      until = record.until ?? until;
    } catch (error) {
      errors.push(`cannot read --reconcile-file: ${String(error.message).slice(0, 160)}`);
    }
  }
  if (since === null) errors.push("--reconcile needs --since (the provider window start) or a reconcile file that carries one");
  if (providerUsd === null) errors.push("--reconcile needs a provider usd figure");
  if (since !== null && providerUsd !== null) {
    reconciliation = reconcile({ rows: ledgerFile.rows, since, until, providerUsd: Number(providerUsd), tolerancePct: 5 });
    if (!reconciliation.ok) errors.push(`reconciliation failed: ${reconciliation.reason}`);
  }
}

const ok = errors.length === 0;
if (jsonOut) {
  console.log(
    JSON.stringify(
      {
        ok,
        ledger,
        exists: ledgerFile.exists,
        rows: ledgerFile.rows.length,
        today: summary,
        pulse,
        callers,
        provider,
        usage_reconciliation: usageReconciliation,
        reconcile: reconciliation,
        errors,
      },
      null,
      2,
    ),
  );
} else if (ok) {
  const coverage = provider.rows > 0 ? ` · provider cost ${provider.provided}/${provider.rows} rows` : "";
  console.log(`spend-ledger: clean · ${summary.line}${coverage}`);
} else {
  for (const error of errors) console.error(`spend-ledger: ${error}`);
  console.error(`spend-ledger: ${errors.length} violation${errors.length === 1 ? "" : "s"}`);
}
process.exit(ok ? 0 : 1);

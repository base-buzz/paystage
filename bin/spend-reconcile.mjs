#!/usr/bin/env node
/**
 * Reconcile the spend ledger to the gateway's own balance (#1224).
 *
 * The gateway has no usage-history endpoint — `/v1/usage`, `/v1/billing/usage`, `/v1/me/usage`, `/v1/organization/usage`,
 * `/v1/spend`, `/v1/account` and `/v1/dashboard/usage` all returned HTTP 404 on 2026-12-14. It does serve
 * `/v1/credits`, which is the provider-owned number we can fetch. So the instrument is a delta:
 *
 *   node bin/spend-reconcile.mjs --baseline   # record the balance before the work
 *   … make the calls through bin/paid-call.mjs …
 *   node bin/spend-reconcile.mjs --check      # compare the balance drop to the ledger rows in that window
 *
 * The check is deliberately 5%: the balance is rounded by the provider and a shared key can carry another consumer's
 * call, so a perfect match is not a promise this instrument can keep. The file records that limitation beside the
 * numbers; a disagreement is a finding, not a number to round away.
 *
 *   bin/with-secret OPENGATEWAY_KEY node bin/spend-reconcile.mjs --baseline
 *   bin/with-secret OPENGATEWAY_KEY node bin/spend-reconcile.mjs --check [--json]
 *
 * Exit 0 within tolerance · 1 outside tolerance or no baseline · 2 usage/key.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CREDITS_URL,
  ledgerPath,
  fetchCredits,
  readLedger,
  reconcile,
  providerTotal,
  validateLedger,
} from "./lib/spend-ledger.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
};
const has = (name) => argv.includes(`--${name}`);
const jsonOut = has("json");

if (!has("baseline") && !has("check")) {
  console.error("spend-reconcile: use --baseline (record the balance) or --check (compare the ledger)");
  process.exit(2);
}
if (has("baseline") && has("check")) {
  console.error("spend-reconcile: --baseline and --check are separate runs; a baseline taken after the call cannot measure it");
  process.exit(2);
}

const key = process.env.OPENGATEWAY_KEY;
if (!key) {
  console.error("spend-reconcile: OPENGATEWAY_KEY is unset — run under bin/with-secret OPENGATEWAY_KEY");
  process.exit(2);
}

const ledger = ledgerPath(flag("ledger"));
const file = resolve(flag("file", resolve(REPO_ROOT, "docs/state/spend-reconcile.json")));
const creditsUrl = flag("credits-url", DEFAULT_CREDITS_URL);

let credits;
try {
  credits = await fetchCredits({ key, url: creditsUrl });
} catch (error) {
  console.error(`spend-reconcile: could not read the gateway balance: ${String(error.message).slice(0, 240)}`);
  process.exit(1);
}

if (has("baseline")) {
  const record = {
    version: 1,
    at: credits.at,
    source: creditsUrl,
    currency: credits.currency,
    baseline: { at: credits.at, balance_usd: credits.balance_usd },
    limitation:
      "The gateway serves no usage-history endpoint on 2026-12-14. A window where every row carries the response's usage.cost reconciles exactly; otherwise this falls back to the net balance delta, which cannot separate two consumers of the same key and can be masked by a credit or refund inside the 5% tolerance.",
  };
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  if (jsonOut) console.log(JSON.stringify(record, null, 2));
  else console.log(`spend-reconcile: baseline $${credits.balance_usd.toFixed(6)} at ${credits.at} -> ${file}`);
  process.exit(0);
}

let record;
try {
  record = JSON.parse(readFileSync(file, "utf8"));
} catch (error) {
  console.error(`spend-reconcile: no readable baseline at ${file}: ${String(error.message).slice(0, 160)}`);
  console.error("spend-reconcile: run --baseline before the calls this check should cover");
  process.exit(1);
}
const before = Number(record?.baseline?.balance_usd);
const since = record?.baseline?.at;
if (!Number.isFinite(before) || typeof since !== "string") {
  console.error(`spend-reconcile: ${file} does not carry baseline.balance_usd and baseline.at`);
  process.exit(1);
}

const ledgerFile = readLedger(ledger);
const errors = validateLedger(ledgerFile);
if (errors.length) {
  for (const error of errors) console.error(`spend-reconcile: ${error}`);
  console.error(`spend-reconcile: ${errors.length} invalid ledger row(s); no total to reconcile`);
  process.exit(1);
}

/**
 * **Prefer the provider's own per-call `usage.cost` to the shared balance delta.** The gateway puts its computed cost
 * in the same response as the tokens, so a window where every row carries one reconciles exactly and is immune to
 * another consumer of the same key. The balance delta remains the fallback for older rows that did not capture it.
 */
const usageCost = providerTotal(ledgerFile.rows, { since, until: credits.at });
let providerUsd;
let providerSource;
if (usageCost.complete) {
  providerUsd = usageCost.usd;
  providerSource = "usage.cost";
} else {
  providerUsd = Math.round((before - credits.balance_usd) * 1e12) / 1e12;
  providerSource = "credits-delta";
  if (providerUsd < 0) {
    console.error(`spend-reconcile: the balance rose (${before} -> ${credits.balance_usd}); a top-up or another consumer makes this window uncomparable`);
    process.exit(1);
  }
}

const result = reconcile({ rows: ledgerFile.rows, since, until: credits.at, providerUsd, tolerancePct: 5 });
const updated = {
  ...record,
  last_check: {
    at: new Date().toISOString(),
    after: { at: credits.at, balance_usd: credits.balance_usd },
    provider_usd: providerUsd,
    provider_source: providerSource,
    provider_rows: usageCost.rows,
    provider_rows_with_cost: usageCost.provided,
    ledger_usd: result.ledger_usd,
    ledger_rows: result.rows,
    ledger_priced: result.priced,
    diff_usd: result.diff_usd,
    diff_pct: result.diff_pct,
    tolerance_pct: 5,
    ok: result.ok,
  },
};
writeFileSync(file, `${JSON.stringify(updated, null, 2)}\n`);

if (jsonOut) {
  console.log(JSON.stringify({ ok: result.ok, result, provider_source: providerSource, usage_cost: usageCost, file, ledger }, null, 2));
} else if (result.ok) {
  const source = providerSource === "usage.cost" ? "the gateway's own usage.cost" : "the gateway balance delta";
  console.log(
    `spend-reconcile: ledger $${result.ledger_usd.toFixed(6)} vs ${source} $${providerUsd.toFixed(6)} ` +
      `(${result.diff_pct.toFixed(2)}% of the provider, within 5%) · ${result.priced} priced of ${result.rows} rows`,
  );
  if (providerSource !== "usage.cost") {
    console.log(`spend-reconcile: ${usageCost.provided} of ${usageCost.rows} rows carry the provider's own cost; the balance delta is the weaker fallback`);
  }
} else {
  console.error(`spend-reconcile: ${result.reason}`);
  console.error(`spend-reconcile: ledger $${result.ledger_usd.toFixed(6)} · provider $${providerUsd.toFixed(6)} (${providerSource}) · ${result.rows} rows since ${since}`);
}
process.exit(result.ok ? 0 : 1);

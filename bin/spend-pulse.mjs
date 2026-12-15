#!/usr/bin/env node
/**
 * The one `Spend:` line, generated from the ledger (#1224).
 *
 * `session-pulse` should print this line instead of its inline reader. It lives here as a command so the ops state
 * block can call it without importing the module, and so a check can compare the line the block prints with the total
 * the ledger computes. A line that is generated from the same rows cannot drift; a line typed into the block can.
 *
 *   node bin/spend-pulse.mjs
 *   node bin/spend-pulse.mjs --ledger docs/state/spend.jsonl --cap 20 --now 2026-12-14T07:00:00Z --json
 *
 * A missing file prints `Spend: n/a (no spend ledger)`; a row that fails validation prints `n/a` and exits 1, because a
 * total computed over a known-bad row is the one thing the meter must not do.
 */
import { DEFAULT_CAP_USD, ledgerPath, readLedger, summarize, validateLedger } from "./lib/spend-ledger.mjs";

const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? fallback : (argv[index + 1] ?? fallback);
};

const ledger = ledgerPath(flag("ledger"));
const capUsd = Number(flag("cap", process.env.SPEND_CAP_USD ?? String(DEFAULT_CAP_USD)));
if (!Number.isFinite(capUsd) || capUsd <= 0) {
  console.error("spend-pulse: --cap must be a positive number");
  process.exit(2);
}

const ledgerFile = readLedger(ledger);
const errors = validateLedger(ledgerFile);
if (errors.length) {
  const line = `Spend: n/a (${errors.length} invalid ledger row${errors.length === 1 ? "" : "s"}) · cap $${capUsd}/mo`;
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ line, ok: false, errors, ledger }, null, 2));
  } else {
    console.log(line);
    for (const error of errors) console.error(`spend-pulse: ${error}`);
  }
  process.exit(1);
}

const now = flag("now", new Date().toISOString());
if (!Number.isFinite(Date.parse(now))) {
  console.error("spend-pulse: --now is not an ISO-8601 timestamp");
  process.exit(2);
}
const summary = summarize(ledgerFile.rows, { now, capUsd, exists: ledgerFile.exists });
if (argv.includes("--json")) {
  console.log(JSON.stringify({ line: summary.line, ok: true, ...summary, ledger }, null, 2));
} else {
  console.log(summary.line);
}

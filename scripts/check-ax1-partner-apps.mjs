#!/usr/bin/env node
/**
 * The AX1 partner-app label's own guard (#1545).
 *
 * `ax1-partner-apps.generated.json` is copied from three ops artefacts, and every figure in the
 * card is read from it. This check re-derives the record instead of trusting it:
 *
 *   - each share is `payersAlsoPayingConsole / payers`, and the Clash share is the one the row's
 *     title states (93.9%) while every other measurable provider is far below it;
 *   - a provider with no x402 host or payee carries no payer figure at all — a `0` there would be
 *     a share we did not measure wearing the shape of one;
 *   - the two payees are different, and the console's is not one of Clash's;
 *   - every quoted ops source exists on disk with the sha256 the artefact records.
 *
 *   node scripts/check-ax1-partner-apps.mjs        # exit 0 · 1 a broken record · 2 unreadable
 *
 * No network: the ops artefacts are read from disk, and a missing one fails rather than skipping.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = resolve(ROOT, "apps/console/src/lib/ax1-partner-apps.generated.json");

const problems = [];
const fail = (message) => problems.push(message);

/**
 * The ops tree moved (`/work/ops` → `/work/.wt/ops-run` on this host), so a quoted absolute path is
 * not trusted as-is: the recorded path's tail is resolved under the first ops root that has it.
 * OPS_ROOT overrides the search, and a source that is nowhere fails rather than being skipped.
 */
const OPS_ROOTS = [process.env.OPS_ROOT, ROOT, "/work/.wt/ops-run", "/work/ops", resolve(ROOT, "../ops-run")].filter(Boolean);

function resolveOpsPath(recorded) {
  const marker = "/docs/";
  const index = recorded.indexOf(marker);
  const tail = index >= 0 ? recorded.slice(index + 1) : recorded;
  for (const root of OPS_ROOTS) {
    const candidate = resolve(root, tail);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  console.error(`ax1-partner-apps: cannot read ${RECORD}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const share = (app) => (app.payers > 0 && Number.isFinite(app.payersAlsoPayingConsole) ? app.payersAlsoPayingConsole / app.payers : Number.NaN);
const clash = record.apps.find((app) => app.name === "Clash of Coins");
if (!clash) fail("the record has no Clash of Coins app");

if (clash) {
  if (clash.status !== "measured") fail("Clash of Coins is not marked measured");
  const pct = share(clash) * 100;
  if (Math.abs(pct - 93.9) > 0.05) fail(`Clash share re-derives to ${pct.toFixed(2)}%, the row says 93.9%`);
  if (clash.payers !== 478) fail(`Clash payers is ${clash.payers}, the row says 478`);
  if (clash.payersAlsoPayingConsole !== 449) fail(`Clash shared payers is ${clash.payersAlsoPayingConsole}, the row says 449`);
  if (!clash.quest || clash.quest.partnerName !== "Clash of Coins") fail("the Clash record carries no quest with partnerName Clash of Coins");
  if (clash.quest && (clash.quest.packPriceUsdc !== 0.02 || clash.quest.consoleFeeUsdc !== 0.01 || clash.quest.intervalMinutes !== 60)) {
    fail("the quest's pack price, fee or interval is not $0.02 / $0.01 / 60 minutes");
  }
}

const others = record.apps.filter((app) => app.name !== "Clash of Coins" && app.status === "measured");
if (others.length === 0) fail("no other measured provider to compare against");
for (const app of others) {
  const pct = share(app) * 100;
  if (!(pct <= 2.1)) fail(`${app.name} share ${pct.toFixed(2)}% is not below the 2% line the row states`);
}

for (const app of record.apps.filter((app) => app.status === "not-measurable")) {
  if (app.payers !== undefined || app.payersAlsoPayingConsole !== undefined) {
    fail(`${app.name} is not-measurable but carries a payer figure`);
  }
  if (!app.reason) fail(`${app.name} is not-measurable with no reason`);
}

const consolePayee = String(record.console?.payee ?? "").toLowerCase();
if (!/^0x[0-9a-f]{40}$/.test(consolePayee)) fail("the console payee is not a 20-byte address");
for (const app of record.apps.filter((app) => (app.payees ?? []).length > 0)) {
  if (app.payees.map((payee) => payee.toLowerCase()).includes(consolePayee)) {
    fail(`${app.name} lists the console's own payee`);
  }
}
if (clash && clash.payeeDistinctFromConsole !== true) fail("the Clash record does not state a distinct payee");

for (const source of record.source ?? []) {
  const path = resolveOpsPath(source.path);
  if (!path) {
    fail(`quoted source is missing on disk: ${source.path} (no ops root found; set OPS_ROOT)`);
    continue;
  }
  const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (actual !== source.sha256) fail(`quoted source changed: ${source.path} sha256 ${actual.slice(0, 12)} != ${source.sha256.slice(0, 12)}`);
}

if (problems.length > 0) {
  console.error(`ax1-partner-apps: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `ax1-partner-apps: ok  449 of 478 Clash payers (93.9%) also pay AX1; ` +
    `${others.map((app) => `${app.name} ${(share(app) * 100).toFixed(2)}%`).join(", ")}; ` +
    `${record.apps.filter((app) => app.status === "not-measurable").length} partner(s) not measurable; ` +
    `${record.source.length} quoted source(s) verified`,
);

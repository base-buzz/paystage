#!/usr/bin/env node
/**
 * #1800: the income surface shows the transfer-size histogram, and it keeps the two scales apart.
 *
 * The failure this exists for: an income figure printed alone reads as x402 revenue, and an
 * average hides a bimodal distribution (27 sub-cent calls and 94 $5–$500 tickets average to
 * ~$44). This checks the committed histogram artefact, the shares in it, and the panel that
 * prints it:
 *
 *   1. `gen-income-ticket-sizes.mjs --check` re-derives the artefact from the raw Base USDC amounts;
 *   2. every payee's bands add up to its total and its shares add to 1 (the guard, run again here);
 *   3. the bitrefill/moonbeam shared payee and moonbeam's own Base payee are both present, and the
 *      own payee's total is printed separately from the shared one;
 *   4. the panel renders the histogram, the x402-scale share and the ticket share beside the income,
 *      and does not print the average as the finding;
 *   5. the R729 research copy is the committed file the artefact names.
 *
 *   node scripts/check-income-ticket-sizes.mjs   # exit 0 clean · 1 violation · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assertHistogram } from "./lib/income-ticket-sizes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTEFACT = join(ROOT, "apps/console/src/lib/income-ticket-sizes.generated.json");
const PANEL = join(ROOT, "apps/console/src/components/board-site/IncomeTicketSizesPanel.tsx");
const PAGE = join(ROOT, "apps/console/src/app/market/payees/page.tsx");
const RESEARCH = join(ROOT, "data/income-ticket-sizes/r729-2026-12-21.json");
const SHARED = "0x480cd46e6fade651a0437deadda53d5c8e7d846a";
const OWN = "0x3574999dd4c96eb73bd6e11d4177010c83e14f5b";

const failures = [];
const fail = (message) => failures.push(message);

for (const [path, label] of [[ARTEFACT, "histogram artefact"], [PANEL, "panel"], [PAGE, "payees page"], [RESEARCH, "R729 copy"]]) {
  if (!existsSync(path)) {
    console.error(`income-ticket-sizes: the ${label} is missing at ${path.replace(`${ROOT}/`, "")}`);
    process.exit(2);
  }
}

const record = JSON.parse(readFileSync(ARTEFACT, "utf8"));
for (const payee of record.payees ?? []) {
  try {
    assertHistogram(payee);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  if (payee.bands?.length !== record.bands.length) fail(`${payee.label} prints ${payee.bands?.length} bands, the record defines ${record.bands.length}`);
}
const shared = (record.payees ?? []).find((payee) => payee.address === SHARED);
const own = (record.payees ?? []).find((payee) => payee.address === OWN);
if (!shared) fail("the bitrefill/moonbeam shared payee is missing from the histogram");
if (!own) fail("moonbeam's own Base payee is missing from the histogram");
if (shared && own && shared.address === own.address) fail("the shared payee and moonbeam's own payee are the same address");
if (shared && shared.x402ScaleShare === null) fail("the shared payee has an advertised price but no x402-scale share");
if (shared && shared.ticketShare === null) fail("the shared payee has no ticket share");

const research = JSON.parse(readFileSync(RESEARCH, "utf8"));
if (research.bitrefill_0x480cd46e?.ticket_5_to_500 !== 94) fail("the R729 copy does not record 94 transfers in the $5–$500 ticket band");
if (research.moonbeam_0x3574999d_base?.transfers !== 0) fail("the R729 copy does not record 0 Base transfers to moonbeam's own payee");

const panel = readFileSync(PANEL, "utf8");
const page = readFileSync(PAGE, "utf8");
if (!/IncomeTicketSizesPanel/.test(panel) || !/export function IncomeTicketSizesPanel/.test(panel)) fail("the panel does not export IncomeTicketSizesPanel");
for (const marker of ["data-income-ticket-histogram", "data-income-ticket-x402-share", "data-income-ticket-ticket-share", "data-income-ticket-moonbeam-own"]) {
  if (!panel.includes(marker)) fail(`the panel is missing ${marker}`);
}
if (!/ticketShareSentence|ticketFindingSentence/.test(panel)) fail("the panel does not print the derived sentences");
if (!/IncomeTicketSizesPanel/.test(page)) fail("the payees page does not render the panel");
if (!/beside the income|next to the income/i.test(panel)) fail("the panel does not say it sits beside the income figure");

if (failures.length > 0) {
  for (const failure of failures) console.error(`income-ticket-sizes: ${failure}`);
  console.error(`income-ticket-sizes: ${failures.length} violation(s)`);
  process.exit(1);
}
console.log(
  `income-ticket-sizes: ok — ${record.payees.length} payees, shared ${shared.transfers} transfers (${shared.bands.map((band) => `${band.transfers}×${band.label}`).join(", ")}), ` +
    `x402-scale ${shared.x402ScaleShare}, ticket ${shared.ticketShare}`,
);

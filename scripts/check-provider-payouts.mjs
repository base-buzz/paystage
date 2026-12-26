#!/usr/bin/env node
/**
 * Guard the payout-set flag and the shared-payee income dedupe (#1798 / R728 / #1791).
 *
 *   node scripts/check-provider-payouts.mjs
 *
 * Fails (exit 10) when:
 *  - any host whose payout address set overlaps another host's is not `payoutAddressShared: true` (bitrefill and
 *    moonbeam are both true);
 *  - an income total counts an overlapping payout set more than once, or the deduped total equals the raw host
 *    sum while shared groups exist;
 *  - a shared group drops its `incomeOnBase.days` (transfers + usdc per day) or its income-once figure is the
 *    host sum;
 *  - the committed artefact is out of step with its capture.
 *
 * Exit 0 green · 10 a rule/artefact is wrong · 2 cannot verify (unreadable input). Exit 2 is not a pass.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveProviderPayouts, providerPayoutsProblems } from "./lib/provider-payouts.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CAPTURE = join(ROOT, "apps/console/src/lib/provider-reports.capture.json");
const ARTEFACT = join(ROOT, "apps/console/src/lib/provider-payouts.generated.json");
const fail = (code, message) => {
  console.error(`check-provider-payouts: ${message}`);
  process.exit(code);
};
if (!existsSync(CAPTURE)) fail(2, `no provider-report capture at ${CAPTURE}`);
if (!existsSync(ARTEFACT)) fail(2, `no derived provider-payouts artefact at ${ARTEFACT}`);
let capture;
let artefact;
try {
  capture = JSON.parse(readFileSync(CAPTURE, "utf8"));
  artefact = JSON.parse(readFileSync(ARTEFACT, "utf8"));
} catch (error) {
  fail(2, `unreadable input — ${error instanceof Error ? error.message : String(error)}`);
}

const problems = providerPayoutsProblems(capture, artefact);
const expected = deriveProviderPayouts(capture);
if (JSON.stringify(expected) !== JSON.stringify(artefact)) {
  problems.push("the committed artefact is out of step with the capture — run node scripts/gen-provider-payouts.mjs");
}

const byHost = new Map((artefact.hosts ?? []).map((row) => [row.host, row]));
for (const host of ["api.bitrefill.com", "next.moonbeam.network"]) {
  const row = byHost.get(host);
  if (!row) {
    problems.push(`the captured population is missing ${host}`);
    continue;
  }
  if (row.payoutAddressShared !== true) problems.push(`${host} shares a payout address set but payoutAddressShared is ${row.payoutAddressShared}`);
  if (!Array.isArray(row.incomeOnBase?.days) || row.incomeOnBase.days.length === 0) {
    problems.push(`${host} has no incomeOnBase.days`);
  }
}
const sharedGroup = (artefact.sharedGroups ?? []).find(
  (group) => group.hosts.includes("api.bitrefill.com") && group.hosts.includes("next.moonbeam.network"),
);
if (!sharedGroup) {
  problems.push("bitrefill and moonbeam are not in one shared payout-set group");
} else {
  if (!(sharedGroup.incomeOnceUsd < sharedGroup.incomeHostSumUsd)) {
    problems.push(
      `the bitrefill/moonbeam group income once (${sharedGroup.incomeOnceUsd}) is not below its host sum (${sharedGroup.incomeHostSumUsd})`,
    );
  }
  if (!Array.isArray(sharedGroup.incomeOnBase?.days) || sharedGroup.incomeOnBase.days.length === 0) {
    problems.push("the bitrefill/moonbeam group carries no incomeOnBase.days");
  }
}

if (problems.length > 0) {
  console.error("check-provider-payouts: FAIL");
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  process.exit(10);
}

const bitrefill = byHost.get("api.bitrefill.com");
const moonbeam = byHost.get("next.moonbeam.network");
const days = sharedGroup.incomeOnBase.days;
console.log(
  `check-provider-payouts: ok — ${artefact.population.captured} hosts captured; ` +
    `${artefact.payoutAddressShared.derivedHosts} hosts derive payoutAddressShared true over ${artefact.incomeTotals.sharedGroups} shared group(s) ` +
    `(${artefact.payoutAddressShared.mismatchCount} upstream flag correction(s)); ` +
    `income raw $${artefact.incomeTotals.rawHostIncomeUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} -> ` +
    `counted once $${artefact.incomeTotals.dedupedIncomeUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ` +
    `(duplicate removed $${artefact.incomeTotals.duplicateIncomeUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`,
);
console.log(
  `  bitrefill payoutAddressShared=${bitrefill.payoutAddressShared} income $${Number(bitrefill.income7dUsd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · ` +
    `moonbeam payoutAddressShared=${moonbeam.payoutAddressShared} income $${Number(moonbeam.income7dUsd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · ` +
    `group once $${sharedGroup.incomeOnceUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} vs host sum $${sharedGroup.incomeHostSumUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
);
console.log(
  `  incomeOnBase.days (${days.length} days): ` +
    days.map((day) => `${day.day} ${day.transfers} tx $${Number(day.usdc).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(" · "),
);

#!/usr/bin/env node
/**
 * #1903 (R829) — a payee gap is not a 5xx: the liveness state must be the host probe only.
 *
 * The row: show "no transfer in N days" as a flag separate from liveness; a check that a liveness state
 * never reads a payee gap as a 5xx; a fixture renders a 402 host with a 3-day payee gap as liveness up
 * + payee-quiet 3d.
 *
 * This guard fails when the classifier's state depends on payee activity: it classifies the same live
 * 402 host three times — no payee record, a payee with a transfer today, and the R829 payee with a
 * 3-day gap — and requires the same state and `live` value each time. If someone later derives a state
 * from a payee gap (e.g. turning a quiet payee into `dead` / `unknown`), the quiet case diverges and
 * this exits 1. It also checks the rendered row keeps the state badge (`data-state`) separate from the
 * `data-payee-quiet` badge.
 *
 *   node scripts/check-payee-quiet.mjs   # 0 the state ignores payee activity · 1 it does not · 2 unreadable
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_STATES, classifyHostState } from "./lib/host-state.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = join(ROOT, "apps/console/src/app/board-site/liveness/page.tsx");
const ROWS = join(ROOT, "apps/console/src/components/board-site/LivenessHostRows.tsx");

const PAYEE = "0x86e00a8f8248fb47d8e95d42d51dca0191dca4ac";
const PROBE = {
  host: "api.sevenfourone.studio",
  rootStatus: 404,
  discoveryStatus: 200,
  resourcesTotal: 3,
  resources: [
    { url: "https://api.sevenfourone.studio/events", status: 402 },
    { url: "https://api.sevenfourone.studio/health", status: 404 },
  ],
};

const problems = [];
const fail = (message) => problems.push(message);

const base = classifyHostState(PROBE);
const withPayee = classifyHostState({ ...PROBE, payee: PAYEE, payees: [PAYEE], sampleCount: 1, multiPayee: false });
const recentPayee = classifyHostState({
  ...PROBE,
  payee: PAYEE,
  payees: [PAYEE],
  sampleCount: 1,
  multiPayee: false,
  payeeLastTransferDate: "2026-12-22",
  payeeQuietDays: 0,
});
const quietPayee = classifyHostState({
  ...PROBE,
  payee: PAYEE,
  payees: [PAYEE],
  sampleCount: 1,
  multiPayee: false,
  payeeLastTransferDate: "2026-12-19",
  payeeQuietDays: 3,
});

if (base.state !== HOST_STATES.LIVE || base.live !== true) {
  fail(`fixture: a 402 host must classify live, got state=${base.state} live=${base.live}`);
}
for (const [name, row] of [
  ["with a payee record", withPayee],
  ["with a payee that transferred today", recentPayee],
  ["with a payee quiet for 3 days", quietPayee],
]) {
  if (row.state !== base.state || row.live !== base.live) {
    fail(
      `liveness state changed when the payee activity changed (${name}): state=${row.state} live=${row.live}, without payee state=${base.state} live=${base.live} — a payee gap is not a 5xx (R829/#1903)`,
    );
  }
}

const rowsText = readFileSync(ROWS, "utf8");
if (!rowsText.includes("data-payee-quiet")) fail("the liveness rows do not print the payee-quiet badge (data-payee-quiet)");
if (!/data-state=\{row\.state\}/.test(rowsText)) fail("the liveness rows do not print the liveness state from row.state");
if (!/data-payee-quiet=\"true\"\s*\n?\s*data-payee-quiet-days|data-payee-quiet-days=/.test(rowsText)) {
  fail("the payee-quiet badge does not carry its day count");
}
const pageText = readFileSync(PAGE, "utf8");
if (!pageText.includes("attachPayeeQuiet(")) fail("the liveness page does not attach the payee-quiet flag (attachPayeeQuiet)");
if (!pageText.includes("readPayeeActivity(")) fail("the liveness page does not read the payee activity");
if (!pageText.includes("data-payee-quiet-note")) fail("the liveness page does not carry the payee-quiet note");

if (problems.length > 0) {
  for (const problem of problems) console.error(`payee-quiet: ${problem}`);
  process.exit(1);
}
console.log(
  `payee-quiet: ok — a 402 host with a ${quietPayee.payeeQuietDays ?? 3}-day payee gap is ${quietPayee.state} (live=${quietPayee.live}); the state never reads payee activity`,
);

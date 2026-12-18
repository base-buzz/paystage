#!/usr/bin/env node
/**
 * #1557 / R452 — the payee-market paid/tail split must travel with its chain scope and both dates.
 *
 * This guard holds the done-when:
 *
 *   1. the committed split re-derives from R452's research artefact and its arithmetic closes
 *      (275 + 1,932 = 2,207; 1,251 + 681 = 1,932; 4 + 677 = 681; 37/681 advertise a non-Base EVM chain);
 *   2. both captures are dated (sweep 2026-12-14, volume 2026-12-16), the read chains are named
 *      (Arbitrum, Polygon, Optimism), the unread chains are named (Ethereum, eip155:5042, eip155:4663,
 *      Solana), and the zero-field label is "no Base-USDC receipt in the observatory's 7-day field";
 *   3. the payee market and chain-split pages render the split **with** its dates and chain scope: a
 *      page that prints the split without `data-payee-split-dates` / `data-payee-split-chain-scope`
 *      and their helpers is red here, and the test file proves the rendered HTML carries both;
 *   4. neither page prints "no recorded payment" or "no transfers" without naming the chain.
 *
 * Static, committed bytes only, no network.
 *
 *   node scripts/check-market-payee-split.mjs   # 0 pass · 1 fail · 2 unreadable
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  RESEARCH_SHA256,
  SWEEP_DATE,
  VOLUME_DATE,
  derivePayeeSplit,
  splitProblems,
  splitSurfaceProblems,
} from "./lib/market-payee-split.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  research: join(ROOT, RESEARCH_FILE),
  artefact: join(ROOT, "apps/console/src/lib/market-payee-split.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/market-payee-split.ts"),
  payeesPage: join(ROOT, "apps/console/src/app/market/payees/page.tsx"),
  chainSplitPage: join(ROOT, "apps/console/src/app/market/chain-split/page.tsx"),
  consoleTest: join(ROOT, "apps/console/tests/market-payee-split.test.ts"),
};

const failures = [];
const fail = (message) => failures.push(message);
const read = (path, label) => {
  if (!existsSync(path)) {
    fail(`${label} is missing at ${path}`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (path, label) => {
  const text = read(path, label);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
};

const researchText = read(FILES.research, "the R452 research artefact");
if (researchText) {
  const digest = createHash("sha256").update(researchText).digest("hex");
  if (digest !== RESEARCH_SHA256) {
    fail(`${RESEARCH_FILE} hashes ${digest}, expected the committed R452 sha256 ${RESEARCH_SHA256}`);
  }
}
const research = researchText ? readJson(FILES.research, "the R452 research artefact") : null;
const artefact = readJson(FILES.artefact, "the generated split artefact");

if (artefact) {
  for (const problem of splitProblems(artefact)) fail(`artefact: ${problem}`);
}
if (research && artefact) {
  let derived = null;
  try {
    derived = derivePayeeSplit(research);
  } catch (error) {
    fail(`could not re-derive the split from R452: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (derived) {
    if (JSON.stringify(derived) !== JSON.stringify(artefact)) {
      fail("the committed split artefact does not re-derive from the committed R452 research artefact — run `node scripts/gen-market-payee-split.mjs`");
    }
  }
  // Pin the row's own numbers so a source edit cannot quietly change the published split.
  const p = artefact.population ?? {};
  const o = artefact.otherChainRead ?? {};
  const e = artefact.exposure ?? {};
  const expected = {
    baseEvmPayees: 2207,
    shippingCohort: 275,
    outsideCohort: 1932,
    outsidePaid: 1251,
    outsideUnpaid: 681,
    advertiseAnyNonBaseEvm: 37,
    payeesWithReceipt: 4,
    payeesWithNoReceipt: 677,
  };
  if (p.baseEvmPayees !== expected.baseEvmPayees) fail(`baseEvmPayees is ${String(p.baseEvmPayees)}, expected 2,207`);
  if (p.shippingCohort !== expected.shippingCohort) fail(`shippingCohort is ${String(p.shippingCohort)}, expected 275`);
  if (p.outsideCohort !== expected.outsideCohort) fail(`outsideCohort is ${String(p.outsideCohort)}, expected 1,932`);
  if (p.outsidePaid !== expected.outsidePaid) fail(`outsidePaid is ${String(p.outsidePaid)}, expected 1,251`);
  if (p.outsideUnpaid !== expected.outsideUnpaid) fail(`outsideUnpaid is ${String(p.outsideUnpaid)}, expected 681`);
  if (e.advertiseAnyNonBaseEvm !== expected.advertiseAnyNonBaseEvm) fail(`advertiseAnyNonBaseEvm is ${String(e.advertiseAnyNonBaseEvm)}, expected 37`);
  if (o.payeesWithReceipt !== expected.payeesWithReceipt) fail(`payeesWithReceipt is ${String(o.payeesWithReceipt)}, expected 4`);
  if (o.payeesWithNoReceipt !== expected.payeesWithNoReceipt) fail(`payeesWithNoReceipt is ${String(o.payeesWithNoReceipt)}, expected 677`);
}

const lib = read(FILES.lib, "the split read-side model");
if (lib) {
  if (!/market-payee-split\.generated\.json/.test(lib)) fail("the split model does not import the committed artefact");
  if (!/record\.sources\.sweep\.date/.test(lib) || !/record\.sources\.volume\.date/.test(lib)) {
    fail("the split dates helper no longer reads the sweep and volume capture dates");
  }
  if (!/splitChainScopeSentence/.test(lib) || !/splitUnreadChains/.test(lib)) {
    fail("the split model has no chain-scope/unread-chains sentence");
  }
  if (!/labels\.zeroField/.test(lib) && !/no Base-USDC receipt in the observatory's 7-day field/.test(lib)) {
    fail('the read-side model does not use the "no Base-USDC receipt in the observatory\'s 7-day field" label');
  }
  if (/no recorded payment|no transfers/i.test(lib)) {
    fail('the split model contains "no recorded payment" or "no transfers"');
  }
}

for (const [label, path] of [
  ["payee market page", FILES.payeesPage],
  ["chain-split page", FILES.chainSplitPage],
]) {
  const page = read(path, label);
  if (!page) continue;
  for (const problem of splitSurfaceProblems(page, label)) fail(problem);
  if (!new RegExp(SWEEP_DATE).test(page) && !/splitDatesLabel\(\)/.test(page)) {
    fail(`${label} does not show the sweep capture date ${SWEEP_DATE}`);
  }
  if (!new RegExp(VOLUME_DATE).test(page) && !/splitDatesLabel\(\)/.test(page)) {
    fail(`${label} does not show the volume capture date ${VOLUME_DATE}`);
  }
}

const consoleTest = read(FILES.consoleTest, "the split's console test");
if (consoleTest) {
  if (!/renderToStaticMarkup/.test(consoleTest)) fail("the console split test does not render the page");
  if (!/splitDatesLabel|2026-12-14|2026-12-16/.test(consoleTest)) fail("the console split test does not assert the capture dates");
  if (!/chain scope/i.test(consoleTest)) fail("the console split test does not assert the chain scope");
  if (!/no recorded payment|no transfers/.test(consoleTest)) fail("the console split test does not guard the banned wording");
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`check-market-payee-split: ${failure}`);
  console.error(`check-market-payee-split: ${failures.length} failure(s) — the split must render with its chain scope and both capture dates`);
  process.exit(1);
}

const p = artefact.population;
const o = artefact.otherChainRead;
console.log(
  `check-market-payee-split: ok — ${p.outsidePaid}/${p.outsideCohort} outside-cohort Base-EVM payees paid, ${p.outsideUnpaid} without a Base-USDC receipt ` +
    `(sweep ${artefact.sources.sweep.date}, volume ${artefact.sources.volume.date}); ` +
    `${artefact.exposure.advertiseAnyNonBaseEvm}/${p.outsideUnpaid} advertise a non-Base EVM chain, ` +
    `${o.payeesWithReceipt}/${p.outsideUnpaid} have a receipt on ${o.chainsRead.map((row) => row.name).join("/")}, ` +
    `${o.payeesWithNoReceipt}/${p.outsideUnpaid} have none there; unread: ${o.unreadChains.map((row) => row.label).join(", ")}`,
);

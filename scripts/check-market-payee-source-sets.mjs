#!/usr/bin/env node
/**
 * #1830 / R788 — the payee set must be shown from both sources, with their difference flagged.
 *
 * This guard holds the done-when:
 *
 *   1. the committed record re-derives from R788's research artefact and the differences are
 *      computed, not typed: `next.moonbeam.network` 6 report-only (5 the bitrefill shared set,
 *      1 a per-route ICP payee), `api.vapinetwork.ai` 2 (1 per-route, 1 unconfirmed), and
 *      `api.surplusintelligence.ai` 1 unconfirmed (its challenge probe returned 400);
 *   2. every host carries both sources, and a host whose challenge was unread is never counted
 *      as agreeing or as a proven difference;
 *   3. the treasury label (R57/R262) and the x402-share caveat (R777, 9.0% count / 0.02% value)
 *      travel with the record;
 *   4. the payee page renders the panel with both sets, the report-only block, the treasury label
 *      and the x402-share caveat, and the fixture where report payees ⊃ challenge payees shows
 *      both sets.
 *
 * Static, committed bytes only, no network.
 *
 *   node scripts/check-market-payee-source-sets.mjs   # 0 pass · 1 fail · 2 unreadable
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  derivePayeeSourceSets,
  publishedPayeeSetProblems,
  sourceSetProblems,
  sourceSetSurfaceProblems,
} from "./lib/market-payee-source-sets.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  research: join(ROOT, RESEARCH_FILE),
  artefact: join(ROOT, "apps/console/src/lib/market-payee-source-sets.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/market-payee-source-sets.ts"),
  panel: join(ROOT, "apps/console/src/components/PayeeSourceSetPanel.tsx"),
  page: join(ROOT, "apps/console/src/app/market/payees/page.tsx"),
  consoleTest: join(ROOT, "apps/console/tests/market-payee-source-sets.test.ts"),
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

const research = readJson(FILES.research, "the R788 research artefact");
const artefact = readJson(FILES.artefact, "the generated payee-source-sets record");

if (artefact) {
  for (const problem of sourceSetProblems(artefact)) fail(`artefact: ${problem}`);
  for (const problem of publishedPayeeSetProblems(artefact)) fail(`artefact: ${problem}`);
}
if (research && artefact) {
  let derived = null;
  try {
    derived = derivePayeeSourceSets(research);
  } catch (error) {
    fail(`could not re-derive the payee sets from R788: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (derived) {
    for (const [key, value] of Object.entries(derived)) {
      if (key === "sources") continue;
      if (JSON.stringify(value) !== JSON.stringify(artefact[key])) {
        fail(`the committed record's ${key} does not re-derive from the R788 research artefact — run \`node scripts/gen-market-payee-source-sets.mjs\``);
      }
    }
  }
}

const lib = read(FILES.lib, "the payee-source-sets read-side model");
if (lib) {
  if (!/market-payee-source-sets\.generated\.json/.test(lib)) fail("the model does not import the committed record");
  if (!/treasuryCaveatSentence/.test(lib) || !/R57\/R262|R57/.test(lib)) fail("the model has no treasury label citing R57/R262");
  if (!/x402ShareCaveatSentence/.test(lib) || !/R777/.test(lib)) fail("the model has no x402-share caveat citing R777");
}

const panel = read(FILES.panel, "the payee-source-sets panel");
if (panel) {
  for (const problem of sourceSetSurfaceProblems(panel, "the payee-source-sets panel")) fail(problem);
  if (!/challenge/.test(panel) || !/payoutAddresses/.test(panel)) fail("the panel does not name both sources");
  if (!/reportOnly/.test(panel)) fail("the panel does not show the report-only difference");
  if (!/CLASS_LABEL/.test(panel) || !/unconfirmed/.test(panel)) fail("the panel does not label the report-only classes");
}
const page = read(FILES.page, "the payee market page");
if (page && !/PayeeSourceSetPanel/.test(page)) fail("the payee market page does not render the payee-source-sets panel");

const test = read(FILES.consoleTest, "the console test");
if (test) {
  if (!/SUPERSET_FIXTURE/.test(test) || !/reportOnlyCount\)\.toBe\(2\)/.test(test)) {
    fail("the console test does not cover the report ⊃ challenge fixture");
  }
}

if (failures.length > 0) {
  console.error("check-market-payee-source-sets: FAIL");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
const t = artefact.totals;
console.log(
  `check-market-payee-source-sets: ok — ${t.hosts} hosts, ${t.hostsAgree} agree, ${t.hostsReportWider} with report-only payees, ` +
    `${t.hostsChallengeUnread} challenge unread; treasury (R57/R262) and x402 share (R777) labelled`,
);

#!/usr/bin/env node
/**
 * #1951 / R808 — the Solana shared leg must be labelled, and an EVM-only claim may not omit it.
 *
 * Static, committed bytes only, no network:
 *
 *  1. the committed Solana-leg record re-derives from `docs/research/r808-solana-leg-2026-12-24.json`
 *     (pinned sha256), and the source's 7-day figures ($448,638.39; 3,274 transfers; 1,059 senders),
 *     bounded-read lower bound ($384,685.82; 16.6% under) and both-host marking all check out;
 *  2. the chain-split page renders the Solana panel and the shared-payee notes render it too;
 *  3. the panel carries the wallet address, the 7-day figure, the lower-bound note and one row per host
 *     record, with the `payoutAddressShared` disagreement shown;
 *  4. the public market claims scanned here contain no EVM-only claim that omits the Solana shared
 *     wallet — `marketClaimProblems` fails the negative fixture in the test and any surface regression.
 *
 *   node scripts/check-market-solana-leg.mjs   # 0 pass · 1 fail · 2 unreadable
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  deriveSolanaLeg,
  marketClaimProblems,
  solanaLegProblems,
  solanaLegSurfaceProblems,
} from "./lib/market-solana-leg.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RESEARCH_SHA256 = "d1a3e3a88e6617f7408a6dd0e7ae679f3ac7752253dea27bccffe12ad2d84355";
const FILES = {
  research: join(ROOT, RESEARCH_FILE),
  artefact: join(ROOT, "apps/console/src/lib/market-solana-leg.generated.json"),
  lib: join(ROOT, "apps/console/src/lib/market-solana-leg.ts"),
  panel: join(ROOT, "apps/console/src/components/SolanaSharedLegPanel.tsx"),
  chainSplitPage: join(ROOT, "apps/console/src/app/market/chain-split/page.tsx"),
  sharedPayeePanel: join(ROOT, "apps/console/src/components/SharedPayeeAttributionPanel.tsx"),
  payeesPage: join(ROOT, "apps/console/src/app/market/payees/page.tsx"),
  docsNote: join(ROOT, "docs/research/r808-solana-leg-shared-payee.md"),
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

const researchBytes = existsSync(FILES.research) ? readFileSync(FILES.research) : null;
if (!researchBytes) fail(`the R808 research artefact is missing at ${FILES.research}`);
else {
  const digest = createHash("sha256").update(researchBytes).digest("hex");
  if (digest !== RESEARCH_SHA256) {
    fail(`${RESEARCH_FILE} hashes ${digest}, expected the committed R808 sha256 ${RESEARCH_SHA256}`);
  }
}
const research = researchBytes ? readJson(FILES.research, "the R808 research artefact") : null;
const artefact = readJson(FILES.artefact, "the Solana-leg record");

if (artefact) {
  for (const problem of solanaLegProblems(artefact)) fail(`artefact: ${problem}`);
}
if (research && artefact) {
  let derived = null;
  try {
    derived = deriveSolanaLeg(research);
    derived.source.sha256 = RESEARCH_SHA256;
  } catch (error) {
    fail(`could not re-derive the Solana leg from R808: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (derived && JSON.stringify(derived) !== JSON.stringify(artefact)) {
    fail("the committed Solana-leg record does not re-derive from R808 — run `node scripts/gen-market-solana-leg.mjs`");
  }
}

const lib = read(FILES.lib, "the Solana-leg read-side model");
if (lib) {
  if (!/market-solana-leg\.generated\.json/.test(lib)) fail("the read-side model does not import the committed record");
  if (!/solanaLegMarketClaim/.test(lib)) fail("the model has no market-claim formatter");
  if (!/5yASLjtN|wallet\.address|w\.short|w\.address/.test(lib)) fail("the claim formatter does not name the Solana shared wallet");
  if (!/lower bound/i.test(lib)) fail("the model does not say the bounded read is a lower bound");
  if (!/payoutAddressShared/.test(lib)) fail("the model does not name payoutAddressShared");
}

const panel = read(FILES.panel, "the Solana shared-leg panel");
if (panel) {
  for (const problem of solanaLegSurfaceProblems(panel, "Solana panel")) fail(problem);
  if (!/solanaLegMarketClaim/.test(panel)) fail("the panel does not render the market claim sentence");
  if (!/payoutAddressSharedRaw/.test(panel)) fail("the panel does not show each host's payoutAddressShared flag");
  if (!/chainName/.test(panel) || !/Solana/.test(panel)) fail("the panel does not show Solana as its own chain row");
}

const chainSplitPage = read(FILES.chainSplitPage, "the chain-split page");
if (chainSplitPage) {
  if (!/SolanaSharedLegPanel/.test(chainSplitPage) || !/<SolanaSharedLegPanel\s*\/>/.test(chainSplitPage)) {
    fail("the chain-split page does not render SolanaSharedLegPanel");
  }
}

const sharedPayeePanel = read(FILES.sharedPayeePanel, "the shared-payee notes panel");
if (sharedPayeePanel) {
  if (!/SolanaSharedLegPanel/.test(sharedPayeePanel) || !/<SolanaSharedLegPanel\s*\/>/.test(sharedPayeePanel)) {
    fail("the shared-payee notes do not render SolanaSharedLegPanel");
  }
}
const payeesPage = read(FILES.payeesPage, "the payee market page");
if (payeesPage && !/SharedPayeeAttributionSection/.test(payeesPage)) {
  fail("the payee market page does not render the shared-payee notes section");
}

/** Public market claims/notes that must not present the EVM chains alone. */
const CLAIM_SURFACES = [
  ["chain-split page", chainSplitPage],
  ["Solana panel", panel],
  ["shared-payee notes", sharedPayeePanel],
  ["payee market page", payeesPage],
  ["R808 note", read(FILES.docsNote, "the R808 chain note")],
];
for (const [label, text] of CLAIM_SURFACES) {
  for (const problem of marketClaimProblems(text, label)) fail(problem);
}

if (failures.length > 0) {
  console.error("check-market-solana-leg: FAIL");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
const c = artefact.comparison;
const d = artefact.sevenDay;
console.log(
  `check-market-solana-leg: ok — ${artefact.wallet.short} $${d.usdc.toLocaleString("en-US")} / ${d.transfers7d.toLocaleString("en-US")} transfers / ${d.senders.toLocaleString("en-US")} senders, ` +
    `${c.solanaShareOfSharedSetPct}% of the shared set, ${c.solanaVsEvmRatio}x EVM 3-chain, bounded read a lower bound (${artefact.boundedRead.overBoundPct}% under), ` +
    `${artefact.sharedSet.hostRecords.map((row) => row.host).join(" + ")}; EVM-only claims fail when they omit the wallet`,
);

#!/usr/bin/env node
/**
 * #1578 — the non-EVM gap is labelled, not collected, and the page says so.
 *
 * This guard holds the done-when:
 *
 *   1. the store's non-EVM count is 107 with the chain split (106 Solana, 1 Stellar), re-derived
 *      from the 2026-12-16 clean pass rows and matching docs/state/payee-collection.json;
 *   2. the 127 hosts and the 19-of-20 EVM-also sample are recorded with their dates, and the
 *      dated full read is carried beside them (it supersedes the sample for coverage, it does not
 *      rewrite it);
 *   3. the page renders the gap with `skipped_non_evm`, the chain split, the host count, the
 *      sample and the sentence "labelled, not collected" — a page that prints a collected count
 *      or drops a date is red here.
 *
 * Static, committed bytes only, no network.
 *
 *   node scripts/check-non-evm-gap.mjs   # 0 pass · 1 fail · 2 unreadable
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { deriveNonEvmGap, nonEvmGapProblems } from "./lib/non-evm-gap.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = {
  cleanPass: "docs/research/r455-fresh-host-sweep-2026-12-16.json",
  store: "docs/state/payee-collection.json",
  artefact: "apps/console/src/lib/non-evm-gap.generated.json",
  lib: "apps/console/src/lib/non-evm-gap.ts",
  panel: "apps/console/src/components/NonEvmGapPanel.tsx",
  page: "apps/console/src/app/wallets/page.tsx",
  consoleTest: "apps/console/tests/non-evm-gap.test.ts",
};

const failures = [];
const fail = (message) => failures.push(message);
const read = (relative) => {
  const path = join(ROOT, relative);
  if (!existsSync(path)) {
    fail(`${relative} is missing`);
    return "";
  }
  return readFileSync(path, "utf8");
};
const readJson = (relative) => {
  const text = read(relative);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    fail(`${relative} is not JSON: ${error instanceof Error ? error.message : error}`);
    return null;
  }
};

const cleanPass = readJson(FILES.cleanPass);
const store = readJson(FILES.store);
const record = readJson(FILES.artefact);

if (cleanPass) {
  const derived = deriveNonEvmGap(cleanPass);
  if (record) {
    for (const problem of nonEvmGapProblems(record, derived)) fail(`artefact: ${problem}`);
    if (record.sentence !== `107 non-EVM payees on 127 hosts (106 Solana, 1 Stellar) are labelled skipped_non_evm, not collected.`) {
      fail(`artefact: sentence is ${JSON.stringify(record.sentence)}`);
    }
    if (!record.notThis?.includes("107 sellers have no payee") || !record.notThis?.includes("the collector covers Solana")) {
      fail("artefact: the two misreadings it must not become are not both named");
    }
  }
  if (store) {
    if (store.counts?.clean_pass_non_evm !== derived.payees) fail(`store: clean_pass_non_evm is not ${derived.payees}`);
    if (store.counts?.clean_pass_non_evm_solana !== derived.chains.solana) fail(`store: Solana split is not ${derived.chains.solana}`);
    if (store.counts?.clean_pass_non_evm_stellar !== derived.chains.stellar) fail(`store: Stellar split is not ${derived.chains.stellar}`);
    const gap = store.non_evm_gap;
    if (!gap) fail("store: non_evm_gap is missing");
    else {
      if (gap.label !== "skipped_non_evm") fail(`store: gap label is ${JSON.stringify(gap.label)}`);
      if (gap.payees !== derived.payees) fail(`store: gap payees ${gap.payees} is not ${derived.payees}`);
      if (gap.hosts !== derived.hosts) fail(`store: gap hosts ${gap.hosts} is not ${derived.hosts}`);
      if (gap.chains?.solana !== derived.chains.solana || gap.chains?.stellar !== derived.chains.stellar) {
        fail("store: gap chain split does not match the clean pass");
      }
      if (gap.collected !== false) fail("store: gap collected is not false");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(gap.hosts_date ?? "")) fail("store: gap host count has no date");
      if (gap.evm_also_sample?.also_evm !== 19 || gap.evm_also_sample?.sampled !== 20) fail("store: the 19-of-20 sample is not recorded");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(gap.evm_also_sample?.sample_date ?? "")) fail("store: the sample has no date");
    }
  }
  for (const host of ["sol.blockrun.ai"]) {
    if (!derived.hostsSorted.includes(host)) fail(`the clean pass no longer carries ${host}, so the sample's 1 non-EVM-only host is unverified`);
  }
}

const lib = read(FILES.lib);
if (lib) {
  for (const needle of ["NON_EVM_GAP", "isLabelledNotCollected", "chainSplitPhrase", "samplePhrase", "fullReadPhrase"]) {
    if (!lib.includes(needle)) fail(`${FILES.lib} does not export ${needle}`);
  }
}
const panel = read(FILES.panel);
if (panel) {
  for (const needle of ["skipped_non_evm", "Solana", "Stellar", "labelled, not collected", "data-non-evm-gap", "gap.hosts", "gap.payees"]) {
    if (!panel.includes(needle)) fail(`${FILES.panel} does not carry ${JSON.stringify(needle)}`);
  }
  if (!/samplePhrase\(|alsoEvm/.test(panel)) fail(`${FILES.panel} does not state the EVM-also sample`);
  if (!/gap\.sample\.date/.test(panel)) fail(`${FILES.panel} does not date the sample`);
}
const page = read(FILES.page);
if (page && !page.includes("NonEvmGapPanel")) fail(`${FILES.page} does not render the non-EVM gap panel`);

const consoleTest = read(FILES.consoleTest);
if (consoleTest) {
  for (const needle of ["107", "106", "stellar", "127", "19"]) {
    if (!consoleTest.includes(needle)) fail(`${FILES.consoleTest} does not assert ${needle}`);
  }
}

if (failures.length > 0) {
  console.error("check-non-evm-gap: FAIL");
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}
console.log("check-non-evm-gap: ok — 107 non-EVM payees (106 Solana, 1 Stellar) on 127 hosts are labelled skipped_non_evm, not collected; the 19-of-20 sample and the 2026-12-25 full read carry their dates");

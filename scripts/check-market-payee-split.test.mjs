/**
 * #1557 / R452 — the split guard's negative cases.
 *
 * A split record without either capture date, without its chain scope or unread chains, or labelled
 * "no recorded payment" must fail; a rendered surface that prints the split without its dates or its
 * chain-scope marker must fail too. Offline, committed bytes only.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  RESEARCH_FILE,
  ZERO_FIELD_LABEL,
  derivePayeeSplit,
  splitProblems,
  splitSurfaceProblems,
} from "./lib/market-payee-split.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const research = JSON.parse(readFileSync(join(ROOT, RESEARCH_FILE), "utf8"));
const record = derivePayeeSplit(research);

const validSurface = `
  import { splitDatesLabel, splitChainScopeSentence, splitHeadlineSentence, splitOtherChainSentence, splitZeroFieldSentence } from "@/lib/market-payee-split";
  <section data-payee-split>
    <h2>{splitHeadlineSentence()}</h2>
    <p data-payee-split-dates={splitDatesLabel()}>{splitDatesLabel()}</p>
    <p data-payee-split-chain-scope={splitChainScopeSentence()}>{splitChainScopeSentence()}</p>
    <p>{splitOtherChainSentence()}</p>
    <p>{splitZeroFieldSentence()}</p>
  </section>
`;

test("the committed split record derives cleanly from R452", () => {
  assert.deepEqual(splitProblems(record), []);
  assert.equal(record.population.outsidePaid, 1251);
  assert.equal(record.population.outsideUnpaid, 681);
  assert.equal(record.exposure.advertiseAnyNonBaseEvm, 37);
  assert.equal(record.otherChainRead.payeesWithReceipt, 4);
  assert.equal(record.otherChainRead.payeesWithNoReceipt, 677);
  assert.equal(record.labels.zeroField, ZERO_FIELD_LABEL);
});

test("a split without either capture date fails", () => {
  const noSweep = structuredClone(record);
  delete noSweep.sources.sweep.date;
  assert.ok(splitProblems(noSweep).some((problem) => /sweep capture date/i.test(problem)), splitProblems(noSweep).join("\n"));

  const noVolume = structuredClone(record);
  delete noVolume.sources.volume.date;
  assert.ok(splitProblems(noVolume).some((problem) => /volume capture date/i.test(problem)), splitProblems(noVolume).join("\n"));

  const swapped = structuredClone(record);
  swapped.sources.sweep.date = "2026-12-16";
  assert.ok(splitProblems(swapped).some((problem) => /sweep date/i.test(problem)), splitProblems(swapped).join("\n"));
});

test("a split without its chain scope or unread chains fails", () => {
  const noChain = structuredClone(record);
  noChain.otherChainRead.chainsRead = noChain.otherChainRead.chainsRead.filter((row) => row.name !== "Optimism");
  assert.ok(splitProblems(noChain).some((problem) => /Optimism/.test(problem)), splitProblems(noChain).join("\n"));

  const noUnread = structuredClone(record);
  noUnread.otherChainRead.unreadChains = noUnread.otherChainRead.unreadChains.filter((row) => row.label !== "Solana");
  assert.ok(splitProblems(noUnread).some((problem) => /Solana/.test(problem)), splitProblems(noUnread).join("\n"));
});

test("a label that says no recorded payment fails, and the closing arithmetic must hold", () => {
  const banned = structuredClone(record);
  banned.labels.zeroField = "no recorded payment";
  assert.ok(splitProblems(banned).some((problem) => /no recorded payment|zero-field label/i.test(problem)), splitProblems(banned).join("\n"));

  const unclosed = structuredClone(record);
  unclosed.population.outsidePaid += 1;
  assert.ok(splitProblems(unclosed).some((problem) => /does not close/i.test(problem)), splitProblems(unclosed).join("\n"));
});

test("a rendered split without its dates or chain scope fails the surface guard", () => {
  assert.deepEqual(splitSurfaceProblems(validSurface, "valid"), []);

  const noDates = validSurface.replace("data-payee-split-dates={splitDatesLabel()}", "data-payee-split-dates");
  assert.ok(splitSurfaceProblems(noDates, "no-dates").some((problem) => /dates marker/i.test(problem)));

  const noChain = validSurface.replace("data-payee-split-chain-scope={splitChainScopeSentence()}", "data-payee-split-chain-scope");
  assert.ok(splitSurfaceProblems(noChain, "no-chain").some((problem) => /chain-scope marker/i.test(problem)));

  const bannedWording = `${validSurface}\n<p>These hosts have no recorded payment anywhere.</p>`;
  assert.ok(splitSurfaceProblems(bannedWording, "banned").some((problem) => /without naming the chain/i.test(problem)));

  const bannedTransfers = `${validSurface}\n<p>The tail shows no transfers.</p>`;
  assert.ok(splitSurfaceProblems(bannedTransfers, "banned-transfers").some((problem) => /without naming the chain/i.test(problem)));
});

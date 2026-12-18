import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PricingPage from "@/app/pricing/page";
import { INCOMING, assertClassified, formatSentence, type IncomingSnapshot } from "@/lib/payments-incoming";

/**
 * The pricing page is where a reader asks whether anyone has paid us (#490). These tests pin the measured
 * numbers to the committed snapshot, and fail when a payer appears without a classification.
 *
 * The numbers are deliberately literal. A regenerated snapshot with a different result should make this test
 * fail until someone acknowledges the change — that is the difference between a claim and a measurement.
 */
const EXPECTED = {
  transfers: 205,
  ours: 205,
  external: 0,
  unattributed: 0,
  amountUsdc: "0.410000",
  days: 30,
  fromBlock: 53_222_129,
  toBlock: 63_176_146,
  generatedOn: "2026-11-28",
};

const html = renderToStaticMarkup(createElement(PricingPage));

describe("incoming payments snapshot", () => {
  it("pins the measured counts, total and window", () => {
    expect(INCOMING.counts.transfers30d).toBe(EXPECTED.transfers);
    expect(INCOMING.counts.ours).toBe(EXPECTED.ours);
    expect(INCOMING.counts.external).toBe(EXPECTED.external);
    expect(INCOMING.counts.unattributed).toBe(EXPECTED.unattributed);
    expect(INCOMING.counts.transfers30d).toBe(INCOMING.counts.ours + INCOMING.counts.external);
    expect(INCOMING.totals.amountUsdc).toBe(EXPECTED.amountUsdc);
    expect(INCOMING.window.days).toBe(EXPECTED.days);
    expect(INCOMING.window.fromBlock).toBe(EXPECTED.fromBlock);
    expect(INCOMING.window.toBlock).toBe(EXPECTED.toBlock);
    expect(INCOMING.generatedAt.startsWith(EXPECTED.generatedOn)).toBe(true);
  });

  it("shows no external payment yet, and says 'none' rather than inventing a date", () => {
    expect(INCOMING.lastExternal).toBeNull();
    expect(formatSentence()).toBe(
      "205 transfers to our payee in the last 30 days: 205 ours, 0 external. Last external payment: none.",
    );
  });

  it("contains the 0.002000 USDC transfer that prompted the row, from a named wallet of ours", () => {
    const transfer = INCOMING.transfers30d.find((row) => row.block === 63_085_963);
    expect(transfer).toBeDefined();
    expect(transfer).toMatchObject({
      tx: "0xa6faea6ccb4362e59b9a8227953988041c699cd2195dbf139276319aa9084cf3",
      at: "2026-11-27T19:26:08.000Z",
      payer: "0xc64a71e150cd21ebc4b12695850bed6b067743bc",
      bucket: "ours",
      amountAtomic: "2000",
      amountUsdc: "0.002000",
    });
  });

  it("classifies every transfer against the published list", () => {
    expect(() => assertClassified(INCOMING)).not.toThrow();
    for (const transfer of INCOMING.transfers30d) {
      expect(["ours", "external"]).toContain(transfer.bucket);
      expect(transfer.payer).toMatch(/^0x[0-9a-f]{40}$/);
    }
  });

  it("fails when an unclassified payer appears", () => {
    const unclassified = JSON.parse(JSON.stringify(INCOMING)) as IncomingSnapshot;
    unclassified.transfers30d[0].bucket = "guessed" as IncomingSnapshot["transfers30d"][number]["bucket"];
    expect(() => assertClassified(unclassified)).toThrow(/unclassified bucket/);

    const mismatched = JSON.parse(JSON.stringify(INCOMING)) as IncomingSnapshot;
    mismatched.transfers30d[0].payer = "0x000000000000000000000000000000000000dEaD";
    mismatched.transfers30d[0].bucket = "ours";
    expect(() => assertClassified(mismatched)).toThrow(/is external/);
  });

  it("classifies a transfer with an unknown payer as external, not a third bucket", () => {
    const unreadable = JSON.parse(JSON.stringify(INCOMING)) as IncomingSnapshot;
    unreadable.transfers30d[0].payer = null;
    unreadable.transfers30d[0].bucket = "external";
    unreadable.counts.ours -= 1;
    unreadable.counts.external += 1;
    unreadable.counts.unattributed = 1;
    expect(() => assertClassified(unreadable)).not.toThrow();

    const unreadableButOurs = JSON.parse(JSON.stringify(INCOMING)) as IncomingSnapshot;
    unreadableButOurs.transfers30d[0].payer = null;
    unreadableButOurs.transfers30d[0].bucket = "ours";
    unreadableButOurs.counts.unattributed = 1;
    expect(() => assertClassified(unreadableButOurs)).toThrow(/no payer but bucket ours/);
  });

  it("classifies a transfer from our own payer as ours", () => {
    const own = INCOMING.knownPayers[0].address;
    const snapshot = JSON.parse(JSON.stringify(INCOMING)) as IncomingSnapshot;
    snapshot.transfers30d[0].payer = own;
    snapshot.transfers30d[0].bucket = "ours";
    expect(() => assertClassified(snapshot)).not.toThrow();

    const mislabelled = JSON.parse(JSON.stringify(INCOMING)) as IncomingSnapshot;
    mislabelled.transfers30d[0].payer = own;
    mislabelled.transfers30d[0].bucket = "external";
    expect(() => assertClassified(mislabelled)).toThrow(/is ours/);
  });

  it("derives the sentence from the counts, so a different count changes it", () => {
    const changed = JSON.parse(JSON.stringify(INCOMING)) as IncomingSnapshot;
    changed.counts.ours -= 2;
    changed.counts.external += 2;
    changed.lastExternal = {
      date: "2026-11-27",
      at: "2026-11-27T00:00:00.000Z",
      tx: "0x" + "1".repeat(64),
      payer: "0x000000000000000000000000000000000000dEaD",
    };
    expect(formatSentence(changed)).toContain("2 external");
    expect(formatSentence(changed)).toContain("Last external payment: 2026-11-27.");
    expect(formatSentence(changed)).not.toBe(formatSentence());

    changed.counts.unattributed = 1;
    expect(formatSentence(changed)).toContain("2 external (1 with no readable payer)");
  });
});

describe("the pricing page states it, with the list visible", () => {
  it("renders the exact sentence from the classifier's output", () => {
    expect(html).toContain(formatSentence());
    expect(html).toContain("0 external");
    expect(html).toContain("Last external payment: none.");
  });

  it("puts the explorer consequence on the same page as the counts", () => {
    expect(html).toContain("tx_count");
    expect(html).toContain("quoting that number as demand would be quoting ourselves");
  });

  it("shows the addresses it treats as ours, so a reader can check the list", () => {
    for (const payer of INCOMING.knownPayers) {
      expect(html).toContain(payer.address);
    }
    expect(html).toContain("data/payments/known-payers.json");
  });
});

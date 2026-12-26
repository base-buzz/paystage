import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import ChainSplitPage from "@/app/market/chain-split/page";
import { NonFleetBuyerPanel } from "@/components/NonFleetBuyerPanel";
import { NonFleetBuyerClassPanel } from "@/components/board-site/NonFleetBuyerClassPanel";
import CAPTURE from "@/lib/market-non-fleet-buyers.generated.json";
import {
  NOT_FLEET_SENTENCE,
  NOT_ONE_OFF_SENTENCE,
  NON_FLEET_BUYERS,
  assertNonFleetBuyerTraceable,
  nonFleetBuyerClassContext,
  nonFleetBuyerHeadline,
  nonFleetBuyerSourceSentence,
  unmappedPayeesSentence,
  type NonFleetBuyerRecord,
} from "@/lib/market-non-fleet-buyers";

/**
 * #1851 / R810 — the 68 neither-payee senders are a market class: multi-seller buyers, not a
 * fleet and not one-off. The counts are pinned from the committed capture here so the class copy
 * and the capture cannot drift apart.
 */
const EXPECTED_FIGURES = {
  senders: 68,
  distinct_payees: 328,
  transfers: 615,
  median_payees_per_sender: 7,
  senders_with_one_payee: 0,
  payees_in_sweep_map: 278,
  unmapped_payees: 50,
  hosts: 1129,
};

/** The named top payees of R810, in the capture's order (hosts joined for the comparison). */
const EXPECTED_TOP_PAYEES: [string, number][] = [
  ["api.kadec0.xyz", 23],
  ["api.teppi.xyz", 21],
  ["blockrun.ai", 19],
  ["agent.pocket.network", 16],
  ["api.aidress.ai / x402.ottoai.services", 15],
  ["agent402.tools", 15],
  ["api.exa.ai", 14],
  ["api.chainmarket-api.workers.dev / api.companyrecords-api.workers.dev / api.fadeandco.workers.dev", 13],
  ["api.bitrefill.com", 10],
  ["api.losbeto.xyz / losbeto-production-dd7c.up.railway.app", 9],
  ["vibesprings.net", 7],
  ["enrichx402.com / stableenrich.dev", 7],
  ["api-staging.vapinetwork.ai", 7],
  ["api.oblique.markets", 6],
  ["llmrt-companion.manhliemcn4euwlu.workers.dev", 6],
];

function cloneCapture(): NonFleetBuyerRecord {
  return JSON.parse(JSON.stringify(CAPTURE)) as unknown as NonFleetBuyerRecord;
}

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&mdash;/g, "—")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1851 the 68 neither-payee senders are multi-seller buyers", () => {
  it("pins the class and every figure from the R810 capture", () => {
    expect(NON_FLEET_BUYERS.figures).toEqual(EXPECTED_FIGURES);
    expect(NON_FLEET_BUYERS.class.id).toBe("multi-seller-buyer");
    expect(NON_FLEET_BUYERS.class.label).toBe("multi-seller buyers");
    expect(NON_FLEET_BUYERS.row).toBe(1851);
    expect(NON_FLEET_BUYERS.subject).toBe("R810");
    expect(NON_FLEET_BUYERS.measured_on).toBe("2026-12-21");
    expect(NON_FLEET_BUYERS.captured_at).toBe("2026-12-21T08:15:47.699127+00:00");
    expect(NON_FLEET_BUYERS.source.file).toContain("r810-non-fleet-buyers-payees-2026-12-21.json");
    expect(NON_FLEET_BUYERS.source.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(NON_FLEET_BUYERS.source.inputs.map((input) => input.at.slice(0, 10))).toEqual([
      "2026-12-21",
      "2026-12-20",
    ]);
  });

  it("states the class is not a fleet and not one-off, with the fleet context named", () => {
    expect(NOT_FLEET_SENTENCE).toMatch(/not a fleet/i);
    expect(NOT_ONE_OFF_SENTENCE).toMatch(/not one-off/i);
    expect(NON_FLEET_BUYERS.class.definition).toContain("many distinct sellers");
    expect(nonFleetBuyerHeadline()).toContain(
      "The 68 neither-payee senders are multi-seller buyers: 328 distinct payees over 615 sender→payee links",
    );
    expect(nonFleetBuyerHeadline()).toContain("median of 7 payees each (0 pay just one)");
    expect(nonFleetBuyerHeadline()).toContain("278 of the 328 payees map to 1,129 hosts");
    const context = nonFleetBuyerClassContext();
    expect(context).toContain("266 senders");
    expect(context).toContain("195 pay both fleet payees");
    expect(context).toContain("192 hourly pair-payers — the fleet");
    expect(context).toContain("71 do not pay both");
    expect(context).toContain("68 pay neither fleet payee (this class)");
    expect(context).toContain("3 pay clashofcoins only");
  });

  it("pins the named top payees and their sender counts", () => {
    expect(NON_FLEET_BUYERS.top_payees.map((entry) => [entry.hosts.join(" / "), entry.transfers])).toEqual(
      EXPECTED_TOP_PAYEES,
    );
    expect(NON_FLEET_BUYERS.top_payees[0].payee).toBe("0x4df66b6c140778fe0717880a7c6dde5ea53acdea");
    expect(NON_FLEET_BUYERS.units.transfers).toContain("distinct sender→payee links");
    expect(NON_FLEET_BUYERS.units.transfers).toContain("895 rows");
  });

  it("surfaces the 50 unmapped payees as a list, with what unmapped means", () => {
    expect(NON_FLEET_BUYERS.unmapped.count).toBe(50);
    expect(NON_FLEET_BUYERS.unmapped.payees).toHaveLength(50);
    expect(new Set(NON_FLEET_BUYERS.unmapped.payees).size).toBe(50);
    expect(NON_FLEET_BUYERS.unmapped.payees).toEqual([...NON_FLEET_BUYERS.unmapped.payees].sort());
    for (const address of NON_FLEET_BUYERS.unmapped.payees) {
      expect(address).toMatch(/^0x[0-9a-f]{40}$/);
    }
    for (const entry of NON_FLEET_BUYERS.top_payees) {
      expect(NON_FLEET_BUYERS.unmapped.payees).not.toContain(entry.payee);
    }
    expect(NON_FLEET_BUYERS.unmapped.definition).toContain("not in the 2026-12-20 host sweep");
    expect(NON_FLEET_BUYERS.unmapped.definition).toContain("unlabelled sellers or non-x402 addresses");
    expect(NON_FLEET_BUYERS.unmapped.definition).toContain("not a separate market");
    expect(unmappedPayeesSentence()).toContain("50 of the 328 payees are unmapped");
    expect(unmappedPayeesSentence()).toContain("gap in the host join, not a separate market");
    expect(NON_FLEET_BUYERS.unmapped.list_derivation).toContain("re-derived");
    expect(NON_FLEET_BUYERS.unmapped.list_derived_on).toBe("2026-12-26");
  });

  it("carries the source and capture date in the rendered panel", () => {
    const markup = renderToStaticMarkup(createElement(NonFleetBuyerPanel));
    const text = textOf(markup);
    expect(markup).toContain('data-non-fleet-class="multi-seller-buyer"');
    expect(markup).toContain('data-non-fleet-capture-date="2026-12-21"');
    expect(text).toContain("multi-seller buyers");
    expect(text).toContain("Not a fleet and not one-off.");
    expect(text).toContain("328");
    expect(text).toContain("1,129");
    expect(text).toContain("278");
    expect(text).toContain("50 unmapped payees");
    expect(text).toContain("R810");
    expect(text).toContain("2026-12-21");
    expect(text).toContain("api.kadec0.xyz");
    for (const address of NON_FLEET_BUYERS.unmapped.payees) {
      expect(markup).toContain(address);
    }
    expect(nonFleetBuyerSourceSentence()).toContain("Source: R810, measured 2026-12-21");
    expect(nonFleetBuyerSourceSentence()).toContain("the R810 capture recorded the count, not the list");
  });

  it("renders the class on both market pages and the board fleet/buyer surfaces", () => {
    const payeesPage = renderToStaticMarkup(createElement(PayeeMarketPage));
    expect(payeesPage).toContain("data-non-fleet-buyers");
    expect(payeesPage).toContain("multi-seller buyers");
    const chainSplit = renderToStaticMarkup(createElement(ChainSplitPage));
    expect(chainSplit).toContain("data-non-fleet-buyers");
    const boardPanel = renderToStaticMarkup(createElement(NonFleetBuyerClassPanel));
    expect(boardPanel).toContain("data-non-fleet-buyers");
    expect(textOf(boardPanel)).toContain("Not a fleet and not one-off.");
    expect(textOf(boardPanel)).toContain("50 unmapped payees");
    expect(textOf(boardPanel)).toContain("api.bitrefill.com");
    expect(textOf(boardPanel)).toContain("Show the 50 unmapped payee addresses");
  });
});

describe("#1851 the guard is red when the class loses its provenance or its parts disagree", () => {
  it("passes the committed capture", () => {
    expect(() => assertNonFleetBuyerTraceable()).not.toThrow();
  });

  it("throws when the source hash is missing", () => {
    const record = cloneCapture();
    record.source.sha256 = "";
    expect(() => assertNonFleetBuyerTraceable(record)).toThrow(/source\.sha256/);
  });

  it("throws when the capture date is missing", () => {
    const record = cloneCapture();
    record.measured_on = "";
    expect(() => assertNonFleetBuyerTraceable(record)).toThrow(/measured_on/);
  });

  it("throws when mapped + unmapped does not equal the distinct payees", () => {
    const record = cloneCapture();
    record.figures.unmapped_payees = 49;
    expect(() => assertNonFleetBuyerTraceable(record)).toThrow(/does not equal the 328 distinct payees/);
  });

  it("throws when the class is relabelled as a fleet or one-off", () => {
    const record = cloneCapture();
    record.class.label = "the fleet";
    expect(() => assertNonFleetBuyerTraceable(record)).toThrow(/class\.label/);
    const other = cloneCapture();
    other.class.not_one_off = "Some of them are one-off buyers.";
    expect(() => assertNonFleetBuyerTraceable(other)).toThrow(/not_one_off/);
  });

  it("throws when a one-payee sender is admitted or the unmapped list loses an address", () => {
    const record = cloneCapture();
    record.figures.senders_with_one_payee = 1;
    expect(() => assertNonFleetBuyerTraceable(record)).toThrow(/senders_with_one_payee/);
    const list = cloneCapture();
    list.unmapped.payees = list.unmapped.payees.slice(1);
    expect(() => assertNonFleetBuyerTraceable(list)).toThrow(/holds 49 addresses/);
  });
});

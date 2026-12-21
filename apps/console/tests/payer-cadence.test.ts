import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PayeeMarketPage from "@/app/market/payees/page";
import { PayeeCadencePanel } from "@/components/board-site/PayeeCadencePanel";
import { PayeeCohortPanel } from "@/components/PayeeCohortPanel";
import {
  PAYER_CADENCE,
  assertPayerCadenceTraceable,
  cadenceForPayee,
  payeeCadenceSentence,
  payerCadenceDefinitionsSentence,
} from "@/lib/payer-cadence";
import { PAYEE_COHORTS, type PayeeCohortArtifact } from "@/lib/payee-cohorts";

const AX1 = "0x7284d41b5b852f2bd4c99bdf95043d84452d299c";
const CLASH = "0x8b29dabd6fbb5a09dacbc7978eaed66a8540721d";

function text(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/\s+/g, " ")
    .trim();
}

describe("#1823 payer-cadence class beside every payer count and in the market definitions", () => {
  it("re-derives the cadence read over the same window as the 59-payee cohort", () => {
    expect(() => assertPayerCadenceTraceable()).not.toThrow();
    expect(PAYER_CADENCE.window.fromIso).toBe(PAYEE_COHORTS.window.fromIso);
    expect(PAYER_CADENCE.window.toIso).toBe(PAYEE_COHORTS.window.toIso);
    expect(PAYER_CADENCE.payees).toHaveLength(PAYEE_COHORTS.scope.payees);
    expect(PAYER_CADENCE.summary.sendersRead).toBe(266);
    expect(PAYER_CADENCE.summary.scheduledSenders).toBe(197);
    expect(PAYER_CADENCE.summary.burstySenders).toBe(69);
    expect(PAYER_CADENCE.summary.scheduledTransfers).toBe(53066);
    expect(PAYER_CADENCE.summary.burstyTransfers).toBe(701);
    expect(PAYER_CADENCE.payees.reduce((sum, row) => sum + row.scheduledCalls, 0)).toBe(
      PAYER_CADENCE.summary.scheduledCallsToCohort,
    );
    expect(PAYER_CADENCE.payees.reduce((sum, row) => sum + row.burstyCalls, 0)).toBe(
      PAYER_CADENCE.summary.burstyCallsToCohort,
    );
  });

  it("labels the two scheduled-fleet payees with equal per-payee counts and one price each", () => {
    const ax1 = cadenceForPayee(AX1);
    const clash = cadenceForPayee(CLASH);
    expect(ax1?.cadenceClass).toBe("scheduled-fleet");
    expect(clash?.cadenceClass).toBe("scheduled-fleet");
    expect(ax1?.scheduledPayers).toBe(192);
    expect(clash?.scheduledPayers).toBe(192);
    expect(ax1?.scheduledCalls).toBe(26352);
    expect(clash?.scheduledCalls).toBe(26352);
    expect(ax1?.scheduledSinglePriceUsd).toBe(0.01);
    expect(clash?.scheduledSinglePriceUsd).toBe(0.02);
    expect(payeeCadenceSentence(ax1!)).toContain("scheduled fleet");
    expect(payeeCadenceSentence(ax1!)).toContain("26,352 calls");
    expect(cadenceForPayee("0x0000000000000000000000000000000000000001")).toBeNull();
  });

  it("states the machine-cadence rule and the calls-not-independent-customers definition", () => {
    const definitions = payerCadenceDefinitionsSentence();
    expect(definitions).toMatch(/18,000 Base blocks = 1 hour/);
    expect(definitions).toMatch(/equal per-payee counts/);
    expect(definitions).toMatch(/one price per payee/);
    expect(definitions).toMatch(/not as independent customers/);
  });

  it("renders the class, wallets and call count beside every payee's wallet count on /market/payees", () => {
    const markup = renderToStaticMarkup(createElement(PayeeMarketPage));
    const section = markup.slice(markup.indexOf("data-payee-cohorts"), markup.indexOf("data-repeat-payers"));
    expect(section).toContain("data-payee-cadence-scope");
    expect(section).toContain("cadence read:");
    for (const row of PAYER_CADENCE.payees) {
      expect(section).toContain(`data-payee-cadence-payee="${row.payee}"`);
      expect(section).toContain(`data-payee-cadence-class="${row.cadenceClass}"`);
    }
    const ax1Row = section.slice(section.indexOf(`data-payee-cohort-payee="${AX1}"`), section.indexOf("</tr>", section.indexOf(`data-payee-cohort-payee="${AX1}"`)));
    expect(ax1Row).toContain('data-payee-cadence-class="scheduled-fleet"');
    expect(ax1Row).toContain('data-payee-cadence-calls="26352"');
    expect(text(ax1Row)).toContain("scheduled fleet");
    expect(text(ax1Row)).toContain("26,352 calls at $0.01 each");
    expect(text(section)).toContain("not as independent customers");
  });

  it("renders the cadence class on the 402board payee page and names an unmeasured payee", () => {
    const ax1Markup = renderToStaticMarkup(createElement(PayeeCadencePanel, { address: AX1 }));
    expect(ax1Markup).toContain('data-payee-cadence');
    expect(ax1Markup).toContain('data-payer-cadence-class="scheduled-fleet"');
    expect(ax1Markup).toContain('data-payer-cadence-calls="26352"');
    expect(text(ax1Markup)).toContain("machine cadence");
    expect(text(ax1Markup)).toContain("calls, not as independent customers");
    const unknown = renderToStaticMarkup(
      createElement(PayeeCadencePanel, { address: "0x0000000000000000000000000000000000000001" }),
    );
    expect(unknown).toContain('data-payer-cadence-class="not-measured"');
    expect(text(unknown)).toContain("Not in the cadence read");
    expect(text(unknown)).toContain("not zero demand");
  });

  it("refuses a cadence artifact whose window or class arithmetic drifts", () => {
    const wrongWindow: typeof PAYER_CADENCE = {
      ...PAYER_CADENCE,
      window: { ...PAYER_CADENCE.window, toIso: "2026-12-16T09:32:47.000Z" },
    };
    expect(() => assertPayerCadenceTraceable(wrongWindow, PAYEE_COHORTS)).toThrow(/window dates/i);
    const tampered: typeof PAYER_CADENCE = {
      ...PAYER_CADENCE,
      payees: PAYER_CADENCE.payees.map((row, index) =>
        index === 0 ? { ...row, scheduledCalls: row.scheduledCalls + 1 } : row,
      ),
    };
    expect(() => assertPayerCadenceTraceable(tampered, PAYEE_COHORTS)).toThrow(/scheduledCallsToCohort/i);
    const badCohort: PayeeCohortArtifact = {
      ...PAYEE_COHORTS,
      window: { ...PAYEE_COHORTS.window, fromBlock: PAYEE_COHORTS.window.fromBlock + 1 },
    };
    expect(() => assertPayerCadenceTraceable(PAYER_CADENCE, badCohort)).toThrow(/block range/i);
    expect(() => renderToStaticMarkup(createElement(PayeeCohortPanel, { artifact: badCohort }))).toThrow(/block range/i);
  });
});

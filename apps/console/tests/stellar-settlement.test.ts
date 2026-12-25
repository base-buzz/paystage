import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PayeeStellarSettlementPanel } from "@/components/board-site/PayeePanels";
import { FacilitatorDisclosurePanel } from "@/components/FacilitatorDisclosurePanel";
import { FacilitatorSettlingPanel } from "@/components/FacilitatorSettlingPanel";
import { facilitatorSettlingRows } from "@/lib/facilitator-settling";
import {
  STELLAR_NETWORK,
  STELLAR_SETTLEMENT,
  STELLAR_SETTLEMENT_LABEL,
  STELLAR_SETTLEMENT_STATEMENT,
  checkStellarSettlement,
} from "@/lib/stellar-settlement";

/**
 * #1890 — the Stellar accept is labelled payer-submitted (channel account), not facilitator-settled.
 *
 * The defect this guards: a surface listing Stellar among the facilitators, or printing the Stellar
 * receipts as if an x402 facilitator had settled them. R823's 33-transaction read found the source is
 * never the payee, is the payer only on app.heinrichstech.com's plain payment, 23 distinct sources
 * submit and no fee bump appears. The fixture is `tests/fixtures/stellar-settlement.json`.
 */
const REPO = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const fixture = JSON.parse(readFileSync(join(REPO, "apps/console/tests/fixtures/stellar-settlement.json"), "utf8")) as {
  network: string;
  settlementLabel: string;
  facilitator: string | null;
  mustPrint: string[];
  mustNotPrint: string[];
};

function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

const html = renderToStaticMarkup(createElement(PayeeStellarSettlementPanel));

describe("#1890 the Stellar accept is payer-submitted, not facilitator-settled", () => {
  it("reads the committed R823 capture, not a typed figure", () => {
    expect(STELLAR_SETTLEMENT.r581.transfers).toBe(1278);
    expect(STELLAR_SETTLEMENT.r581.senders).toBe(30);
    expect(STELLAR_SETTLEMENT.r581.payees).toBe(11);
    expect(STELLAR_SETTLEMENT.tx_sources.distinct_sources_in_sample).toBe(23);
    expect(String(STELLAR_SETTLEMENT.tx_sources.fee_bump)).toMatch(/^none/i);
    expect(String(STELLAR_SETTLEMENT.tx_sources.payee_never_the_source)).toMatch(/^true\b/);
    expect(STELLAR_NETWORK).toBe("stellar:pubnet");
  });

  it("labels the accept payer-submitted (channel account) and says it is not facilitator-settled", () => {
    expect(fixture.settlementLabel).toBe(STELLAR_SETTLEMENT_LABEL);
    expect(STELLAR_SETTLEMENT_STATEMENT).toContain("payer-submitted through a channel account");
    expect(STELLAR_SETTLEMENT_STATEMENT).toContain("not facilitator-settled");
    expect(STELLAR_SETTLEMENT_STATEMENT).toContain("no fee bump or x402 facilitator appears");
  });

  it("renders the label and every required phrase, and names no facilitator", () => {
    const body = text(html);
    expect(html).toContain(`data-stellar-label="${STELLAR_SETTLEMENT_LABEL}"`);
    expect(html).toContain(`data-stellar-network="${fixture.network}"`);
    expect(html).toContain("data-stellar-settlement");
    for (const needle of fixture.mustPrint) expect(body, needle).toContain(needle);
    for (const forbidden of fixture.mustNotPrint) expect(body, forbidden).not.toContain(forbidden);
    expect(html).not.toContain("data-stellar-facilitator");
  });

  it("passes the guard, and the guard rejects a facilitator label or a payee-as-source capture", () => {
    expect(checkStellarSettlement()).toEqual([]);
    expect(checkStellarSettlement({ label: "Stellar", source: "settled by PayAI facilitator" })).toContain("facilitator-labelled");
    const broken = {
      ...STELLAR_SETTLEMENT,
      tx_sources: { ...STELLAR_SETTLEMENT.tx_sources, payee_never_the_source: "false", fee_bump: "present" },
    };
    expect(checkStellarSettlement({}, broken)).toEqual(expect.arrayContaining(["payee-is-source", "fee-bump"]));
  });

  it("states what the sample cannot reach", () => {
    const body = text(html);
    expect(body).toContain("sample");
    expect(body).toContain("off-chain");
  });

  it("lists no Stellar entry under facilitators on the settling and disclosure surfaces", () => {
    const names = facilitatorSettlingRows().map((row) => row.facilitator).join(" ");
    expect(names).not.toMatch(/stellar/i);
    const disclosure = text(renderToStaticMarkup(createElement(FacilitatorDisclosurePanel)));
    const settling = text(renderToStaticMarkup(createElement(FacilitatorSettlingPanel)));
    expect(disclosure).not.toMatch(/stellar/i);
    expect(settling).not.toMatch(/stellar/i);
  });
});

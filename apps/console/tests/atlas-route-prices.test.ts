import { describe, expect, it } from "vitest";

import {
  ATLAS_ROUTE_PRICES,
  agreementClass,
  agreementLabel,
  agreementState,
  challengePriceLabel,
  challengeWithoutDocumentPriceRows,
  countLabel,
  disagreementRows,
  documentPriceLabel,
  sortRoutePriceRows,
  type AtlasRoutePriceRow,
} from "@/lib/atlas-route-prices";

function row(overrides: Partial<AtlasRoutePriceRow>): AtlasRoutePriceRow {
  return {
    host: "example.test",
    method: "GET",
    path: "/route",
    url: "https://example.test/route",
    docPrice: null,
    docPriceText: null,
    docPriceRaw: null,
    docCurrency: null,
    docMode: null,
    docPriceNote: null,
    challengeStatus: 402,
    challengePrice: null,
    challengePriceText: null,
    challengePriceRaw: null,
    challengeAsset: null,
    challengeAssetSymbol: null,
    challengeNetwork: null,
    challengeDecimals: null,
    challengeSource: null,
    challengeVersion: null,
    challengeAccepts: 0,
    priceAgrees: null,
    agreement: "no-document-price",
    conversionNote: null,
    capturedOn: "2026-12-15",
    ...overrides,
  };
}

describe("the committed atlas route price snapshot", () => {
  it("keeps the R428 counts and every row carries docPrice, challengePrice and priceAgrees", () => {
    expect(ATLAS_ROUTE_PRICES.source.documentsRead).toBe(100);
    expect(ATLAS_ROUTE_PRICES.source.documentsWithXPaymentInfo).toBe(78);
    expect(ATLAS_ROUTE_PRICES.source.markedPaths).toBe(7964);
    expect(ATLAS_ROUTE_PRICES.population.routeRows).toBe(40);
    expect(ATLAS_ROUTE_PRICES.population.withBothPrices).toBe(23);
    expect(ATLAS_ROUTE_PRICES.population.agrees).toBe(23);
    expect(ATLAS_ROUTE_PRICES.population.disagrees).toBe(0);
    expect(ATLAS_ROUTE_PRICES.population.challengeWithoutDocPrice).toBe(11);
    for (const entry of ATLAS_ROUTE_PRICES.rows) {
      expect(Object.prototype.hasOwnProperty.call(entry, "docPrice")).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(entry, "challengePrice")).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(entry, "priceAgrees")).toBe(true);
    }
  });

  it("11 of the 34 402 rows have no document price and still show a challenge price", () => {
    const answered = ATLAS_ROUTE_PRICES.rows.filter((entry) => entry.challengeStatus === 402);
    expect(answered).toHaveLength(34);
    const challengeOnly = challengeWithoutDocumentPriceRows(ATLAS_ROUTE_PRICES.rows);
    expect(challengeOnly).toHaveLength(11);
    expect(challengeOnly.every((entry) => entry.docPrice === null && entry.challengePrice !== null)).toBe(true);
    for (const entry of challengeOnly) {
      expect(documentPriceLabel(entry)).toBe("not declared");
      expect(challengePriceLabel(entry)).toMatch(/^\$/);
      expect(entry.priceAgrees).toBeNull();
    }
  });

  it("the two Solana rows convert raw 5000 and 20000 by the asset's six decimals", () => {
    const solana = ATLAS_ROUTE_PRICES.rows.filter(
      (entry) => entry.challengeNetwork?.startsWith("solana:") && entry.challengePrice !== null,
    );
    expect(solana.map((entry) => [entry.challengePriceRaw, entry.challengePriceText, entry.challengeDecimals])).toEqual([
      ["5000", "$0.005", 6],
      ["20000", "$0.02", 6],
    ]);
  });
});

describe("route price cell and disagreement labels", () => {
  it("a disagreement names both prices and sorts above an agreement", () => {
    const disagree = row({
      host: "disagree.test",
      docPrice: 0.01,
      docPriceText: "$0.01",
      challengePrice: 0.02,
      challengePriceText: "$0.02",
      priceAgrees: false,
      agreement: "disagrees",
    });
    const agree = row({
      host: "agree.test",
      docPrice: 0.02,
      docPriceText: "$0.02",
      challengePrice: 0.02,
      challengePriceText: "$0.02",
      priceAgrees: true,
      agreement: "agrees",
    });
    expect(agreementLabel(disagree)).toBe("DISAGREES — document $0.01, challenge $0.02");
    expect(agreementClass("disagrees")).toBe("bs-price-disagrees");
    expect(agreementState("disagrees")).toBe("disagrees");
    expect(disagreementRows([agree, disagree])).toEqual([disagree]);
    expect(sortRoutePriceRows([agree, disagree]).map((entry) => entry.host)).toEqual(["disagree.test", "agree.test"]);
  });

  it("a missing side is named rather than shown as $0", () => {
    expect(documentPriceLabel(row({ docPrice: null, docPriceText: null }))).toBe("not declared");
    expect(challengePriceLabel(row({ challengeStatus: 404, challengePriceText: null }))).toBe("no 402 (HTTP 404)");
    expect(challengePriceLabel(row({ challengeStatus: 402, challengePriceText: null, agreement: "unconverted-challenge" }))).toBe(
      "402 — not converted",
    );
    expect(agreementLabel(row({ agreement: "no-document-price" }))).toBe("no document price");
    expect(agreementLabel(row({ agreement: "no-challenge" }))).toBe("no 402 challenge");
  });

  it("formats counts without a locale-dependent formatter", () => {
    expect(countLabel(7964)).toBe("7,964");
    expect(countLabel(null)).toBe("—");
  });
});

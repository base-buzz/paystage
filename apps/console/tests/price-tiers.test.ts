import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import {
  HOST_LISTINGS_LABEL,
  PAYEE_GROUPS_LABEL,
  PRICE_TIERS,
  PRICE_TIER_ACTIVE_DEFINITION,
  auditPriceTierMarkup,
  sharePercent,
} from "@/lib/provider-resources";

/**
 * #1120 / R327 — the price-tier histogram on `/price-index`.
 *
 * The page must render, per tier, the host-listing count and the payee-group count separately, plus the share
 * of payee groups active in the 7-day window — and it must state the activity definition in words. The check
 * below fails when a rendered tier row loses either population or when the definition is missing, and a
 * fixture proves a tier with zero active payees is rendered as `0.0%` rather than a missing figure.
 */
const requireFromTest = createRequire(import.meta.url);
const { auditPriceTiers, derivePriceTiers } = requireFromTest("../../../scripts/lib/price-tiers.mjs") as {
  auditPriceTiers: (record: unknown) => string[];
  derivePriceTiers: (
    providerRecord: { source?: { capturedOn?: string; detailReadOn?: string }; providers: { host: string; priceUsd: number }[] },
    snapshotRows: { host: string; payers7d: number; income7dUsd: number; transfers7d: number }[],
  ) => unknown;
};

const ACTIVE_DEFINITION = "active = ≥1 transfer in 7 days";

const tierRowsOf = (markup: string) => [...markup.matchAll(/<li[^>]*data-price-tier-row[^>]*>([\s\S]*?)<\/li>/g)];

describe("the price-tier histogram publishes both populations and the activity definition (#1120)", () => {
  it("re-derives the committed record and closes its populations to R327's totals", () => {
    expect(PRICE_TIER_ACTIVE_DEFINITION).toBe(ACTIVE_DEFINITION);
    expect(auditPriceTiers(PRICE_TIERS)).toEqual([]);
    expect(PRICE_TIERS.population.pricedHostListings).toBe(4_723);
    expect(PRICE_TIERS.population.payeeGroups).toBe(1_310);
    expect(PRICE_TIERS.population.matchedHostListings + PRICE_TIERS.population.unmatchedHostListings).toBe(4_723);
    expect(PRICE_TIERS.tiers.reduce((sum, tier) => sum + tier.hostListings, 0)).toBe(4_723);
    expect(PRICE_TIERS.tiers.reduce((sum, tier) => sum + tier.payeeGroups, 0)).toBe(1_310);
    expect(PRICE_TIERS.tiers.reduce((sum, tier) => sum + tier.activePayeeGroups, 0)).toBeLessThanOrEqual(1_310);

    const cheap = PRICE_TIERS.tiers.find((tier) => tier.id === "le-0.001");
    const expensive = PRICE_TIERS.tiers.find((tier) => tier.id === "gt-0.05");
    expect(cheap?.activeShare).toBeCloseTo(0.9375, 4);
    expect(expensive?.activeShare).toBeCloseTo(0.5949367, 4);
  });

  it("renders a tier row with host listings, payee groups and active share — and the definition", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(auditPriceTierMarkup(markup)).toEqual([]);
    expect(markup).toMatch(/<strong[^>]*data-active-definition[^>]*>/);
    expect(markup).toContain(ACTIVE_DEFINITION);
    expect(markup).toContain("data-price-tier-histogram");

    const rows = tierRowsOf(markup);
    expect(rows).toHaveLength(PRICE_TIERS.tiers.length);
    for (const [index, row] of rows.entries()) {
      const body = row[1];
      expect(body).toContain(HOST_LISTINGS_LABEL);
      expect(body).toContain(PAYEE_GROUPS_LABEL);
      expect(body).toMatch(/data-host-listings="\d+"/);
      expect(body).toMatch(/data-payee-groups="\d+"/);
      expect(body).toMatch(/data-active-payee-groups="\d+"/);
      expect(body).toMatch(/data-active-share="[^"]+"/);
      const tier = PRICE_TIERS.tiers[index];
      expect(body).toContain(tier.hostListings.toLocaleString("en-US"));
      expect(body).toContain(tier.payeeGroups.toLocaleString("en-US"));
      expect(body).toContain(sharePercent(tier.activeShare));
    }
  });

  it("fails a rendered tier row that drops host listings or payee groups, and fails a missing definition", () => {
    const row = (fields: string) =>
      `<ul><li data-price-tier-row data-price-tier="fixture">${fields}</li></ul>`;
    const definition = `<p><strong data-active-definition>${ACTIVE_DEFINITION}</strong></p>`;
    const completeFields =
      `<span data-host-listings="2">${HOST_LISTINGS_LABEL}</span>` +
      `<span data-payee-groups="1">${PAYEE_GROUPS_LABEL}</span>` +
      `<span data-active-payee-groups="0" data-active-share="0">active share</span>`;

    expect(auditPriceTierMarkup(definition + row(completeFields))).toEqual([]);

    const noHost = definition + row(`<span>${HOST_LISTINGS_LABEL}</span><span data-payee-groups="1">${PAYEE_GROUPS_LABEL}</span><span data-active-payee-groups="0" data-active-share="0"></span>`);
    expect(auditPriceTierMarkup(noHost).join(" ")).toMatch(/tier fixture renders without a host-listing count/);

    const noPayees = definition + row(`<span data-host-listings="2">${HOST_LISTINGS_LABEL}</span><span>${PAYEE_GROUPS_LABEL}</span><span data-active-payee-groups="0" data-active-share="0"></span>`);
    expect(auditPriceTierMarkup(noPayees).join(" ")).toMatch(/tier fixture renders without a payee-group count/);

    const noShare = definition + row(`<span data-host-listings="2">${HOST_LISTINGS_LABEL}</span><span data-payee-groups="1">${PAYEE_GROUPS_LABEL}</span>`);
    expect(auditPriceTierMarkup(noShare).join(" ")).toMatch(/renders without an active share/);

    const noDefinition = row(completeFields);
    expect(auditPriceTierMarkup(noDefinition).join(" ")).toMatch(/does not render the activity definition/);

    const wrongDefinition = row(completeFields) + `<p><strong data-active-definition>active = ever transferred</strong></p>`;
    expect(auditPriceTierMarkup(wrongDefinition).join(" ")).toMatch(/activity definition reads/);
  });

  it("covers a tier with zero active payees as a rendered 0.0%, not a missing figure", () => {
    const fixture = derivePriceTiers(
      {
        source: { capturedOn: "2026-12-01", detailReadOn: "2026-12-04" },
        providers: [
          { host: "cheap-active.example", priceUsd: 0.001 },
          { host: "cheap-idle.example", priceUsd: 0.001 },
          { host: "second-tier-idle.example", priceUsd: 0.003 },
          { host: "third-tier-idle.example", priceUsd: 0.008 },
          { host: "mid-idle.example", priceUsd: 0.02 },
          { host: "high-active.example", priceUsd: 0.1 },
        ],
      },
      [
        { host: "cheap-active.example", payers7d: 2, income7dUsd: 1, transfers7d: 5 },
        { host: "cheap-idle.example", payers7d: 0, income7dUsd: 0, transfers7d: 0 },
        { host: "second-tier-idle.example", payers7d: 0, income7dUsd: 1, transfers7d: 0 },
        { host: "third-tier-idle.example", payers7d: 0, income7dUsd: 2, transfers7d: 0 },
        { host: "mid-idle.example", payers7d: 0, income7dUsd: 3, transfers7d: 0 },
        { host: "high-active.example", payers7d: 1, income7dUsd: 4, transfers7d: 3 },
      ],
    ) as {
      population: { pricedHostListings: number; payeeGroups: number };
      tiers: { id: string; hostListings: number; payeeGroups: number; activePayeeGroups: number; activeShare: number | null }[];
    };
    expect(auditPriceTiers(fixture)).toEqual([]);
    const zeroTier = fixture.tiers.find((tier) => tier.id === "0.01-0.05");
    expect(zeroTier).toMatchObject({ hostListings: 1, payeeGroups: 1, activePayeeGroups: 0, activeShare: 0 });
    expect(sharePercent(zeroTier?.activeShare)).toBe("0.0%");

    const fixtureMarkup =
      `<p><strong data-active-definition>${ACTIVE_DEFINITION}</strong></p>` +
      `<ul><li data-price-tier-row data-price-tier="${zeroTier?.id}">` +
      `<span data-host-listings="${zeroTier?.hostListings}">${HOST_LISTINGS_LABEL} 1</span>` +
      `<span data-payee-groups="${zeroTier?.payeeGroups}">${PAYEE_GROUPS_LABEL} 1</span>` +
      `<span data-active-payee-groups="${zeroTier?.activePayeeGroups}" data-active-share="${String(zeroTier?.activeShare)}">0.0% active</span>` +
      `</li></ul>`;
    expect(auditPriceTierMarkup(fixtureMarkup)).toEqual([]);
    expect(fixtureMarkup).toContain("0.0% active");
    expect(fixtureMarkup).not.toContain("— active");
  });
});

import { describe, expect, it } from "vitest";
import { PROVIDER_RESOURCES, PROVIDER_VERIFICATION, linkedProviders, underCentPercent } from "../src/lib/provider-resources";

/**
 * #774: the page's price is a price tied to a path.
 *
 * The row was filed because R123 could find a `cheapestUsd` on 3,742 of 3,844 settled hosts and no way to
 * say which resource it belonged to. The test that matters is therefore structural: every record the page
 * can link has an https path on the seller's own host, its price re-derives from micro-USD, and the
 * published distribution is the one those rows produce — not a number copied beside them.
 */
describe("the provider record ties every price to a resource path", () => {
  it("gives every provider an https path on its own host", () => {
    expect(PROVIDER_RESOURCES.providers.length).toBeGreaterThan(0);
    for (const provider of PROVIDER_RESOURCES.providers) {
      const url = new URL(provider.url);
      expect(url.protocol).toBe("https:");
      expect(url.host).toBe(provider.host);
      expect(provider.path).toBe(url.pathname);
      expect(provider.path.startsWith("/")).toBe(true);
    }
  });

  it("re-derives each price from micro-USD rather than trusting a display string", () => {
    for (const provider of PROVIDER_RESOURCES.providers) {
      expect(provider.priceMicroUsd).toBeGreaterThan(0);
      expect(provider.priceUsd).toBe(provider.priceMicroUsd / 1_000_000);
      expect(provider.priceUsdText).toBe(`$${String(provider.priceMicroUsd / 1_000_000)}`);
    }
  });

  it("publishes the distribution its own rows produce, with the observatory named and dated", () => {
    const prices = PROVIDER_RESOURCES.providers.map((p) => p.priceUsd).sort((a, b) => a - b);
    const record = PROVIDER_RESOURCES.distribution;
    expect(record.pricedSellers).toBe(prices.length);
    expect(record.p50Usd).toBe(prices[Math.max(0, Math.ceil(0.5 * prices.length) - 1)]);
    expect(record.p90Usd).toBe(prices[Math.max(0, Math.ceil(0.9 * prices.length) - 1)]);
    expect(record.underCent).toBe(prices.filter((p) => p < 0.01).length);
    expect(record.underCentShare).toBe(record.underCent / prices.length);
    expect(PROVIDER_RESOURCES.source.name).toBe("x402 Observatory");
    expect(PROVIDER_RESOURCES.source.capturedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(PROVIDER_RESOURCES.source.detailReadOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("accounts for every provider in the source, with a reason for any it could not record", () => {
    const { population } = PROVIDER_RESOURCES;
    expect(population.withPricedPath).toBe(PROVIDER_RESOURCES.providers.length);
    expect(population.unresolved).toBe(PROVIDER_RESOURCES.unresolved.length);
    expect(population.providersInSource).toBe(population.withPricedPath + population.unresolved);
    for (const row of PROVIDER_RESOURCES.unresolved) expect(row.reason.length).toBeGreaterThan(0);
  });

  it("links real sellers first and reports the under-a-cent share as a whole percent", () => {
    const linked = linkedProviders();
    expect(linked.length).toBeGreaterThan(0);
    expect(linked.every((p) => typeof p.transfers7d === "number")).toBe(true);
    for (let i = 1; i < linked.length; i += 1) {
      expect((linked[i - 1].transfers7d ?? 0) >= (linked[i].transfers7d ?? 0)).toBe(true);
    }
    expect(underCentPercent()).toMatch(/^\d+%$/);
  });

  it("keeps a dated re-fetch block that is about these providers", () => {
    expect(PROVIDER_VERIFICATION.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(PROVIDER_VERIFICATION.checked).toBe(PROVIDER_VERIFICATION.results.length);
    expect(PROVIDER_VERIFICATION.matched).toBe(PROVIDER_VERIFICATION.results.filter((r) => r.verdict === "matched").length);
    const hosts = new Set(PROVIDER_RESOURCES.providers.map((p) => p.host));
    for (const result of PROVIDER_VERIFICATION.results) expect(hosts.has(result.host)).toBe(true);
  });
});

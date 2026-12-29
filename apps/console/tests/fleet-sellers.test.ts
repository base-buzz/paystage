import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FleetSellerCard } from "@/components/board-site/FleetSellerCard";
import {
  FLEET_ENDPOINT_EXPANSION,
  FLEET_MODEL_ROUTES,
  fleetAmountDifferenceRoutes,
  fleetMisnamedModelRoutes,
  fleetModelRouteSummary,
  formatUsdcAmount,
  modelRoutePrice,
} from "@/lib/fleet-endpoint-expansion";
import {
  FLEET_SELLERS,
  dedicatedHostLabel,
  fleetForPayee,
  fleetSampleProducts,
  formatFleetCount,
  gatewayPathLabel,
} from "@/lib/fleet-sellers";

const FLEET = FLEET_SELLERS.fleets[0];

/**
 * #1351 — a seller's product count and host count are two units and two dated lists.
 * #1606 — the fleet's 1,513 endpoints are documented endpoint lines, with the dated 2,144
 * concrete-path expansion beside them and parameterised templates counted once, not expanded.
 * These assertions run against the committed snapshots the seller page reads.
 */
describe("the fleet seller snapshot", () => {
  it("looks a fleet up by its shared payee, case-insensitively", () => {
    expect(fleetForPayee(FLEET.payee.toUpperCase().replace("0X", "0x"))?.id).toBe(FLEET.id);
    expect(fleetForPayee("0x0000000000000000000000000000000000000000")).toBeNull();
  });

  it("keeps 476 products and 364 census hosts as two numbers, both dated", () => {
    expect(FLEET.fleetClaim.products).toBe(476);
    expect(FLEET.census.hosts).toBe(364);
    expect(FLEET.fleetClaim.measuredOn).toBe("2026-12-15");
    expect(FLEET.fleetClaim.pushedAt).toBe("2026-12-15T00:44:06Z");
    expect(FLEET.census.measuredOn).toBe("2026-12-15");
    expect(FLEET.fleetClaim.products).not.toBe(FLEET.census.hosts);
  });

  it("does not count a product with no dedicated host as a host", () => {
    expect(FLEET.census.productsWithoutDedicatedHost).toBe(115);
    expect(FLEET.census.productsWithDedicatedHost + FLEET.census.productsWithoutDedicatedHost).toBe(FLEET.products.length);
    expect(FLEET.products.filter((product) => product.dedicatedHost === null)).toHaveLength(115);
  });

  it("stores a gateway product as a path on the gateway host, not as a host", () => {
    const gateway = FLEET.products.filter((product) => product.servedAs === "gateway-path");
    expect(gateway).toHaveLength(FLEET.fleetClaim.gatewayProducts);
    expect(gateway.every((product) => product.host === FLEET.fleetClaim.gatewayHost)).toBe(true);
    expect(gateway.every((product) => product.path === `/${product.name}`)).toBe(true);
    expect(new Set(FLEET.products.map((product) => product.host)).size).toBe(FLEET.fleetClaim.documentedHosts);
  });
});

describe("the fleet seller card", () => {
  const html = renderToStaticMarkup(createElement(FleetSellerCard, { fleet: FLEET }));

  it("renders product count and host count separately with their dates", () => {
    expect(html).toMatch(new RegExp(`data-fleet-products[^>]*>${formatFleetCount(FLEET.fleetClaim.products)}<`));
    expect(html).toMatch(new RegExp(`data-fleet-hosts[^>]*>${formatFleetCount(FLEET.census.hosts)}<`));
    expect(html).toMatch(/data-fleet-claim-dated[^>]*>[^<]*2026-12-15/);
    expect(html).toMatch(/data-fleet-census-dated[^>]*>[^<]*2026-12-15/);
  });

  it("says products and hosts are different units and does not call the fleet bigger or smaller", () => {
    expect(html).toContain("Products and hosts are different units");
    expect(html).toContain("neither is a verdict that the fleet is bigger or smaller");
  });

  it("labels a gateway product as a path on that host, not a host, and says when there is no dedicated host", () => {
    expect(html).toContain("gateway path");
    expect(html).toContain("not a host");
    expect(html).toContain("no dedicated host — not counted as a host");
  });

  it("picks gateway products both with and without a dedicated host for the sample", () => {
    const sample = fleetSampleProducts(FLEET);
    expect(sample.some((product) => product.servedAs === "gateway-path" && product.dedicatedHost === null)).toBe(true);
    expect(sample.some((product) => product.servedAs === "gateway-path" && product.dedicatedHost !== null)).toBe(true);
    expect(sample.some((product) => product.servedAs === "own-host")).toBe(true);
    const gateway = sample.find((product) => product.servedAs === "gateway-path")!;
    expect(gatewayPathLabel(gateway)).toContain("not a host");
    const noHost = sample.find((product) => product.dedicatedHost === null)!;
    expect(dedicatedHostLabel(noHost)).toContain("not counted as a host");
  });
});

describe("the fleet endpoint-line expansion (#1606)", () => {
  it("keeps 1,513 documented endpoint lines and the dated 2,144 concrete paths with the 457-model input", () => {
    expect(FLEET_ENDPOINT_EXPANSION.catalog.endpointLines).toBe(1513);
    expect(FLEET_ENDPOINT_EXPANSION.catalog.templateLines).toBe(355);
    expect(FLEET_ENDPOINT_EXPANSION.catalog.enumerableTemplateLines).toBe(4);
    expect(FLEET_ENDPOINT_EXPANSION.catalog.parameterisedTemplateLines).toBe(351);
    expect(FLEET_ENDPOINT_EXPANSION.expansion.linesCountedOnce).toBe(1509);
    expect(FLEET_ENDPOINT_EXPANSION.expansion.concretePaths).toBe(2144);
    expect(FLEET_ENDPOINT_EXPANSION.modelCounts.llmmodels).toBe(457);
    expect(FLEET_ENDPOINT_EXPANSION.measuredOn).toBe("2026-12-18");
    expect(FLEET_ENDPOINT_EXPANSION.readAt).toBe("2026-12-18T07:25:16Z");
  });

  it("counts /v1/session/{sid} as one endpoint line and does not expand it", () => {
    const sid = FLEET_ENDPOINT_EXPANSION.expansion.parameterisedExamples.find(
      (example) => example.line === "GET /v1/session/{sid}",
    );
    expect(sid).toBeDefined();
    expect(sid?.endpointLines).toBe(1);
    expect(sid?.concretePaths).toBe(1);
    expect(sid?.expanded).toBe(false);
    expect(FLEET_ENDPOINT_EXPANSION.expansion.rules.some((rule) => rule.line.includes("/v1/session/{sid}"))).toBe(false);
  });

  it("renders documented endpoint lines and concrete paths beside each other with their date and model input", () => {
    const html = renderToStaticMarkup(createElement(FleetSellerCard, { fleet: FLEET }));
    expect(html).toMatch(/data-fleet-endpoint-lines[^>]*>1,513<\/span> documented endpoint lines/);
    expect(html).toMatch(/data-fleet-concrete-paths[^>]*>2,144<\/span> concrete paths/);
    expect(html).toMatch(/data-fleet-expansion-date[^>]*>2026-12-18</);
    expect(html).toMatch(/data-fleet-model-count[^>]*>457<\/span>-model input/);
    expect(html).toContain("GET /v1/session/{sid}");
    expect(html).toContain("Counted once, not expanded");
    expect(html).toContain("351 parameterised template lines");
    expect(html).not.toContain("2,144 endpoints");
    expect(html).not.toContain("1,513 addressable paths");
  });
});

/**
 * #1625 — the 617 per-model routes carry their live 402 probe. The board prints the 402 amount,
 * never the `/v1/models` list price where the two differ, names the 17 that differ, marks the 20
 * whose 402 description names another model, and dates the model count it prints.
 */
describe("the per-model 402 probe (#1625)", () => {
  const summary = fleetModelRouteSummary();
  const differing = fleetAmountDifferenceRoutes();
  const misnamed = fleetMisnamedModelRoutes();
  const html = renderToStaticMarkup(createElement(FleetSellerCard, { fleet: FLEET }));

  it("carries a 402 probe date and amount on every one of the 617 model routes", () => {
    expect(FLEET_MODEL_ROUTES).toHaveLength(617);
    expect(summary.routes).toBe(617);
    expect(summary.answer402).toBe(617);
    expect(summary.probeStatuses).toEqual([402]);
    expect(summary.probeDates).toEqual(["2026-12-18"]);
    for (const route of FLEET_MODEL_ROUTES) {
      expect(route.probeStatus).toBe(402);
      expect(route.probeDate).toBe("2026-12-18");
      expect(route.amountUsdc).toBeGreaterThan(0);
    }
  });

  it("keeps 600 amounts matching the list and names the 17 that differ", () => {
    expect(summary.amountMatchesList).toBe(600);
    expect(summary.amountDiffers).toBe(17);
    expect(differing).toHaveLength(17);
    for (const route of differing) expect(route.amountUsdc).not.toBe(route.listedPriceUsdc);
    const nano = differing.find((route) => route.model === "openai/gpt-4.1-nano");
    expect(nano?.listedPriceUsdc).toBe(0.004);
    expect(nano?.amountUsdc).toBe(0.037);
  });

  it("marks the 20 routes whose 402 description names another model", () => {
    expect(summary.namesAnotherModel).toBe(20);
    expect(misnamed).toHaveLength(20);
    for (const route of misnamed) {
      expect(route.descriptionModel).not.toBeNull();
      expect(route.descriptionModel).not.toBe(route.model);
      expect(route.misrouted).toBe(true);
    }
    expect(misnamed.every((route) => route.product === "llmmodels")).toBe(true);
    expect(FLEET_MODEL_ROUTES.filter((route) => route.descriptionMatchesRequest)).toHaveLength(597);
  });

  it("returns the live 402 amount from modelRoutePrice, marked only where it differs", () => {
    for (const route of FLEET_MODEL_ROUTES) {
      const price = modelRoutePrice(route);
      expect(price.amount).toBe(formatUsdcAmount(route.amountUsdc));
      expect(price.marked).toBe(route.amountDiffers);
      if (route.amountDiffers) expect(price.amount).not.toBe(formatUsdcAmount(route.listedPriceUsdc));
    }
  });

  it("renders the 402 amount, not the list price, on a row whose 402 differs from the list", () => {
    const nano = differing.find((route) => route.model === "openai/gpt-4.1-nano")!;
    const row = html.split(`data-fleet-model-route="${nano.endpoint}"`)[1]?.split("</tr>")[0] ?? "";
    expect(row).toContain("$0.037");
    expect(row).not.toContain("$0.004");
    expect(row).toContain("differs from list");
    expect(row).toContain('data-fleet-model-amount-differs="true"');
    expect(html).toContain(`data-fleet-model-amount-difference="${nano.endpoint}"`);
    expect(html).toContain("listed $0.004 → 402 quotes $0.037");
  });

  it("renders a row for every route with its probe date and a mark for a misnamed model", () => {
    const rows = html.match(/data-fleet-model-route=/g) ?? [];
    expect(rows).toHaveLength(617);
    expect(html).toMatch(/data-fleet-model-probe-status="402"/);
    expect(html).toMatch(/data-fleet-model-probe-date="2026-12-18"/);
    expect((html.match(/data-fleet-model-name-mark/g) ?? [])).toHaveLength(20);
    expect((html.match(/data-fleet-model-misnamed-route=/g) ?? [])).toHaveLength(20);
    for (const route of misnamed) expect(html).toContain(`data-fleet-model-misnamed-route="${route.endpoint}"`);
  });

  it("prints the model count with its read time, not as a constant", () => {
    expect(html).toMatch(/data-fleet-model-count-read/);
    expect(html).toMatch(/<time[^>]*dateTime="2026-12-18T07:25:16Z">2026-12-18T07:25:16Z<\/time>/);
    expect(html).toContain("457");
    expect(html).toMatch(/dated read|not a stored constant/);
    expect(FLEET_ENDPOINT_EXPANSION.readAt).toBe("2026-12-18T07:25:16Z");
  });

  it("does not claim the fleet is mispriced or dishonest", () => {
    expect(html).toContain("not a claim that the seller is dishonest");
    expect(html).toContain("a quote at probe time, not");
  });
});

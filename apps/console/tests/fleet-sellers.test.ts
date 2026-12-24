import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FleetSellerCard } from "@/components/board-site/FleetSellerCard";
import { FLEET_ENDPOINT_EXPANSION } from "@/lib/fleet-endpoint-expansion";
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

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PayeeFleetPanel } from "@/components/board-site/PayeeFleetPanel";
import fixture from "./fixtures/operator-labels-fleets.json";
import {
  OPERATOR_FLEETS,
  fleetCountSentence,
  fleetCountingProblems,
  fleetLabel,
  fleetNotSellersSentence,
  fleetTotalSentence,
  summarisePayeeClusters,
  type OperatorFleet,
} from "@/lib/operator-labels";

/**
 * #1683 — the other 19 Vercel payee fleets are 19 sellers / 63 host listings, not 63 sellers.
 * A fixture with a resources[] fleet and a services[] fleet labels each and keeps one seller
 * per fleet.
 */
describe("the 19 Vercel payee fleets are 19 sellers / 63 host listings", () => {
  const html = renderToStaticMarkup(createElement(PayeeFleetPanel));

  it("carries 19 fleets, each one seller, and 63 host listings in total", () => {
    expect(OPERATOR_FLEETS.fleets).toHaveLength(19);
    expect(OPERATOR_FLEETS.totals).toMatchObject({ fleets: 19, sellers: 19, hostListings: 63 });
    expect(OPERATOR_FLEETS.totals.shapes).toMatchObject({
      resources: 47,
      "no-manifest": 12,
      services: 2,
      "402": 2,
    });
    for (const fleet of OPERATOR_FLEETS.fleets) {
      expect(fleet.sellerCount).toBe(1);
      expect(fleet.hostListings).toBe(fleet.hosts.length);
      expect(fleet.hostListings).toBeGreaterThanOrEqual(2);
    }
    expect(OPERATOR_FLEETS.fleets.reduce((sum, fleet) => sum + fleet.hostListings, 0)).toBe(63);
    expect(fleetTotalSentence(OPERATOR_FLEETS.totals)).toBe(
      "19 sellers / 63 host listings across 19 payee fleets — not 63 sellers.",
    );
    expect(OPERATOR_FLEETS.counting.note).toMatch(/not 63 sellers/i);
  });

  it("labels the services[] fleet with 3 entries each and payment_status not_enabled", () => {
    const services = OPERATOR_FLEETS.fleets.find((fleet) => fleet.shapeKind === "services")!;
    expect(services).toBeTruthy();
    expect(services.payee).toBe("0xc93f84490fd4f0dbbb1899313d7facca7ce0e081");
    expect(services.hostListings).toBe(2);
    expect(services.sellerCount).toBe(1);
    expect(services.servicesEach).toBe(3);
    expect(services.paymentStatus).toBe("not_enabled");
    expect(services.shape).toMatch(/services\[\].*3 entries each.*payment_status: not_enabled/);
    const noManifest = OPERATOR_FLEETS.fleets.find((fleet) => fleet.shapeKind === "no-manifest")!;
    expect(noManifest.shape).toBe("no x402 manifest");
    const wall = OPERATOR_FLEETS.fleets.find((fleet) => fleet.shapeKind === "402")!;
    expect(wall.shape).toMatch(/402 wall/);
  });

  it("renders 19 fleet rows as one seller each, never 63 sellers", () => {
    expect(html).toContain("19 sellers / 63 host listings");
    expect(html).toMatch(/data-fleet-count="19"/);
    expect(html).toMatch(/data-seller-count="19"/);
    expect(html).toMatch(/data-host-listings="63"/);
    expect((html.match(/data-payee-fleet=/g) ?? []).length).toBe(19);
    expect((html.match(/data-fleet-seller-count="1"/g) ?? []).length).toBe(19);
    expect(html).not.toMatch(/data-seller-count="63"/);
    expect(html).not.toMatch(/data-fleet-seller-count="63"/);
    expect(html).toContain("not 63 sellers");
    expect(html).toMatch(/data-fleet-total-sellers[^>]*>19</);
    expect(html).toMatch(/data-fleet-total-host-listings[^>]*>63</);
    expect(html).toContain("resources[]");
    expect(html).toContain("services[], 3 entries each, payment_status: not_enabled");
    expect(html).toContain("402-walled");
  });
});

describe("a resources[] fleet and a services[] fleet fixture each label one seller", () => {
  const resources = fixture.fleets.find((fleet) => fleet.shapeKind === "resources")!;
  const services = fixture.fleets.find((fleet) => fleet.shapeKind === "services")!;

  it("labels each fleet with its shape and seller count 1, not its host count", () => {
    expect(fixture.fleets).toHaveLength(2);
    expect(resources.shape).toContain("resources[]");
    expect(resources.sellerCount).toBe(1);
    expect(resources.hostListings).toBe(3);
    expect(fleetCountSentence(resources)).toBe("3 hosts / 1 seller");
    expect(fleetNotSellersSentence(resources)).toMatch(/not 3 sellers/);
    expect(services.shape).toMatch(/services\[\].*3 entries each.*payment_status: not_enabled/);
    expect(services.sellerCount).toBe(1);
    expect(services.hostListings).toBe(4);
    expect(fleetCountSentence(services)).toBe("4 hosts / 1 seller");
    expect(fleetNotSellersSentence(services)).toMatch(/not 4 sellers/);
    for (const fleet of fixture.fleets) expect(fleetLabel(fleet as OperatorFleet)).toBe(fleet.label);
  });

  it("fails when a fleet's host count is shown as its seller count", () => {
    expect(fleetCountingProblems(fixture.fleets)).toEqual([]);
    const [resourcesFleet, servicesFleet] = fixture.fleets;
    const hostAsSeller = [
      { ...resourcesFleet, sellerCount: resourcesFleet.hostListings },
      { ...servicesFleet, sellerCount: servicesFleet.hostListings },
    ];
    const problems = fleetCountingProblems(hostAsSeller);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/3 hosts shown as 3 sellers/);
    expect(problems[1]).toMatch(/4 hosts shown as 4 sellers/);
    expect(fleetCountingProblems([...hostAsSeller, { hosts: ["a.example", "b.example"], hostListings: 2, sellerCount: 7 }])).toHaveLength(2);
  });

  it("groups the fixture hosts to 2 sellers / 7 host listings", () => {
    const summary = summarisePayeeClusters(
      fixture.fleets.flatMap((fleet) => fleet.hosts.map((host) => ({ host, payee: fleet.payee }))),
    );
    expect(summary.sellerCount).toBe(2);
    expect(summary.hostListings).toBe(7);
    for (const cluster of summary.clusters) expect(cluster.sellerCount).toBe(1);
  });

  it("renders each fixture fleet as one seller and never shows its host count as its seller count", () => {
    const fleets = fixture.fleets as unknown as OperatorFleet[];
    const html = renderToStaticMarkup(
      createElement(PayeeFleetPanel, {
        fleets,
        totals: {
          fleets: 2,
          sellers: 2,
          hostListings: 7,
          shapes: { resources: 3, services: 4 },
        },
      }),
    );
    expect((html.match(/data-payee-fleet=/g) ?? []).length).toBe(2);
    expect((html.match(/data-fleet-seller-count="1"/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/data-fleet-seller-count="3"/);
    expect(html).not.toMatch(/data-fleet-seller-count="4"/);
    expect(html).not.toMatch(/data-seller-count="7"/);
    expect(html).toContain("3 host listings");
    expect(html).toContain("4 host listings");
    expect(html).toContain("Resources fleet");
    expect(html).toContain("Services fleet");
    expect(html).toContain("resources[]");
    expect(html).toMatch(/services\[\].*3 entries each.*payment_status: not_enabled/);
    for (const fleet of fixture.fleets) expect(fleetNotSellersSentence(fleet)).toMatch(/1 seller by distinct payee/);
  });
});

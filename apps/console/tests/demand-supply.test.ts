import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  DEMAND_SUPPLY,
  MAX_DEMAND_SUPPLY_DAY_GAP,
  asksOutnumberSellers,
  assertDemandSupplyPublishable,
  demandSupplyProblems,
  demandSupplyRows,
  formatCount,
  mostOversuppliedBySellers,
  ratioLabel,
  type DemandSupplySnapshot,
} from "@/lib/demand-gaps";
import { DemandGapsSection } from "@/components/board-site/DemandGapsSection";

/**
 * #1829 — the grouped protocol asks beside named supply on the market page. These tests pin:
 *   1. the committed snapshot is the 2026-12-21 issue file against the 2026-12-20 capture, and recomputes fresh;
 *   2. payment-on-delivery is the only group with asks > named sellers; discovery is the group most oversupplied by name;
 *   3. the rendered section carries every group's asks, named-seller count and ratio, the snapshot/capture dates, and
 *      the name-match caveat;
 *   4. a snapshot whose issue file and capture are more than 7 days apart refuses to publish (exactly 7 passes).
 */
const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const ARTIFACT = join(ROOT, "docs/state/demand-supply.json");
const MIRROR = join(ROOT, "apps/console/src/lib/demand-supply.generated.json");
const GENERATOR = join(ROOT, "scripts/gen-demand-supply.mjs");

function withDates(asOf: string, captureDate: string): DemandSupplySnapshot {
  const fixture = structuredClone(DEMAND_SUPPLY);
  fixture.asOf = asOf;
  fixture.issueSource.issueDate = asOf;
  fixture.issueSource.file = `docs/state/x402-issues-${asOf}.json`;
  fixture.capture.captureDate = captureDate;
  fixture.capture.file = `docs/state/market-snapshots/${captureDate}-3133a18b48c1f914.json.gz`;
  return fixture;
}

describe("the committed grouped asks-vs-supply snapshot", () => {
  it("is the 2026-12-21 issue snapshot against the 2026-12-20 observatory capture", () => {
    expect(DEMAND_SUPPLY.asOf).toBe("2026-12-21");
    expect(DEMAND_SUPPLY.issueSource.issueDate).toBe("2026-12-21");
    expect(DEMAND_SUPPLY.issueSource.file).toContain("x402-issues-2026-12-21.json");
    expect(DEMAND_SUPPLY.issueSource.featureProposalIssues).toBe(55);
    expect(DEMAND_SUPPLY.populations.issuesSampled).toBe(100);
    expect(DEMAND_SUPPLY.capture.captureDate).toBe("2026-12-20");
    expect(DEMAND_SUPPLY.capture.file).toContain("2026-12-20-3133a18b48c1f914");
    expect(DEMAND_SUPPLY.capture.providers).toBe(6081);
    expect(demandSupplyProblems()).toEqual([]);
  });

  it("the docs artifact and the console mirror are byte-identical JSON", () => {
    expect(JSON.parse(readFileSync(MIRROR, "utf8"))).toEqual(JSON.parse(readFileSync(ARTIFACT, "utf8")));
  });

  it("recomputes fresh from the dated issue file and capture and returns in sync", () => {
    const out = execFileSync(process.execPath, [GENERATOR, "--check"], { cwd: ROOT, encoding: "utf8" });
    expect(out).toContain("in sync");
    expect(out).toContain("issues 2026-12-21 (55/100)");
    expect(out).toContain("capture 2026-12-20 (6081 providers)");
  });

  it("renders payment-on-delivery as the one group with asks > sellers and discovery as the most oversupplied by name", () => {
    const upsideDown = DEMAND_SUPPLY.categories.filter(asksOutnumberSellers);
    expect(upsideDown.map((category) => category.name)).toEqual(["payment-on-delivery"]);
    const payment = DEMAND_SUPPLY.categories.find((category) => category.name === "payment-on-delivery")!;
    expect({ asks: payment.asks, sellers: payment.sellers, ratio: payment.ratio }).toEqual({ asks: 21, sellers: 3, ratio: 7 });

    const discovery = DEMAND_SUPPLY.categories.find((category) => category.name === "discovery")!;
    expect({ asks: discovery.asks, sellers: discovery.sellers }).toEqual({ asks: 2, sellers: 168 });
    const most = mostOversuppliedBySellers();
    expect(most?.name).toBe("discovery");
    expect(most!.sellers / most!.asks).toBeGreaterThan(50);

    const proofs = DEMAND_SUPPLY.categories.find((category) => category.name === "proofs-receipts-audit")!;
    expect({ asks: proofs.asks, sellers: proofs.sellers, ratio: proofs.ratio }).toEqual({ asks: 17, sellers: 195, ratio: 0.09 });
    expect(ratioLabel(payment)).toBe("7");
    expect(ratioLabel(proofs)).toBe("0.09");
  });

  it("refuses to publish when the issue file and capture are more than 7 days apart, exactly 7 passes", () => {
    expect(MAX_DEMAND_SUPPLY_DAY_GAP).toBe(7);
    expect(demandSupplyProblems(withDates("2026-12-27", "2026-12-20"))).toEqual([]);
    const eightDays = withDates("2026-12-28", "2026-12-20");
    const problems = demandSupplyProblems(eightDays);
    expect(problems.some((problem) => /8 days apart/.test(problem))).toBe(true);
    expect(() => assertDemandSupplyPublishable(eightDays)).toThrow(/refusing to publish/);
    expect(() => assertDemandSupplyPublishable(eightDays)).toThrow(/8 days apart/);
  });

  it("refuses a snapshot missing a count or the name-match caveat", () => {
    const missingCount = structuredClone(DEMAND_SUPPLY) as unknown as { categories: Array<Record<string, unknown>> };
    delete missingCount.categories[0]!.sellers;
    expect(demandSupplyProblems(missingCount as unknown as DemandSupplySnapshot).some((p) => /named-seller count/.test(p))).toBe(true);

    const noCaveat = structuredClone(DEMAND_SUPPLY);
    noCaveat.caveats = ["An ask is a feature/proposal issue, not revenue."];
    expect(demandSupplyProblems(noCaveat).some((p) => /name match undercounts/.test(p))).toBe(true);
  });
});

describe("the rendered demand-gap section", () => {
  const html = renderToStaticMarkup(createElement(DemandGapsSection));

  it("prints every group's asks, named-seller count and ratio with the snapshot date beside the table", () => {
    expect(html).toContain("data-demand-supply");
    expect(html).toContain("data-demand-supply-asof");
    expect(html).toContain('dateTime="2026-12-21"');
    expect(html).toContain('dateTime="2026-12-20"');
    for (const category of demandSupplyRows()) {
      expect(html).toContain(`data-demand-supply-category="${category.name}"`);
      expect(html).toContain(`data-demand-supply-asks="${category.name}"`);
      expect(html).toContain(`data-demand-supply-sellers="${category.name}"`);
      expect(html).toContain(`data-demand-supply-ratio="${category.name}"`);
      expect(html).toContain(formatCount(category.asks));
      expect(html).toContain(formatCount(category.sellers));
      expect(html).toContain(ratioLabel(category));
    }
    expect(html).toContain(formatCount(DEMAND_SUPPLY.capture.providers));
    expect(html).toContain(formatCount(DEMAND_SUPPLY.issueSource.featureProposalIssues));
  });

  it("marks payment-on-delivery as the only asks-outnumber-sellers row and names discovery as most oversupplied", () => {
    const upsideMarkers = html.match(/data-asks-vs-sellers="asks-outnumber-sellers"/g) ?? [];
    expect(upsideMarkers).toHaveLength(1);
    expect(html).toMatch(/data-demand-supply-category="payment-on-delivery"[^>]*data-asks-vs-sellers="asks-outnumber-sellers"/);
    expect(html).toMatch(/data-demand-supply-category="discovery"[^>]*data-asks-vs-sellers="sellers-outnumber-asks"/);
    expect(html).toContain("is the one group where");
    expect(html).toContain("most oversupplied by name");
  });

  it("carries the name-match caveat on the same section", () => {
    expect(html).toContain("data-demand-supply-caveat");
    expect(html).toContain("Name-match caveat.");
    expect(html).toContain("Name match undercounts sellers");
  });
});

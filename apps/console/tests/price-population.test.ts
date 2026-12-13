import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PricePopulationsPanel, type PopulationDistribution } from "@/components/PricePopulationsPanel";
import {
  NOT_COMPUTABLE,
  PAYEE_NOT_COMPUTABLE_REASON,
  dedupedPriceDistribution,
  groupByPayee,
  hasPopulationLabel,
  hostListingPopulation,
  payeeGroupPopulation,
  percentileFigure,
  percentileLabel,
  uncomputablePopulation,
} from "@/lib/price-population";

/**
 * #1116 — a percentile without its population is a defect, and the two populations are never mixed.
 *
 * The page publishes the host-listing distribution and takes the drop-if on the payee one. These tests hold the
 * rule, not the current copy: a label that does not name a population fails, a payee row cannot borrow a
 * host-listing figure, and the de-duplication is proven on a fixture where two hosts share a payee.
 */

const repoRoot = join(__dirname, "..");

const hostDistribution: PopulationDistribution = {
  id: "host-listings",
  heading: "Host listings",
  counts: "One row per observatory host.",
  population: hostListingPopulation(4723),
  p50Usd: 0.005,
  p90Usd: 0.05,
};

const payeeDistribution: PopulationDistribution = {
  id: "payee-groups",
  heading: "Payee groups",
  counts: "One row per distinct payee.",
  population: uncomputablePopulation(PAYEE_NOT_COMPUTABLE_REASON),
  p50Usd: null,
  p90Usd: null,
};

describe("every percentile label names its population", () => {
  it("spells the host-listing count into the label", () => {
    expect(percentileLabel("p50", hostListingPopulation(4723))).toBe("p50 · 4,723 host listings");
    expect(percentileLabel("p90", hostListingPopulation(4723))).toBe("p90 · 4,723 host listings");
  });

  it("spells the payee group count into the label", () => {
    expect(percentileLabel("p50", payeeGroupPopulation(2))).toBe("p50 · 2 payee groups");
  });

  it("says not computable instead of borrowing the other distribution's number", () => {
    const label = percentileLabel("p50", uncomputablePopulation("no payout address"));
    expect(label).toContain("payee groups");
    expect(label).toContain(NOT_COMPUTABLE);
    expect(label).not.toContain("host listings");
    expect(percentileFigure(0.005, uncomputablePopulation("no payout address"))).toBe(NOT_COMPUTABLE);
    expect(percentileFigure(null, hostListingPopulation(4723))).toBe("not recorded");
  });

  it("rejects a bare percentile token", () => {
    expect(hasPopulationLabel("p50")).toBe(false);
    expect(hasPopulationLabel("p90")).toBe(false);
    expect(hasPopulationLabel("p50 · host listings")).toBe(false);
    expect(hasPopulationLabel(percentileLabel("p50", hostListingPopulation(4723)))).toBe(true);
    expect(hasPopulationLabel(percentileLabel("p90", payeeGroupPopulation(1310)))).toBe(true);
    expect(hasPopulationLabel(percentileLabel("p50", uncomputablePopulation("no payout address")))).toBe(true);
  });
});

describe("payee de-duplication", () => {
  it("groups two hosts that share a payee, and keeps one cheap price per payee", () => {
    const groups = groupByPayee([
      { host: "a.example", payoutAddress: "0xABC", priceUsd: 0.01 },
      { host: "b.example", payoutAddress: "0xabc", priceUsd: 0.03 },
      { host: "c.example", payoutAddress: "0xdef", priceUsd: 0.02 },
    ]);
    expect(groups).toHaveLength(2);
    const shared = groups.find((group) => group.payoutAddress === "0xabc");
    expect(shared?.hosts).toEqual(["a.example", "b.example"]);
    expect(shared?.cheapestUsd).toBe(0.01);

    const distribution = dedupedPriceDistribution([
      { host: "a.example", payoutAddress: "0xABC", priceUsd: 0.01 },
      { host: "b.example", payoutAddress: "0xabc", priceUsd: 0.03 },
      { host: "c.example", payoutAddress: "0xdef", priceUsd: 0.02 },
    ]);
    expect(distribution.groupCount).toBe(2);
    expect(distribution.key).toBe("payout address");
    expect(distribution.p50Usd).toBe(0.01);
    expect(distribution.p90Usd).toBe(0.02);
  });

  it("refuses to group a row with no payee identity rather than guessing one", () => {
    expect(() =>
      groupByPayee([{ host: "a.example", payoutAddress: "", priceUsd: 0.01 }]),
    ).toThrow(/no payee identity/);
  });
});

describe("the rendered distributions are not confusable", () => {
  const markup = renderToStaticMarkup(
    createElement(PricePopulationsPanel, { distributions: [hostDistribution, payeeDistribution] }),
  );

  it("labels every percentile cell with its own population", () => {
    expect(markup).toContain("p50 · 4,723 host listings");
    expect(markup).toContain("p90 · 4,723 host listings");
    expect(markup).toContain("p50 · payee groups — not computable");
    expect(markup).toContain("p90 · payee groups — not computable");
    // No cell may carry a percentile without the word that names what it counts.
    expect(markup).not.toMatch(/data-percentile-label="p(50|90)"/);
  });

  it("renders the not-computable note and no payee figure", () => {
    expect(markup).toContain("Payee groups are not computable yet.");
    expect(markup).toContain(PAYEE_NOT_COMPUTABLE_REASON);
    const payeeRow = markup.slice(markup.indexOf('data-population-row="payee-groups"'));
    const rowEnd = payeeRow.indexOf("</tr>");
    const row = payeeRow.slice(0, rowEnd);
    expect(row).not.toContain("$");
    expect(row).toContain(NOT_COMPUTABLE);
    // The host row keeps its own figure.
    const hostRow = markup.slice(markup.indexOf('data-population-row="host-listings"'), markup.indexOf('data-population-row="payee-groups"'));
    expect(hostRow).toContain("$0.005");
  });
});

describe("the page and the guard carry the same population rule", () => {
  const page = readFileSync(join(repoRoot, "src/app/price-index/page.tsx"), "utf8");
  it("publishes the panel and the payee population", () => {
    expect(page).toContain("PricePopulationsPanel");
    expect(page).toContain("PAYEE_POPULATION");
    expect(page).toContain('percentileLabel("p50", hostPopulation)');
    expect(page).toContain('percentileLabel("p90", hostPopulation)');
  });

  it("contains no percentile token outside percentileLabel", () => {
    for (const match of page.matchAll(/\bp(50|90)\b/g)) {
      const before = page.slice(Math.max(0, match.index - 24), match.index);
      expect(before).toMatch(/percentileLabel\("$/);
    }
  });
});

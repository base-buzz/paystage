import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketObservatoryPanel } from "@/components/MarketObservatoryPanel";
import snapshot from "@/lib/market-observatory.generated.json";

const html = renderToStaticMarkup(createElement(MarketObservatoryPanel));

/**
 * #579/#581: the block publishes four figures and two refusals.
 *
 * The figures are derived from the committed row, so these assertions pin the derivation (74.7%, 68.0%) and the
 * exclusion identity, including the $1 residual the row leaves. The refusals matter more: the median must render as
 * `unknown` with its reason, never as a borrowed number, and the page must state the residual rather than print a sum
 * that silently does not add up.
 */
describe("market observatory block", () => {
  it("derives 74.7% from 3,791 of 5,073 providers", () => {
    expect(snapshot.withTransfer).toBe(3791);
    expect(snapshot.providers).toBe(5073);
    expect((snapshot.withTransferShare * 100).toFixed(1)).toBe("74.7");
    expect(html).toContain("3,791");
    expect(html).toContain("74.7%");
  });

  it("renders the top-10 share as 68.0%", () => {
    expect((snapshot.top10Share * 100).toFixed(1)).toBe("68.0");
    expect(html).toContain("68.0%");
  });

  it("names the excluded host and both totals", () => {
    expect(html).toContain("api.cleave.fi");
    expect(html).toContain("$860,840,589");
    expect(html).toContain("$504,496");
    expect(html).toContain("$861,345,086");
    expect(html).toContain("100× the median of the top 20");
  });

  it("renders the median as unknown with the reason, not as a number", () => {
    const start = html.indexOf(">Median<") + 1;
    const unknown = html.indexOf("unknown", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(unknown).toBeGreaterThan(start);
    // Between the label and the value there is only markup and the word "Median" — no digit, no dollar sign.
    const between = html.slice(start, unknown).replace(/<[^>]*>/g, "");
    expect(between).toBe("Median");
    expect(html.slice(unknown, unknown + 200)).toContain("not a percentile");
  });

  it("states the $1 residual and the identity rather than printing a sum that does not add up", () => {
    expect(html).toContain("$1 unattributed");
    expect(html).toContain("$504,496 counted + $860,840,589 excluded + $1 unattributed = $861,345,086 naive");
    expect(html).toContain("unknown — the row carries aggregate totals");
    expect(
      snapshot.income.countedUsd + snapshot.income.excludedUsd + snapshot.income.unattributedUsd,
    ).toBe(snapshot.income.naiveUsd);
    expect(snapshot.income.unattributedUsd).toBe(1);
  });

  it("carries its source and read date", () => {
    expect(html).toContain("https://logicnodes.io/v1/observatory/providers");
    expect(html).toContain("2026-11-30");
  });
});

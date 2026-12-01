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
  /**
   * Derived from the row, not pinned to a day.
   *
   * The first version asserted 3,791 of 5,073 (74.7%) and 68.0% — the values in the row on the day it was written. The daily collector moved them to
   * 3,882 (76.5%) and 67.9%, and four tests went red for a reason that had nothing to do with the block. What matters is the derivation and that the page
   * shows what the row says, so the expected strings are computed from the snapshot the page renders.
   */
  it("derives the with-transfer share from the counts in the row", () => {
    const share = (snapshot.withTransfer / snapshot.providers) * 100;
    expect((snapshot.withTransferShare * 100).toFixed(1)).toBe(share.toFixed(1));
    expect(html).toContain(snapshot.providers.toLocaleString("en-US"));
    expect(html).toContain(snapshot.withTransfer.toLocaleString("en-US"));
    expect(html).toContain(`${share.toFixed(1)}%`);
  });

  it("renders the top-10 share the row carries", () => {
    expect(html).toContain(`${(snapshot.top10Share * 100).toFixed(1)}%`);
  });

  it("names the excluded host and both totals", () => {
    expect(html).toContain("api.cleave.fi");
    for (const usd of [snapshot.income.excludedUsd, snapshot.income.countedUsd, snapshot.income.naiveUsd]) {
      expect(html).toContain(`$${usd.toLocaleString("en-US")}`);
    }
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

  it("states the residual and the identity rather than printing a sum that does not add up", () => {
    const money = (n: number) => `$${n.toLocaleString("en-US")}`;
    expect(html).toContain(
      `${money(snapshot.income.countedUsd)} counted + ${money(snapshot.income.excludedUsd)} excluded + ${money(snapshot.income.unattributedUsd)} unattributed = ${money(snapshot.income.naiveUsd)} naive`,
    );
    // A zero residual carries no reason, so the assertion follows the data rather than a sentence that was true on one day.
    if (snapshot.income.unattributedUsd !== 0) expect(html).toMatch(/unknown|rounding|excluded/i);
    expect(
      snapshot.income.countedUsd + snapshot.income.excludedUsd + snapshot.income.unattributedUsd,
    ).toBe(snapshot.income.naiveUsd);
    expect(snapshot.income.unattributedUsd).toBeGreaterThanOrEqual(0);
  });

  it("carries its source and read date", () => {
    expect(html).toContain("https://logicnodes.io/v1/observatory/providers");
    // The read date moves with the daily collector; pinning it to a day made this test fail on the calendar.
    expect(html).toContain(snapshot.at);
  });
});

describe("the series, not just today (#618)", () => {
  /**
   * Two captures is not a trend, but it is a series — and the panel must say both things: what the window is, and that every row excludes the same host under
   * the same rule. A table of totals without the exclusion would be a chart of a number we published as wrong.
   */
  it("renders every committed capture", () => {
    const days = (snapshot as { history?: { at: string }[] }).history ?? [];
    expect(days.length).toBeGreaterThanOrEqual(2);
    for (const day of days) expect(html).toContain(day.at);
  });

  it("names the window and the excluded host in the caption", () => {
    expect(html).toContain("day</strong> window");
    expect(html).toContain("api.cleave.fi");
  });
});

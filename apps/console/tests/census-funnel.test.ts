import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CensusFunnel } from "@/components/board-site/CensusFunnel";
import { CENSUS_FUNNEL, formatFunnelCount, funnelGapLabel } from "@/lib/census-funnel";

/**
 * #1568 — the census funnel on 402board `/sellers`.
 *
 * The page must show the five counts with the gap between them, call the no-`lastCheck` hosts
 * unchecked rather than dead, and use "seller" only for the price + 402 + payee count. The
 * committed mirror is the ops artifact, so these run against the same bytes the page reads.
 */

const html = renderToStaticMarkup(createElement(CensusFunnel));
const text = html
  .replace(/<[^>]+>/g, " ")
  .replace(/&#x27;|&#39;/g, "'")
  .replace(/&amp;/g, "&")
  .replace(/&quot;/g, '"')
  .replace(/\s+/g, " ")
  .trim();

describe("#1568 the census funnel", () => {
  it("shows the five counts in order, each with the gap from the previous step", () => {
    expect(CENSUS_FUNNEL.steps.map((step) => step.key)).toEqual(["hosts", "priced", "answering402", "payee", "allThree"]);
    for (const step of CENSUS_FUNNEL.steps) {
      expect(html).toContain(`data-funnel-step="${step.key}"`);
      expect(html).toContain(`data-funnel-count="${step.count}"`);
      expect(text).toContain(formatFunnelCount(step.count));
      expect(text).toContain(funnelGapLabel(step.gapFromPrevious));
    }
    // Four gaps between five steps, each the difference between consecutive counts.
    for (let index = 1; index < CENSUS_FUNNEL.steps.length; index += 1) {
      expect(CENSUS_FUNNEL.steps[index].gapFromPrevious).toBe(
        CENSUS_FUNNEL.steps[index - 1].count - CENSUS_FUNNEL.steps[index].count,
      );
    }
    expect(text).toContain("start of funnel");
    expect(html).toContain(`data-funnel-steps="${CENSUS_FUNNEL.steps.length}"`);
  });

  it("calls the hosts with no lastCheck unchecked, not dead", () => {
    expect(CENSUS_FUNNEL.unchecked.notDead).toBe(true);
    expect(CENSUS_FUNNEL.unchecked.sentence).toMatch(/unchecked, not dead/);
    expect(text).toContain("Unchecked is not dead.");
    expect(text).toContain(CENSUS_FUNNEL.unchecked.sentence);
    expect(text).toMatch(/unknown, not dead/);
    expect(html).toContain(`data-census-unchecked="${CENSUS_FUNNEL.unchecked.count}"`);
  });

  it("uses seller only for the payee + 402 count, never for the census hosts or the 402 answerers", () => {
    const seller = CENSUS_FUNNEL.seller;
    const allThree = CENSUS_FUNNEL.steps.at(-1)!;
    expect(seller.count).toBe(allThree.count);
    expect(seller.step).toBe("allThree");
    expect(seller.count).toBeLessThan(CENSUS_FUNNEL.counts.hosts);
    expect(seller.count).not.toBe(CENSUS_FUNNEL.counts.answering402);
    expect(text).toContain("Seller means all three.");
    expect(text).toContain(seller.sentence);
    expect(html).toContain(`data-census-seller-count="${seller.count}"`);
    // The hosts and the 402 answerers appear only inside the "not N sellers" refusals.
    const affirmative = text.replace(/\bnot\s+\d[\d,]*\s+sellers/g, " ");
    const uses = [...affirmative.matchAll(/(\d[\d,]*) sellers/g)].map((match) => Number(match[1].replace(/,/g, "")));
    expect(uses).toEqual([]);
    // The only seller figures are the all-three count and the refusals that name the others.
    expect(text).toContain(`${formatFunnelCount(seller.count)} of ${formatFunnelCount(CENSUS_FUNNEL.counts.hosts)} hosts (price + 402 + payee)`);
    for (const value of [CENSUS_FUNNEL.counts.hosts, CENSUS_FUNNEL.counts.answering402]) {
      expect(text).toContain(`not ${formatFunnelCount(value)} sellers`);
    }
  });

  it("names each step's source and date beside its count", () => {
    for (const step of CENSUS_FUNNEL.steps) {
      expect(text).toContain(step.source.split(";")[0]);
    }
    expect(CENSUS_FUNNEL.measuredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(text).toContain(CENSUS_FUNNEL.measuredOn);
  });
});

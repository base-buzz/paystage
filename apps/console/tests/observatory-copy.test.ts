import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import { findUnsafeSentences, sentencesOf } from "@/lib/observatory-copy";
import {
  priceDateSentence,
  seriesPriceDateSentence,
  stalenessCounterSentence,
} from "@/lib/observatory-freshness";
import { coverageSentence, visitStateSentence } from "@/lib/priced-hosts";

/**
 * #776 / #777 — the copy guard, both directions.
 *
 * Negative fixtures prove `uptime72h`, a bare `live` host verdict and a price dated by `checkedAt`
 * are caught. The real page and the real copy functions prove the shipped sentences are clean, and
 * the rendered price index contains neither banned term at all.
 */

describe("the observatory copy guard catches the defect (#776)", () => {
  it("fails a sentence that uses uptime72h, even when it carries the record date", () => {
    for (const sentence of [
      "98% of live hosts report 100% uptime72h.",
      "uptime72h was 100.0 at the 2026-11-20 record date.",
      "Our own probe on 2026-12-05 confirms the uptime72h field.",
    ]) {
      const problems = findUnsafeSentences(sentence);
      expect(problems.map((problem) => problem.rule).join(" ")).toMatch(/uptime72h/);
    }
  });

  it("fails a bare live verdict on a host/seller/path, dated or not", () => {
    for (const sentence of [
      "3,545 of the priced hosts are live and 438 are not live.",
      "3,545 priced hosts are live at the 2026-11-20 check and 438 are not live.",
      "Liveness here is the listed path answering (79 live, 0 stale path, 2 dead host), never the root returning 200.",
    ]) {
      const problems = findUnsafeSentences(sentence);
      expect(problems.map((problem) => problem.rule).join(" ")).toMatch(/bare live verdict/);
    }
  });

  it("fails a price dated by checkedAt, the record date that never moves", () => {
    const problems = findUnsafeSentences("Each median call is dated by the row's checkedAt.");
    expect(problems.map((problem) => problem.rule).join(" ")).toMatch(/price dated by checkedAt/);
  });

  it("allows the measured replacements, including a dated answer or unchecked", () => {
    expect(findUnsafeSentences("At the 2026-11-20 check, 3,545 priced hosts were confirmed and 438 were visited-unpriced.")).toEqual([]);
    expect(findUnsafeSentences("Our own re-probe on 2026-12-05 found 68 of 98 hosts answered a 402.")).toEqual([]);
    expect(findUnsafeSentences("1,090 hosts carry no check date and read unchecked.")).toEqual([]);
    expect(findUnsafeSentences("The price is dated by its capture (2026-11-30), not by the row's checkedAt.")).toEqual([]);
  });

  it("does not flag the generic word live", () => {
    expect(findUnsafeSentences("The console renders a live feed of payments.")).toEqual([]);
    expect(findUnsafeSentences("The feature is live in the product.")).toEqual([]);
  });
});

describe("the shipped copy passes its own guard (#776)", () => {
  it("finds no bare claim in the price-date, series or record-counter sentences", () => {
    for (const sentence of [priceDateSentence(), seriesPriceDateSentence(), stalenessCounterSentence()]) {
      expect(findUnsafeSentences(sentence)).toEqual([]);
    }
  });

  it("finds no bare claim in the priced-host coverage and vocabulary sentences", () => {
    for (const sentence of [coverageSentence(), visitStateSentence()]) {
      expect(findUnsafeSentences(sentence)).toEqual([]);
    }
  });

  it("finds no bare claim in the rendered price-index page", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    const problems = findUnsafeSentences(markup);
    expect(problems.map((problem) => `${problem.rule} :: ${problem.sentence}`)).toEqual([]);
    // And the page's text still parses into sentences, so the empty result is not an empty input.
    expect(sentencesOf(markup).length).toBeGreaterThan(10);
  });

  it("reads the typed snapshot window instead of falling back to a label-derived seven days (#1059)", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(markup).toContain("whose measurement window is 7 days");
  });

  it("renders neither uptime72h nor the bare live verdict anywhere on the price index", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(markup.toLowerCase()).not.toContain("uptime72h");
    /**
     * #777: a table cell that reads `live` is a published verdict even when it is not a sentence.
     * #919 names one population "not live", so that label is allowed — but only as the label, never
     * attached to a host, seller, price, path or observatory. The subject check is what tells a
     * population name apart from a verdict.
     */
    const liveSentences = sentencesOf(markup).filter((sentence) => /(?<![./\w-])live(?![\w-]|\.\w)/i.test(sentence));
    for (const sentence of liveSentences) {
      expect(sentence.toLowerCase()).toMatch(/^not live\b/);
      expect(sentence).not.toMatch(/\b(?:host|hosts|seller|sellers|price|prices|observatory|flag|checkedat|path|paths|page|pages)\b/i);
    }
  });
});

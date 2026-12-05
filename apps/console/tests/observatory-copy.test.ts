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
import { coverageSentence, livenessVocabularySentence } from "@/lib/priced-hosts";

/**
 * #776 — the copy guard, both directions.
 *
 * Negative fixtures prove a bare `live`/`uptime72h` sentence and a price dated by `checkedAt` are
 * caught. The real page and the real copy functions prove the shipped sentences are clean.
 */

describe("the observatory copy guard catches the defect (#776)", () => {
  it("fails a sentence that uses uptime72h without the record date", () => {
    const problems = findUnsafeSentences("98% of live hosts report 100% uptime72h.");
    expect(problems.map((problem) => problem.rule).join(" ")).toMatch(/uptime72h/);
  });

  it("fails a sentence that calls hosts live without the record date or our probe", () => {
    const problems = findUnsafeSentences("3,545 of the priced hosts are live and 438 are not live.");
    expect(problems.map((problem) => problem.rule).join(" ")).toMatch(/live flag/);
  });

  it("fails a price dated by checkedAt, the record date that never moves", () => {
    const problems = findUnsafeSentences("Each median call is dated by the row's checkedAt.");
    expect(problems.map((problem) => problem.rule).join(" ")).toMatch(/price dated by checkedAt/);
  });

  it("allows the same claims once they carry the record date or our own probe", () => {
    expect(findUnsafeSentences("3,545 priced hosts are live at the 2026-11-20 check and 438 are not live.")).toEqual([]);
    expect(findUnsafeSentences("Our own probe on 2026-12-05 re-checked 98 not-live hosts.")).toEqual([]);
    /** #778/R127: a path probe is our own evidence, so the sentence does not need the frozen record date. */
    expect(findUnsafeSentences("Liveness here is the listed path answering (79 live, 0 stale path, 2 dead host), never the root returning 200.")).toEqual([]);
    expect(findUnsafeSentences("The price is dated by its capture (2026-11-30), not by the row's checkedAt.")).toEqual([]);
  });

  it("still fails a live claim that names a path but does not say it answered", () => {
    const problems = findUnsafeSentences("The priced hosts are live and their paths are listed.");
    expect(problems.map((problem) => problem.rule).join(" ")).toMatch(/live flag/);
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
    for (const sentence of [coverageSentence(), livenessVocabularySentence()]) {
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
});

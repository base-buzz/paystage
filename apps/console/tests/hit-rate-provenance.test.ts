import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import PriceIndexPage from "../src/app/price-index/page";
import UnclaimedPricingPage from "../src/app/unclaimed/page";
import {
  ASSUMPTION_STATUS,
  OKLAHOMA_UNVERIFIED_ELSEWHERE,
  OPEN_DATA_ROUTE_UNMEASURED,
  PILOT,
  PROVENANCE_ROWS,
  TWO_MEASUREMENTS,
  UNVERIFIED_ELSEWHERE,
  provenanceGaps,
} from "../src/lib/hit-rate-provenance";

const textOf = (page: () => ReactElement) =>
  renderToStaticMarkup(page())
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/gi, "'")
    .replace(/&(?:#x?[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ");

const pageText = () => textOf(PriceIndexPage);
const unclaimedText = () => textOf(UnclaimedPricingPage);

describe("the unclaimed hit rate's provenance (#721, #722)", () => {
  it("every published figure has a state, a file, a date and a basis", () => {
    expect(PROVENANCE_ROWS.length).toBeGreaterThanOrEqual(8);
    for (const row of PROVENANCE_ROWS) {
      expect(provenanceGaps(row), `${row.id} is missing its provenance`).toEqual([]);
    }
    const states = new Set(PROVENANCE_ROWS.map((row) => row.state));
    expect(states).toEqual(new Set(["Wisconsin", "Oklahoma"]));
    expect(PILOT.state).toBe("Wisconsin");
    expect(PILOT.first).toBe(true);
  });

  it("renders each rate inside a row that also names its state, file and date", () => {
    const html = renderToStaticMarkup(PriceIndexPage());
    const rows = html.split(/<tr[\s>]/).slice(1);
    for (const row of PROVENANCE_ROWS) {
      const rendered = rows.find((candidate) => candidate.includes(row.valueDisplay));
      expect(rendered, `${row.id} (${row.valueDisplay}) is not rendered`).toBeTruthy();
      expect(rendered, `${row.id} renders its value without its state`).toContain(row.state);
      expect(rendered, `${row.id} renders its value without its file`).toContain(row.file);
      expect(rendered, `${row.id} renders its value without its date`).toContain(row.dateRead);
    }
  });

  it("prints each measured rate exactly once, so a second copy cannot appear without its provenance", () => {
    const text = pageText();
    for (const row of PROVENANCE_ROWS.filter((candidate) => candidate.kind === "rate")) {
      const occurrences = text.split(row.valueDisplay).length - 1;
      expect(occurrences, `${row.id} (${row.valueDisplay}) should be printed once, found ${occurrences}`).toBe(1);
    }
  });

  it("says the rate is measured in one state and unverified elsewhere, and never merges the two", () => {
    const text = pageText();
    expect(text).toContain("measured in Wisconsin on 2026-12-03; unverified elsewhere");
    expect(text).toContain("measured in Oklahoma; unverified elsewhere");
    expect(text).toContain("never combined");
    expect(text).toContain(TWO_MEASUREMENTS.slice(0, 40));
    expect(text).toContain(UNVERIFIED_ELSEWHERE);
    expect(text).toContain(OKLAHOMA_UNVERIFIED_ELSEWHERE);
    expect(text).toContain(ASSUMPTION_STATUS.slice(0, 40));
    expect(text).toContain("Wisconsin");
    expect(text).toContain("pilot");
  });

  it("carries the Wisconsin state and measurement date on every page that quotes its figures", () => {
    for (const [surface, text] of [
      ["/price-index", pageText()],
      ["/unclaimed", unclaimedText()],
    ] as const) {
      expect(text, `${surface} quotes the figure without the provenance sentence`).toContain(UNVERIFIED_ELSEWHERE);
      expect(UNVERIFIED_ELSEWHERE, `${surface} has no measurement date`).toMatch(
        /^measured in Wisconsin on \d{4}-\d{2}-\d{2}; unverified elsewhere$/,
      );
    }
    const unclaimed = unclaimedText();
    expect(unclaimed).toContain("$270.89");
    expect(unclaimed).toContain("$1,595.00");
  });

  it("every page quoting the rate also names the Texas 2021 open-data file as unmeasured (#1867)", () => {
    for (const [surface, text] of [
      ["/price-index", pageText()],
      ["/unclaimed", unclaimedText()],
    ] as const) {
      expect(text, `${surface} quotes the rate without the Texas 2021 caveat`).toContain(OPEN_DATA_ROUTE_UNMEASURED);
      expect(text, `${surface} does not name the Texas 2021 file`).toMatch(/Texas[^.\n]{0,160}2021/);
      expect(text, `${surface} does not say the Texas file is unmeasured`).toMatch(/unmeasured|non-tabular/i);
      expect(text, `${surface} does not name Wisconsin as the sole population`).toContain("only measured population");
    }
  });

  it("derives each rate from its own counts and refuses a zero denominator", () => {
    for (const row of PROVENANCE_ROWS.filter((candidate) => candidate.kind === "rate")) {
      expect(row.denominator, `${row.id} has no denominator`).toBeGreaterThan(0);
      expect(row.valueDisplay).toBe(`${((row.numerator ?? 0) / (row.denominator ?? 1) * 100).toFixed(1)}%`);
    }
    const recall = PROVENANCE_ROWS.find((row) => row.id === "ok-recall");
    const precision = PROVENANCE_ROWS.find((row) => row.id === "ok-precision");
    expect(recall?.denominator).not.toBe(precision?.denominator);
    expect(provenanceGaps({ ...recall!, dateRead: "", file: "", state: "" })).toEqual(
      expect.arrayContaining([expect.stringContaining("no dateRead")]),
    );
  });
});

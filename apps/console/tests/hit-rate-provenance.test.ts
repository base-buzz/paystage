import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PriceIndexPage from "../src/app/price-index/page";
import {
  ASSUMPTION_STATUS,
  OKLAHOMA_UNVERIFIED_ELSEWHERE,
  PILOT,
  PROVENANCE_ROWS,
  TWO_MEASUREMENTS,
  UNVERIFIED_ELSEWHERE,
  provenanceGaps,
} from "../src/lib/hit-rate-provenance";

const pageText = () =>
  renderToStaticMarkup(PriceIndexPage())
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/gi, "'")
    .replace(/&(?:#x?[0-9a-f]+|[a-z]+);/gi, " ")
    .replace(/\s+/g, " ");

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
    expect(text).toContain("measured in Wisconsin; unverified elsewhere");
    expect(text).toContain("measured in Oklahoma; unverified elsewhere");
    expect(text).toContain("never combined");
    expect(text).toContain(TWO_MEASUREMENTS.slice(0, 40));
    expect(text).toContain(UNVERIFIED_ELSEWHERE);
    expect(text).toContain(OKLAHOMA_UNVERIFIED_ELSEWHERE);
    expect(text).toContain(ASSUMPTION_STATUS.slice(0, 40));
    expect(text).toContain("Wisconsin");
    expect(text).toContain("pilot");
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

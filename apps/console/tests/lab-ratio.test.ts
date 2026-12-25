import { describe, expect, it } from "vitest";

import {
  FALLBACK_LABEL,
  ratioDisplay,
  ratioOf,
  ratioPointOf,
  resolveRatio,
  typedRatioOf,
} from "@/lib/lab-ratio";

/**
 * `/lab` ratios (#1057).
 *
 * The old page parsed every tile percentage out of the free-text headline. These cases pin the replacement contract:
 * the typed pair wins, the headline is a labelled fallback only when the pair is absent, a disagreement is a mismatch
 * rather than a winner, and a non-ratio headline is "no ratio" — never a zero.
 */
describe("ratioOf", () => {
  it("parses the slash form", () => {
    expect(ratioOf("4/12")).toEqual({ numerator: 4, denominator: 12 });
    expect(ratioOf(" 4 / 12 ")).toEqual({ numerator: 4, denominator: 12 });
  });

  it("parses the 'of' form, so a probe that prints a sentence still has a ratio", () => {
    expect(ratioOf("4 of 12")).toEqual({ numerator: 4, denominator: 12 });
  });

  it("refuses a non-ratio and a zero denominator", () => {
    expect(ratioOf("discovery captured")).toBeNull();
    expect(ratioOf("4/0")).toBeNull();
    expect(ratioOf(null)).toBeNull();
  });
});

describe("resolveRatio", () => {
  it("4/12 → 33%", () => {
    const resolution = resolveRatio("4/12", {});
    expect(resolution.kind).toBe("fallback");
    expect(ratioDisplay(resolution)).toEqual({ value: "33%", note: FALLBACK_LABEL, source: "headline" });
  });

  it("a headline that disagrees with summary.ratio is a mismatch, not a preference", () => {
    const resolution = resolveRatio("9/12", { ratio: { numerator: 4, denominator: 12 } });
    // 4/12 and 9/12 both exist: that is the mismatch the guard exists for, not a reason to pick 75%.
    expect(resolution.kind).toBe("mismatch");
    expect(ratioDisplay(resolution).value).toBe("mismatch");
    expect(ratioDisplay(resolution).source).toBe("mismatch");
  });

  it("uses the typed pair when the headline agrees", () => {
    const resolution = resolveRatio("4/12", { ratio: { numerator: 4, denominator: 12 } });
    expect(resolution.kind).toBe("typed");
    expect(ratioDisplay(resolution)).toEqual({ value: "33%", note: "typed pair", source: "typed" });
  });

  it('"4 of 12" with no ratio → a labelled fallback, not a silent parse', () => {
    const resolution = resolveRatio("4 of 12", {});
    expect(resolution.kind).toBe("fallback");
    const display = ratioDisplay(resolution);
    expect(display.value).toBe("33%");
    expect(display.note).toBe("parsed from headline");
  });

  it("a 4/12-vs-5/12 mismatch is flagged and nothing is chosen", () => {
    const resolution = resolveRatio("5/12", { ratio: { numerator: 4, denominator: 12 } });
    expect(resolution.kind).toBe("mismatch");
    const display = ratioDisplay(resolution);
    expect(display.value).toBe("mismatch");
    expect(display.note).toContain("5/12");
    expect(display.note).toContain("4/12");
    expect(display.note).toContain("no percentage chosen");
  });

  it("prefers the typed pair without a headline at all", () => {
    const resolution = resolveRatio(null, { ratio: { numerator: 4, denominator: 12 } });
    expect(resolution.kind).toBe("typed");
    expect(ratioDisplay(resolution).value).toBe("33%");
  });

  it("a non-ratio headline renders 'no ratio', never a zero", () => {
    const resolution = resolveRatio("discovery captured", {});
    expect(resolution.kind).toBe("none");
    expect(ratioDisplay(resolution)).toEqual({ value: "no ratio", note: null, source: "none" });
    // A row with no ratio contributes no point: a zero here would draw a measurement that was never made.
    expect(ratioPointOf("2026-12-13", "discovery captured", {})).toBeNull();
  });

  it("refuses an unreadable typed pair instead of falling back over it", () => {
    const resolution = resolveRatio("4/12", { ratio: "4/12" });
    expect(resolution.kind).toBe("invalid");
    expect(ratioDisplay(resolution).value).toBe("bad ratio");
  });

  it("typedRatioOf reads only a real pair", () => {
    expect(typedRatioOf({ ratio: { numerator: 4, denominator: 12 } })).toEqual({ numerator: 4, denominator: 12 });
    expect(typedRatioOf({ ratio: { numerator: 4 } })).toBeNull();
    expect(typedRatioOf({})).toBeNull();
  });
});

describe("ratioPointOf", () => {
  it("carries the provenance into the series", () => {
    expect(ratioPointOf("2026-12-13", "4/12", {})).toMatchObject({ value: 1 / 3, origin: "headline" });
    expect(ratioPointOf("2026-12-13", "4/12", { ratio: { numerator: 4, denominator: 12 } })).toMatchObject({
      value: 1 / 3,
      origin: "typed",
    });
  });

  it("does not add a point for a mismatch", () => {
    expect(ratioPointOf("2026-12-13", "5/12", { ratio: { numerator: 4, denominator: 12 } })).toBeNull();
  });
});

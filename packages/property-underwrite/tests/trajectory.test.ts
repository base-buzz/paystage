import { describe, expect, it } from "vitest";
import { buildTrajectory, TRAJECTORY_CAVEAT } from "../src/trajectory.js";
import type { Assessment } from "../src/types.js";

function assessment(year: number, assessed: number | null, market: number | null = null, recordId = `${year}`): Assessment {
  return {
    year,
    assessed,
    market,
    provenance: { source: "ny-assessment-rolls", recordId, snapshot: "2026-12-26" },
  };
}

describe("assessment trajectory", () => {
  it("orders points, computes deltas only between observed years and names gaps", () => {
    const trajectory = buildTrajectory([
      assessment(2024, 200000, 250000),
      assessment(2020, 100000, 120000),
      assessment(2021, 110000, 130000),
      assessment(2023, 150000, 180000),
    ]);

    expect(trajectory.points.map((point) => point.year)).toEqual([2020, 2021, 2023, 2024]);
    expect(trajectory.points.map((point) => point.assessedDelta)).toEqual([null, 10000, 40000, 50000]);
    expect(trajectory.points.map((point) => point.marketDelta)).toEqual([null, 10000, 50000, 70000]);
    expect(trajectory.summary).toMatchObject({
      firstYear: 2020,
      lastYear: 2024,
      firstAssessed: 100000,
      lastAssessed: 200000,
      assessedChange: 100000,
      gaps: [2022],
    });
    expect(trajectory.summary.cagr).toBeCloseTo((2 ** (1 / 4) - 1), 4);
    // The 2023 delta spans two years, so the single-year jump is 2024's +50,000.
    expect(trajectory.summary.largestJump).toEqual({ year: 2024, delta: 50000 });
  });

  it("carries provenance on every point and keeps every source row that made it", () => {
    const trajectory = buildTrajectory([
      assessment(2024, 100, 120, "row-a"),
      assessment(2024, 130, 150, "row-b"),
    ]);
    expect(trajectory.points).toHaveLength(1);
    expect(trajectory.points[0]).toMatchObject({ year: 2024, assessed: 130, market: 150 });
    expect(trajectory.points[0]?.provenance.map((p) => p.recordId)).toEqual(["row-a", "row-b"]);
  });

  it("returns nulls rather than zero-change or a CAGR from zero", () => {
    const empty = buildTrajectory([]);
    expect(empty.points).toEqual([]);
    expect(empty.summary).toMatchObject({
      firstYear: null,
      lastYear: null,
      firstAssessed: null,
      lastAssessed: null,
      assessedChange: null,
      cagr: null,
      largestJump: null,
      gaps: [],
    });

    const fromZero = buildTrajectory([assessment(2020, 0), assessment(2021, 100)]);
    expect(fromZero.summary.cagr).toBeNull();
    expect(fromZero.summary.assessedChange).toBe(100);

    const single = buildTrajectory([assessment(2024, 100)]);
    expect(single.summary.cagr).toBeNull();
    expect(single.summary.largestJump).toBeNull();
  });

  it("does not treat a missing value as zero change", () => {
    const trajectory = buildTrajectory([
      assessment(2020, 100),
      { year: 2021, assessed: null, market: null, provenance: { source: "ebrp-tax-roll", recordId: "x", snapshot: "s" } },
      assessment(2022, 140),
    ]);
    expect(trajectory.points.map((point) => point.assessedDelta)).toEqual([null, null, null]);
    expect(trajectory.summary.largestJump).toBeNull();
    expect(TRAJECTORY_CAVEAT).toContain("reassessment");
  });
});

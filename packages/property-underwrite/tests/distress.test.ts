import { describe, expect, it } from "vitest";
import { BASE_WEIGHT, buildDistressIndex, DEFAULT_WINDOW_DAYS, DISTRESS_CAVEAT } from "../src/distress.js";
import type { ServiceRequest } from "../src/types.js";

function request(overrides: Partial<ServiceRequest> & { uniqueKey: string }): ServiceRequest {
  return {
    createdAt: "2026-06-01T12:00:00.000",
    closedAt: null,
    agency: "HPD",
    complaintType: "HEAT/HOT WATER",
    descriptor: null,
    status: "Open",
    bbl: "4010030001",
    incidentAddress: "817 SYLVAN SHORES DR",
    addressKey: "817 SYLVAN SHORES DRIVE",
    borough: "QUEENS",
    provenance: {
      source: "nyc-311",
      recordId: overrides.uniqueKey,
      snapshot: "2026-12-26",
    },
    ...overrides,
  };
}

const now = "2026-12-26T00:00:00.000Z";

describe("311 distress index", () => {
  it("weights categories, keeps counts beside the score and excludes undated/out-of-window requests", () => {
    const requests = [
      request({ uniqueKey: "1", complaintType: "HEAT/HOT WATER", status: "Open", createdAt: "2026-06-01T12:00:00.000" }),
      request({ uniqueKey: "2", complaintType: "NOISE - RESIDENTIAL", status: "Closed", createdAt: "2026-07-01T12:00:00.000" }),
      request({ uniqueKey: "3", complaintType: "Brand New Type", status: "In Progress", createdAt: "2026-08-01T12:00:00.000" }),
      request({ uniqueKey: "4", complaintType: "HEAT/HOT WATER", status: "Open", createdAt: "2024-01-01T12:00:00.000" }),
      request({ uniqueKey: "5", complaintType: "HEAT/HOT WATER", status: "Open", createdAt: "" }),
    ];
    const index = buildDistressIndex(requests, { now });

    expect(index.window.days).toBe(DEFAULT_WINDOW_DAYS);
    expect(index.window.to).toBe(now);
    expect(index.requestCount).toBe(3);
    expect(index.weightedCount).toBe(5 + 1 + BASE_WEIGHT);
    expect(index.score).toBeCloseTo(7 / 3, 3);
    expect(index.distinctTypes).toBe(3);
    expect(index.categories.map((category) => [category.complaintType, category.count, category.weight])).toEqual([
      ["HEAT/HOT WATER", 1, 5],
      ["Brand New Type", 1, 1],
      ["NOISE - RESIDENTIAL", 1, 1],
    ]);
    expect(index.undated).toBe(1);
    // Open counts every open request in the input set, including the older one; undated also has a status.
    expect(index.open.count).toBe(4);
    expect(index.open.oldest).toBe("2024-01-01T12:00:00.000Z");
    expect(index.provenance).toEqual([{ source: "nyc-311", snapshot: "2026-12-26", count: 5 }]);
    expect(index.caveat).toBe(DISTRESS_CAVEAT);
    expect(index.caveat).toContain("report, not a finding");
  });

  it("does not count a request with no status as open", () => {
    const index = buildDistressIndex(
      [request({ uniqueKey: "1", status: null }), request({ uniqueKey: "2", status: "   " })],
      { now },
    );
    expect(index.open.count).toBe(0);
    expect(index.open.oldest).toBeNull();
  });

  it("returns a null score and zero counts for no requests, still with the caveat", () => {
    const index = buildDistressIndex([], { now, windowDays: 30 });
    expect(index.requestCount).toBe(0);
    expect(index.weightedCount).toBe(0);
    expect(index.score).toBeNull();
    expect(index.weightedPerYear).toBe(0);
    expect(index.distinctTypes).toBe(0);
    expect(index.open).toEqual({ count: 0, oldest: null });
    expect(index.provenance).toEqual([]);
    expect(index.caveat).toBe(DISTRESS_CAVEAT);
    expect(index.window.days).toBe(30);
  });

  it("refuses an unparseable now rather than guessing the window", () => {
    expect(() => buildDistressIndex([], { now: "not-a-date" })).toThrow(/now is not an instant/);
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildDistressIndex,
  ebrpTaxRoll,
  joinProperties,
  newYorkRoll,
  nyc311,
  ohioParcel,
  underwrite,
  type PropertyRecord,
  type ServiceRequest,
} from "../src/index.js";

const ctx = { snapshot: "2026-12-26", url: "https://example.test/dataset.csv" };
const ohRows = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/oh-parcels.sample.json", import.meta.url)), "utf8"),
) as Record<string, string>[];

const records: PropertyRecord[] = [
  ...ohRows.map((row) => ohioParcel(row, ctx)),
  newYorkRoll(
    {
      roll_year: "2023",
      county_name: "Albany",
      municipality_name: "Albany",
      swis_code: "010100",
      property_class: "210",
      print_key_code: "40.00-3-1",
      parcel_address_number: "817",
      parcel_address_street: "SYLVAN SHORES",
      parcel_address_suff: "DR",
      primary_owner_first_name: "LEROYAL",
      primary_owner_last_name: "WILSON",
      full_market_value: "140000",
      assessment_total: "110000",
    },
    ctx,
  ),
  newYorkRoll(
    {
      roll_year: "2024",
      county_name: "Albany",
      municipality_name: "Albany",
      swis_code: "010100",
      property_class: "210",
      print_key_code: "40.00-3-1",
      parcel_address_number: "817",
      parcel_address_street: "SYLVAN SHORES",
      parcel_address_suff: "DR",
      primary_owner_first_name: "LEROYAL",
      primary_owner_last_name: "WILSON",
      full_market_value: "150000",
      assessment_total: "120000",
    },
    ctx,
  ),
  ebrpTaxRoll(
    {
      assessment_no: "011-0499-3",
      tax_year: "2025",
      taxpayer_name: "WILSON, LEROYAL",
      parcel_address: "817 SYLVAN SHORES DR",
      fair_market_val: "150000",
      total_value: "15000",
    },
    ctx,
  ),
];

const requests: ServiceRequest[] = [
  nyc311(
    {
      unique_key: "1",
      created_date: "2026-06-01T12:00:00.000",
      complaint_type: "HEAT/HOT WATER",
      status: "Open",
      incident_address: "817 SYLVAN SHORES DR",
      agency: "HPD",
      borough: "QUEENS",
    },
    ctx,
  ),
  nyc311(
    {
      unique_key: "2",
      created_date: "2026-07-01T12:00:00.000",
      complaint_type: "NOISE - RESIDENTIAL",
      status: "Closed",
      incident_address: "1 Other Street",
      agency: "NYPD",
      borough: "QUEENS",
    },
    ctx,
  ),
];

const dockets = {
  snapshot: "2026-12-20",
  cases: [
    {
      caseId: "case-2",
      caseName: "Leroyal Wilson v. Example Holdings LLC",
      caseNumber: "3:24-cv-00002",
      court: "N.D. Ala.",
      url: "https://example.test/case-2",
    },
  ],
};

describe("underwrite answer", () => {
  it("assembles the cross-county answer with trajectory, distress, litigation, provenance and refusals", () => {
    const answer = underwrite({
      records,
      requests: requests.filter((request) => request.addressKey === "817 SYLVAN SHORES DRIVE"),
      dockets,
      query: { address: "817 Sylvan Shores Dr, South Vienna OH" },
      now: "2026-12-26T00:00:00.000Z",
      refusals: [{ source: "cook-assessor", reason: "not loaded in this fixture" }],
    });

    expect(answer.query.address).toBe("817 SYLVAN SHORES DRIVE");
    expect(answer.properties.map((match) => match.record.provenance.source).sort()).toEqual([
      "ebrp-tax-roll",
      "ny-assessment-rolls",
      "ny-assessment-rolls",
      "oh-parcels",
    ]);
    expect(answer.searched["oh-parcels"]).toBe(3);
    expect(answer.trajectory.points.map((point) => point.year)).toEqual([2023, 2024, 2025]);
    expect(answer.trajectory.points[1]).toMatchObject({ year: 2024, assessed: 120000, assessedDelta: 10000 });
    expect(answer.trajectory.points.every((point) => point.provenance.length > 0)).toBe(true);
    expect(answer.distress?.requestCount).toBe(1);
    expect(answer.distress?.score).toBe(5);
    expect(answer.distress?.provenance).toEqual([{ source: "nyc-311", snapshot: "2026-12-26", count: 1 }]);
    expect(answer.litigation?.flags).toHaveLength(1);
    expect(answer.litigation?.flags[0]?.matches[0]).toMatchObject({
      caseName: "Leroyal Wilson v. Example Holdings LLC",
      role: "plaintiff",
    });
    expect(answer.refusals).toEqual([{ source: "cook-assessor", reason: "not loaded in this fixture" }]);
    expect(answer.caveats.length).toBe(4);
    expect(answer.asOf).toBe("2026-12-26T00:00:00.000Z");
  });

  it("omits distress and litigation when no requests or dockets were supplied, and never invents an empty flag list", () => {
    const answer = underwrite({
      records,
      query: { parcelId: "010100:40.00-3-1" },
      now: "2026-12-26T00:00:00.000Z",
    });
    expect(answer.distress).toBeNull();
    expect(answer.litigation).toBeNull();
    expect(answer.properties).toHaveLength(2);
    expect(answer.caveats).toHaveLength(2);
  });

  it("filters 311 requests to the joined address before the index is built", () => {
    const joined = joinProperties(records, { address: "817 Sylvan Shores Dr" });
    const keys = new Set(joined.matches.map((match) => match.record.addressKey));
    const matching = requests.filter((request) => request.addressKey !== null && keys.has(request.addressKey));
    const index = buildDistressIndex(matching, { now: "2026-12-26T00:00:00.000Z" });
    expect(index.requestCount).toBe(1);
    expect(index.categories[0]?.complaintType).toBe("HEAT/HOT WATER");
  });
});

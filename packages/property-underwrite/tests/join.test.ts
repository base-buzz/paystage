import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  cookAssessor,
  ebrpTaxRoll,
  joinProperties,
  newYorkRoll,
  ohioParcel,
  parcelKey,
  type PropertyRecord,
} from "../src/index.js";

const ctx = { snapshot: "2026-12-26", url: "https://example.test/dataset.csv" };
const ohRows = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/oh-parcels.sample.json", import.meta.url)), "utf8"),
) as Record<string, string>[];

function ny(year: string, assessed: string, ownerLast = "WILSON"): Record<string, string> {
  return {
    roll_year: year,
    county_name: "Albany",
    municipality_name: "Albany",
    swis_code: "010100",
    property_class: "210",
    property_class_description: "One Family Year-Round Residence",
    print_key_code: "40.00-3-1",
    parcel_address_number: "817",
    parcel_address_street: "SYLVAN SHORES",
    parcel_address_suff: "DR",
    primary_owner_first_name: "LEROYAL",
    primary_owner_last_name: ownerLast,
    full_market_value: "150000",
    assessment_total: assessed,
  };
}

const records: PropertyRecord[] = [
  ...ohRows.map((row) => ohioParcel(row, ctx)),
  newYorkRoll(ny("2022", "100000"), ctx),
  newYorkRoll(ny("2023", "110000"), ctx),
  newYorkRoll(ny("2024", "120000"), ctx),
  cookAssessor(
    {
      pin: "32213210090000",
      year: "2024",
      class: "202",
      township_name: "Bloom",
      board_tot: "3294",
    },
    ctx,
  ),
  ebrpTaxRoll(
    {
      assessment_no: "011-0499-3",
      tax_year: "2025",
      taxpayer_name: "WILSON, LEROYAL",
      parcel_address: "817 SYLVAN SHORES DR",
      structure_use: "SINGLE FAMILY",
      unit_type: "DWELLING",
      fair_market_val: "150000",
      total_value: "15000",
    },
    ctx,
  ),
];

describe("cross-county join", () => {
  it("joins the same address across Ohio, New York and East Baton Rouge despite different spellings and cities", () => {
    const result = joinProperties(records, { address: "817 Sylvan Shores Dr, South Vienna OH" });
    expect(result.query.address).toBe("817 SYLVAN SHORES DRIVE");
    expect(result.matches.map((match) => match.record.provenance.source).sort()).toEqual([
      "ebrp-tax-roll",
      "ny-assessment-rolls",
      "ny-assessment-rolls",
      "ny-assessment-rolls",
      "oh-parcels",
    ]);
    for (const match of result.matches) {
      expect(match.matchedOn).toEqual(["address"]);
    }
    expect(result.searched).toEqual({
      "oh-parcels": 3,
      "ny-assessment-rolls": 3,
      "cook-assessor": 1,
      "ebrp-tax-roll": 1,
    });
    expect(result.truncated).toBe(false);
    expect(result.caveat).toContain("Owner matches are name equality");
  });

  it("joins the same owner across counties on the normalised person key", () => {
    const result = joinProperties(records, { owner: "Leroyal Wilson" });
    expect(result.query.owner).toBe("LEROYAL WILSON");
    expect(result.matches).toHaveLength(4);
    for (const match of result.matches) {
      expect(match.matchedOn).toContain("owner");
      expect(match.record.owners.some((owner) => owner.key === "LEROYAL WILSON")).toBe(true);
    }
    expect(result.matches.map((match) => match.record.provenance.source).sort()).toEqual([
      "ebrp-tax-roll",
      "ny-assessment-rolls",
      "ny-assessment-rolls",
      "ny-assessment-rolls",
    ]);
  });

  it("joins all roll years of one NY parcel on the parcel band, ignoring punctuation", () => {
    const result = joinProperties(records, { parcelId: "010100-40.00-3-1" });
    expect(result.query.parcel).toBe("010100400031");
    expect(parcelKey("010100:40.00-3-1")).toBe("010100400031");
    expect(result.matches).toHaveLength(3);
    expect(result.matches.map((match) => match.record.assessments[0]?.year)).toEqual([2022, 2023, 2024]);
    for (const match of result.matches) expect(match.matchedOn).toEqual(["parcel"]);
  });

  it("finds a Cook parcel with no address or owner by its PIN", () => {
    const result = joinProperties(records, { parcelId: "32213210090000" });
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.record.id).toBe("cook-assessor:32213210090000:2024");
    expect(result.matches[0]?.matchedOn).toEqual(["parcel"]);
  });

  it("lists every band that matched and returns a record once", () => {
    const result = joinProperties(records, {
      address: "817 Sylvan Shores Dr",
      owner: "Leroyal Wilson",
    });
    const ebrp = result.matches.find((match) => match.record.provenance.source === "ebrp-tax-roll");
    expect(ebrp?.matchedOn).toEqual(["address", "owner"]);
    expect(new Set(result.matches.map((match) => match.record.id)).size).toBe(result.matches.length);
    // A record that matches neither key is not returned.
    expect(result.matches.some((match) => match.record.provenance.source === "cook-assessor")).toBe(false);
  });

  it("truncates at the limit and says so", () => {
    const result = joinProperties(records, { owner: "Leroyal Wilson" }, 2);
    expect(result.matches).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });

  it("refuses an empty query instead of returning everything", () => {
    expect(() => joinProperties(records, {})).toThrow(/no address, parcel or owner/);
    expect(() => joinProperties(records, { address: "  " })).toThrow(/no address, parcel or owner/);
  });

  it("makes no match when no source holds the key, while searched still proves the scan ran", () => {
    const result = joinProperties(records, { address: "999 Nobody Ln" });
    expect(result.matches).toEqual([]);
    expect(result.searched["oh-parcels"]).toBe(3);
    expect(result.searched["ny-assessment-rolls"]).toBe(3);
  });
});

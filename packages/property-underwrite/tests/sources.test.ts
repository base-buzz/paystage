import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  cookAssessor,
  ebrpTaxRoll,
  newYorkRoll,
  nyc311,
  ohioParcel,
  type ServiceRequest,
  type PropertyRecord,
} from "../src/index.js";

const ctx = { snapshot: "2026-12-26", url: "https://example.test/dataset.csv" };

const ohRows = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/oh-parcels.sample.json", import.meta.url)), "utf8"),
) as Record<string, string>[];

const nyRow: Record<string, string> = {
  roll_year: "2024",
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
  primary_owner_mi: "",
  primary_owner_last_name: "WILSON",
  primary_owner_suffix: "",
  additional_owner_1_first: "",
  additional_owner_1_last_name: "",
  full_market_value: "150000",
  assessment_total: "120000",
};

const cookRow: Record<string, string> = {
  pin: "32213210090000",
  year: "2024",
  class: "202",
  township_name: "Bloom",
  mailed_tot: "3100",
  certified_tot: "3200",
  board_tot: "3294",
};

const ebrpRow: Record<string, string> = {
  assessment_no: "011-0499-3",
  assessment_no_new: "1104993",
  tax_year: "2025",
  taxpayer_name: "WILSON, LEROYAL",
  taxpayer_addr_1: "PO BOX 999",
  parcel_address: "817 SYLVAN SHORES DR",
  structure_use: "SINGLE FAMILY",
  unit_type: "DWELLING",
  fair_market_val: "150000",
  total_value: "15000",
};

const nycRow: Record<string, string> = {
  unique_key: "71582091",
  created_date: "2026-01-15T10:00:00.000",
  closed_date: "",
  agency: "HPD",
  complaint_type: "HEAT/HOT WATER",
  descriptor: "APARTMENT ONLY",
  status: "Open",
  bbl: "4010030001",
  incident_address: "817 SYLVAN SHORES DR",
  borough: "QUEENS",
};

/** The keys every property adapter returns; one schema means one key set. */
const PROPERTY_KEYS = [
  "address",
  "addressKey",
  "assessments",
  "id",
  "jurisdiction",
  "owners",
  "parcelId",
  "provenance",
  "state",
  "use",
].sort();

describe("five sources → one normalised schema", () => {
  it("normalises the three Ohio fixture parcels with provenance and no invented values", () => {
    const records = ohRows.map((row) => ohioParcel(row, ctx));
    expect(records).toHaveLength(3);

    const first = records[0] as PropertyRecord;
    expect(first.id).toBe("oh-parcels:39023-1301504672100023");
    expect(first.state).toBe("OH");
    expect(first.jurisdiction).toBe("Clark County, Ohio");
    expect(first.parcelId).toBe("39023-1301504672100023");
    expect(first.address).toBe("817  SYLVAN SHORES DR  SOUTH VIENNA 45369");
    expect(first.addressKey).toBe("817 SYLVAN SHORES DRIVE");
    expect(first.use).toEqual({ code: "511", description: "Res-Custom Code" });
    // Ohio's parcel file has no owner name and no assessed value: both stay empty, never zero-filled.
    expect(first.owners).toEqual([]);
    expect(first.assessments).toEqual([]);
    expect(first.provenance).toEqual({
      source: "oh-parcels",
      recordId: "39023-1301504672100023",
      snapshot: "2026-12-26",
      url: "https://clarkcountyauditor.org/Parcel?Parcel=1301504672100023",
    });
  });

  it("normalises a NY assessment roll row with its parcel key, owners and values", () => {
    const record = newYorkRoll(nyRow, ctx);
    expect(record.id).toBe("ny-assessment-rolls:010100:40.00-3-1:2024");
    expect(record.state).toBe("NY");
    expect(record.jurisdiction).toBe("Albany County, Albany, New York");
    expect(record.parcelId).toBe("010100:40.00-3-1");
    expect(record.addressKey).toBe("817 SYLVAN SHORES DRIVE");
    expect(record.use).toEqual({
      code: "210",
      description: "One Family Year-Round Residence",
    });
    expect(record.owners).toHaveLength(1);
    expect(record.owners[0]).toMatchObject({ name: "LEROYAL WILSON", key: "LEROYAL WILSON" });
    expect(record.assessments[0]).toMatchObject({ year: 2024, assessed: 120000, market: 150000 });
    expect(record.assessments[0]?.provenance).toEqual(record.provenance);
  });

  it("normalises Cook assessor values using the final board total and says which stage it used", () => {
    const record = cookAssessor(cookRow, ctx);
    expect(record.id).toBe("cook-assessor:32213210090000:2024");
    expect(record.state).toBe("IL");
    expect(record.jurisdiction).toBe("Cook County, Illinois (Bloom)");
    expect(record.parcelId).toBe("32213210090000");
    // Cook's file has no situs address and no owner; nothing is copied in from another dataset.
    expect(record.address).toBeNull();
    expect(record.addressKey).toBeNull();
    expect(record.owners).toEqual([]);
    expect(record.use).toEqual({ code: "202", description: null });
    expect(record.assessments[0]).toMatchObject({ year: 2024, assessed: 3294, market: null });
    expect(record.assessments[0]?.provenance.recordId).toBe("32213210090000:2024:board");

    const certified = cookAssessor({ ...cookRow, board_tot: "0" }, ctx);
    expect(certified.assessments[0]?.assessed).toBe(3200);
    expect(certified.assessments[0]?.provenance.recordId).toMatch(/:certified$/);
    const mailed = cookAssessor({ ...cookRow, board_tot: "0", certified_tot: "0" }, ctx);
    expect(mailed.assessments[0]?.assessed).toBe(3100);
    expect(mailed.assessments[0]?.provenance.recordId).toMatch(/:mailed$/);
  });

  it("normalises the EBRP tax roll with the real Socrata columns and the physical situs only", () => {
    const record = ebrpTaxRoll(ebrpRow, ctx);
    expect(record.id).toBe("ebrp-tax-roll:011-0499-3:2025:0");
    expect(record.state).toBe("LA");
    expect(record.jurisdiction).toBe("East Baton Rouge Parish, Louisiana");
    expect(record.parcelId).toBe("011-0499-3");
    expect(record.address).toBe("817 SYLVAN SHORES DR");
    expect(record.addressKey).toBe("817 SYLVAN SHORES DRIVE");
    expect(record.address).not.toContain("PO BOX");
    expect(record.owners[0]).toMatchObject({ key: "LEROYAL WILSON" });
    expect(record.use).toEqual({ code: "DWELLING", description: "SINGLE FAMILY" });
    expect(record.assessments[0]).toMatchObject({ year: 2025, assessed: 15000, market: 150000 });
    expect(record.assessments[0]?.provenance.snapshot).toBe("2026-12-26");
  });

  it("normalises an NYC 311 request into the service-request schema with provenance", () => {
    const request = nyc311(nycRow, ctx);
    const expected: ServiceRequest = {
      uniqueKey: "71582091",
      createdAt: "2026-01-15T10:00:00.000",
      closedAt: null,
      agency: "HPD",
      complaintType: "HEAT/HOT WATER",
      descriptor: "APARTMENT ONLY",
      status: "Open",
      bbl: "4010030001",
      incidentAddress: "817 SYLVAN SHORES DR",
      addressKey: "817 SYLVAN SHORES DRIVE",
      borough: "QUEENS",
      provenance: {
        source: "nyc-311",
        recordId: "71582091",
        snapshot: "2026-12-26",
        url: "https://example.test/dataset.csv",
      },
    };
    expect(request).toEqual(expected);
  });

  it("returns the same key set for every county's property record", () => {
    const records = [
      ohioParcel(ohRows[0] as Record<string, string>, ctx),
      newYorkRoll(nyRow, ctx),
      cookAssessor(cookRow, ctx),
      ebrpTaxRoll(ebrpRow, ctx),
    ];
    for (const record of records) {
      expect(Object.keys(record).sort()).toEqual(PROPERTY_KEYS);
      expect(record.provenance.snapshot).toBe("2026-12-26");
      expect(record.provenance.source).toBeTruthy();
      expect(record.provenance.recordId).toBeTruthy();
    }
  });
});

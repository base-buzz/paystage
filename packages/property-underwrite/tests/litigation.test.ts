import { describe, expect, it } from "vitest";
import {
  LITIGATION_CAVEAT,
  ownerKey,
  ownerLitigationFlags,
  splitCaption,
  type DocketCase,
  type PropertyRecord,
} from "../src/index.js";

function record(owners: string[]): PropertyRecord {
  return {
    id: "ebrp-tax-roll:011-0499-3:2025:0",
    jurisdiction: "East Baton Rouge Parish, Louisiana",
    state: "LA",
    parcelId: "011-0499-3",
    addressKey: "817 SYLVAN SHORES DRIVE",
    address: "817 SYLVAN SHORES DR",
    use: null,
    owners: owners.map((name) => ({
      name,
      key: ownerKey(name),
      provenance: { source: "ebrp-tax-roll", recordId: "011-0499-3:2025:0", snapshot: "2026-12-26" },
    })),
    assessments: [],
    provenance: { source: "ebrp-tax-roll", recordId: "011-0499-3:2025:0", snapshot: "2026-12-26" },
  };
}

const dockets = {
  snapshot: "2026-12-20",
  cases: [
    {
      caseId: "case-1",
      caseName: "Clouser v. YHB Long Beach LLC",
      caseNumber: "2:24-cv-00001",
      court: "E.D.N.Y.",
      url: "https://example.test/case-1",
    },
    {
      caseId: "case-2",
      caseName: "Leroyal Wilson v. Example Holdings LLC",
      caseNumber: "3:24-cv-00002",
      court: "N.D. Ala.",
    },
    {
      caseId: "case-3",
      caseName: "Smith v. Jones",
      caseNumber: "1:24-cv-00003",
      court: "S.D.N.Y.",
    },
  ] satisfies DocketCase[],
};

describe("owner litigation flags", () => {
  it("splits a caption on v. and keeps party roles", () => {
    expect(splitCaption("Clouser v. YHB Long Beach LLC")).toEqual({
      plaintiffs: ["Clouser"],
      defendants: ["YHB Long Beach LLC"],
      single: [],
    });
    expect(splitCaption("A and B vs. C")).toEqual({
      plaintiffs: ["A", "B"],
      defendants: ["C"],
      single: [],
    });
    expect(splitCaption("In re Acme LLC")).toEqual({
      plaintiffs: [],
      defendants: [],
      single: ["In re Acme LLC"],
    });
  });

  it("flags each owner's caption parties with role, band and docket provenance", () => {
    const { flags, truncated, searchedCases } = ownerLitigationFlags(
      [record(["YHB Long Beach LLC", "Leroyal Wilson"])],
      dockets,
    );
    expect(searchedCases).toBe(3);
    expect(truncated).toBe(false);

    const yhb = flags.find((flag) => flag.ownerKey === "YHB LONG BEACH");
    expect(yhb?.matches).toHaveLength(1);
    expect(yhb?.matches[0]).toMatchObject({
      ownerName: "YHB Long Beach LLC",
      ownerKey: "YHB LONG BEACH",
      caseName: "Clouser v. YHB Long Beach LLC",
      caseNumber: "2:24-cv-00001",
      court: "E.D.N.Y.",
      caseId: "case-1",
      partyName: "YHB Long Beach LLC",
      band: "caption-party",
      role: "defendant",
    });
    expect(yhb?.matches[0]?.provenance).toEqual({
      source: "federal-dockets",
      recordId: "case-1:YHB Long Beach LLC",
      snapshot: "2026-12-20",
      url: "https://example.test/case-1",
    });

    const wilson = flags.find((flag) => flag.ownerKey === "LEROYAL WILSON");
    expect(wilson?.matches[0]).toMatchObject({ role: "plaintiff", partyName: "Leroyal Wilson" });
    expect(wilson?.matches[0]?.provenance.url).toBeUndefined();
  });

  it("refuses a one-token owner key instead of matching every surname", () => {
    const { flags } = ownerLitigationFlags([record(["Smith"])], dockets);
    expect(flags).toEqual([
      { ownerName: "Smith", ownerKey: "SMITH", matches: [], refused: "one-token-name" },
    ]);
  });

  it("does not match a surname substring or a different middle name", () => {
    const { flags } = ownerLitigationFlags(
      [record(["John Smith", "John Smythe"])],
      {
        snapshot: "2026-12-20",
        cases: [{ caseId: "c", caseName: "Smith v. Jones", caseNumber: "1", court: "S.D.N.Y." }],
      },
    );
    // John Smith is two tokens and matches the `Smith` party? No: keys are `JOHN SMITH` vs `SMITH`.
    expect(flags).toEqual([]);
    expect(LITIGATION_CAVEAT).toContain("not a finding");
  });

  it("caps matches per owner and sets truncated only when cases beyond the cap exist", () => {
    const cases: DocketCase[] = Array.from({ length: 4 }, (_, i) => ({
      caseId: `c-${i}`,
      caseName: `Leroyal Wilson v. Example ${i} LLC`,
      caseNumber: `${i}`,
      court: "N.D. Ala.",
    }));
    const capped = ownerLitigationFlags([record(["Leroyal Wilson"])], { snapshot: "2026-12-20", cases }, { maxMatchesPerOwner: 2 });
    expect(capped.truncated).toBe(true);
    expect(capped.flags[0]?.matches).toHaveLength(2);

    const exact = ownerLitigationFlags([record(["Leroyal Wilson"])], { snapshot: "2026-12-20", cases: cases.slice(0, 2) }, { maxMatchesPerOwner: 2 });
    expect(exact.truncated).toBe(false);
  });
});

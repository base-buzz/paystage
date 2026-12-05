import { describe, expect, it } from "vitest";

import {
  COMPLIANCE_BOUNDARY,
  EVIDENCE_FIELDS,
  FIRST_PRODUCT,
  IMPLEMENTATION_STATUS,
  INPUT_FIELDS,
  NOTICE_MANIFEST,
  OUTPUT_FIELDS,
  PRODUCT_NAME,
  THRESHOLDS,
  manifestGaps,
  shapeGaps,
  thresholdGaps,
} from "@/lib/notice-manifest";

/**
 * #732 — the first-product manifest is a statute's amount and window turned into a product contract.
 *
 * The ways it can be wrong while typechecking are both provenance:
 *
 *  1. a threshold loses its state, citation, URL or read date, and a legal number becomes a guess;
 *  2. the shape stops requiring the evidence that makes a notice provable, or the compliance boundary starts reading
 *     like a verdict.
 *
 * The negative cases below are the point: a manifest that only passes the good record tests nothing.
 */
describe("first-product manifest (#732)", () => {
  it("names due-diligence notice fulfilment as the first product, as a shape", () => {
    expect(PRODUCT_NAME).toBe("due-diligence notice fulfilment");
    expect(FIRST_PRODUCT.rank).toBe(1);
    expect(FIRST_PRODUCT.soldTo).toBe("the holder");
    expect(FIRST_PRODUCT.dataPresent).toBe(false);
    expect(IMPLEMENTATION_STATUS).toMatch(/shape only/i);
    expect(manifestGaps()).toEqual([]);
  });

  it("quotes the Florida threshold with its state, citation, URL and read date", () => {
    expect(THRESHOLDS.length).toBeGreaterThanOrEqual(1);
    for (const threshold of THRESHOLDS) {
      expect(threshold.state).toBe("Florida");
      expect(threshold.statute).toContain("717.117");
      expect(threshold.url).toMatch(/^https:\/\/www\.leg\.state\.fl\.us\//);
      expect(threshold.dateRead).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(thresholdGaps(threshold)).toEqual([]);
    }
    const [first] = THRESHOLDS;
    expect(first.amount.usd).toBe(50);
    expect(first.window.minDaysBeforeFiling).toBe(90);
    expect(first.window.maxDaysBeforeFiling).toBe(180);
    expect(first.quote).toContain("$50 or more");
    expect(first.quote).toContain("90 days");
    expect(first.quote).toContain("180 days");
  });

  it("states an input contract a dormant list can satisfy", () => {
    expect(shapeGaps(INPUT_FIELDS)).toEqual([]);
    const names = INPUT_FIELDS.map((field) => field.name);
    expect(names).toContain("ownerLastKnownAddress");
    expect(names).toContain("propertyValueUsd");
    expect(names).toContain("reportDueDate");
  });

  it("states an output contract whose notice records carry evidence of sending", () => {
    expect(shapeGaps(OUTPUT_FIELDS)).toEqual([]);
    const names = OUTPUT_FIELDS.map((field) => field.name);
    expect(names).toContain("evidenceOfSending");
    expect(names).toContain("noticeDate");
    expect(names).toContain("channel");
    expect(names).toContain("recipientAddress");
    expect(EVIDENCE_FIELDS.map((field) => field.name)).toEqual(["kind", "capturedAt", "reference"]);
    expect(NOTICE_MANIFEST.output.neverEmitted).toMatch(/compliance verdict/);
  });

  it("publishes the compliance boundary that we do not decide compliance or give legal advice", () => {
    expect(COMPLIANCE_BOUNDARY).toBe(
      "We produce notices and evidence of sending. We do not decide whether a holder complied with any statute, and we do not offer legal advice.",
    );
  });

  it("turns red when a threshold loses its citation", () => {
    const broken = { ...THRESHOLDS[0], citation: "" };
    expect(thresholdGaps(broken)).toContain(`${THRESHOLDS[0].id}: no citation`);
  });

  it("turns red when a quote no longer contains the amount or window", () => {
    const broken = { ...THRESHOLDS[0], quote: "Property may be reported at any time." };
    const gaps = thresholdGaps(broken);
    expect(gaps.some((gap) => gap.includes("quote does not contain $50"))).toBe(true);
    expect(gaps.some((gap) => gap.includes("quote does not contain 90 days"))).toBe(true);
  });

  it("turns red when the output loses evidence of sending", () => {
    const broken = {
      ...NOTICE_MANIFEST,
      output: {
        ...NOTICE_MANIFEST.output,
        requiredFields: NOTICE_MANIFEST.output.requiredFields.filter((field) => field.name !== "evidenceOfSending"),
      },
    };
    expect(manifestGaps(broken)).toContain("output: no evidenceOfSending field");
  });

  it("turns red when the boundary weakens", () => {
    const broken = {
      ...NOTICE_MANIFEST,
      complianceBoundary: {
        ...NOTICE_MANIFEST.complianceBoundary,
        statement: "We decide whether the holder complied and offer legal advice.",
      },
    };
    expect(manifestGaps(broken).some((gap) => gap.includes("compliance boundary does not say"))).toBe(true);
  });
});

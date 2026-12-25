import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PricingPage from "@/app/pricing/page";
import {
  X402_LIST,
  X402_LIST_ASSESSMENT_NOTE,
  X402_LIST_ATTRIBUTION,
  X402_LIST_LICENSE,
  X402_LIST_SOURCE_URL,
  X402_LIST_STATUS_NOTE,
  x402ListAgreementSentence,
  x402ListAttribution,
  x402ListCensusSentence,
  x402ListFetchDate,
  x402ListGradeSentence,
  x402ListImportSentence,
  x402ListPaymentReadySentence,
  x402ListPriceSentence,
  x402ListReadSentence,
  x402ListSettlementGuardSentence,
  x402ListSettlementSentence,
  x402ListStatusSentence,
  x402ListTractionDetailSentence,
  x402ListTractionSentence,
  x402ListTractionSplitSentence,
} from "@/lib/x402-list";

/**
 * #1298: the x402-list.com capture carries the CC BY 4.0 attribution, every host row's `source`
 * includes `x402-list`, the diff of hosts outside our census is computed, and `status` stays
 * x402-list.com's own third-party field rather than a PayStage liveness claim.
 */
describe("the x402-list.com capture", () => {
  it("names x402-list.com and the CC BY 4.0 attribution", () => {
    expect(X402_LIST_ATTRIBUTION).toBe("Data: x402-list.com (CC BY 4.0)");
    expect(X402_LIST.attribution).toBe(X402_LIST_ATTRIBUTION);
    expect(x402ListAttribution()).toBe(X402_LIST_ATTRIBUTION);
    expect(X402_LIST.license).toBe(X402_LIST_LICENSE);
    expect(X402_LIST.source.name).toBe("x402-list.com");
    expect(X402_LIST.source.url).toBe(X402_LIST_SOURCE_URL);
    expect(X402_LIST.source.attributionRequired).toBe(true);
    expect(X402_LIST.source.url).toContain("x402-list.com");
    expect(X402_LIST.attribution).toMatch(/CC BY 4\.0/);
  });

  it("carries every host's source as x402-list", () => {
    expect(X402_LIST.hosts.length).toBe(X402_LIST.counts.hosts);
    expect(X402_LIST.hosts.length).toBeGreaterThan(0);
    for (const host of X402_LIST.hosts) {
      expect(Array.isArray(host.source)).toBe(true);
      expect(host.source).toContain("x402-list");
    }
  });

  it("computes the diff of hosts outside the census", () => {
    expect(X402_LIST.census.hosts).toBeGreaterThan(0);
    expect(X402_LIST.census.hostsOutsideCensus).toBe(X402_LIST.outsideCensus.length);
    expect(X402_LIST.census.hostsOutsideCensus + X402_LIST.census.hostsInCensus).toBe(X402_LIST.counts.hosts);
    const hostSet = new Set(X402_LIST.hosts.map((row) => row.host));
    for (const host of X402_LIST.outsideCensus) expect(hostSet.has(host)).toBe(true);
    expect(Array.isArray(X402_LIST.diff.added)).toBe(true);
    expect(Array.isArray(X402_LIST.diff.removed)).toBe(true);
    for (const host of X402_LIST.diff.added) expect(X402_LIST.outsideCensus).toContain(host);
    expect(X402_LIST.diff.previousAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(x402ListCensusSentence()).toContain(`${X402_LIST.census.hostsOutsideCensus} outside it`);
    expect(x402ListCensusSentence()).toContain(X402_LIST.census.at);
  });

  it("stores the five list-exposed assessment families with source x402-list and the read date, never synthesis or zeroed traction", () => {
    expect(X402_LIST.assessmentNote).toBe(X402_LIST_ASSESSMENT_NOTE);
    expect(X402_LIST.assessments.source).toBe("x402-list");
    expect(X402_LIST.assessments.readAt).toBe(X402_LIST.fetchedAt);
    expect(X402_LIST.assessments.readDate).toBe(X402_LIST.at);
    expect(X402_LIST.assessments.families).toEqual(["reliability", "compliance", "economics", "risk", "traction"]);
    expect(X402_LIST.assessments.excludedFamilies).toContain("synthesis");
    expect(X402_LIST.assessments.servicesWithAssessment).toBe(X402_LIST.fetched);
    const tractionTotal = Object.values(X402_LIST.assessments.tractionStatuses).reduce((a, b) => a + b, 0);
    const complianceTotal = Object.values(X402_LIST.assessments.complianceGrades).reduce((a, b) => a + b, 0);
    expect(tractionTotal).toBe(X402_LIST.fetched);
    expect(complianceTotal).toBe(X402_LIST.fetched);
    expect(X402_LIST.assessments.riskLevels).toEqual({ clean: X402_LIST.fetched });
    // The generated summary must not present synthesis as a measured family.
    expect(Object.hasOwn(X402_LIST.assessments, "synthesis")).toBe(false);
  });

  it("keeps status as x402-list.com's own status field, not a liveness claim", () => {
    expect(X402_LIST.statusNote).toBe(X402_LIST_STATUS_NOTE);
    expect(X402_LIST.statusNote).toMatch(/not a liveness/i);
    expect(x402ListStatusSentence()).toMatch(/third-party status, not a liveness claim/i);
    expect(x402ListStatusSentence()).toContain(X402_LIST.at);
    for (const host of X402_LIST.hosts) {
      expect(Object.hasOwn(host, "live")).toBe(false);
      expect(Object.hasOwn(host, "alive")).toBe(false);
      expect(Object.keys(host.statuses).every((status) => ["online", "offline", "degraded", "unknown"].includes(status))).toBe(true);
    }
    expect(x402ListFetchDate()).toBe(X402_LIST.at);
    expect(X402_LIST.complete).toBe(true);
    expect(X402_LIST.fetched).toBe(X402_LIST.sourceTotal);
  });
});

describe("the x402-list agreement audit (#1691)", () => {
  it("derives the audit, grade, body-only v1 and import copy from the generated snapshot", () => {
    const agreement = X402_LIST.agreement;
    expect(agreement).toBeTruthy();
    if (!agreement) return;
    expect(X402_LIST.counts.importSharePct).toBe(19.9);
    expect(X402_LIST.counts.imported).toBe(376);
    expect(agreement.buckets.our402Ready).toBe(1157);
    expect(agreement.overlap).toBe(1169);
    expect(agreement.agreeSharePct).toBe(99);
    expect(agreement.buckets.not402Ready).toBe(52);
    expect(agreement.buckets.nullCheckedReady).toBe(487);
    expect(agreement.priceAgreement.sampled).toBe(20);
    expect(agreement.priceAgreement.exact).toBe(18);
    expect(agreement.priceAgreement.higherAtProbe[0].slug).toBe("laminarity-relay");
    expect(agreement.priceAgreement.unparsed[0].slug).toBe("hibra-ai-swap");
    expect(agreement.assessments.gradeA).toBe(1809);
    expect(agreement.assessments.graded).toBe(1849);
    expect(agreement.assessments.gradeASharePct).toBe(97.8);
    expect(agreement.assessments.gradeAWithFailedCheck).toBe(48);
    expect(agreement.bodyOnlyV1.slug).toBe("hibra-ai-swap");
    expect(agreement.bodyOnlyV1.paymentRequiredHeader).toBe(false);
    expect(agreement.bodyOnlyV1.x402Version).toBe(1);

    expect(x402ListReadSentence()).toContain(X402_LIST.at);
    expect(x402ListReadSentence()).toContain("1,888");
    expect(x402ListAgreementSentence()).toContain("1,157");
    expect(x402ListAgreementSentence()).toContain("1,169");
    expect(x402ListAgreementSentence()).toContain("99.0%");
    expect(x402ListAgreementSentence()).toContain("52");
    expect(x402ListAgreementSentence()).toContain("487");
    expect(x402ListPriceSentence()).toContain("18 of 20");
    expect(x402ListPriceSentence()).toContain("laminarity-relay");
    expect(x402ListPriceSentence()).toContain("23% higher");
    expect(x402ListGradeSentence()).toContain("envelope-shape");
    expect(x402ListGradeSentence()).toContain("97.8%");
    expect(x402ListGradeSentence()).toContain("48");
    expect(x402ListPaymentReadySentence()).toContain("body-only v1");
    expect(x402ListPaymentReadySentence()).toContain("hibra-ai-swap");
    expect(x402ListPaymentReadySentence()).toContain("PAYMENT-REQUIRED");
    expect(x402ListImportSentence()).toContain("19.9%");
  });

  it("is derived, not typed: changing the snapshot numbers changes the rendered sentences", () => {
    const agreement = X402_LIST.agreement;
    expect(agreement).toBeTruthy();
    if (!agreement) return;
    const mutated = {
      ...X402_LIST,
      agreement: {
        ...agreement,
        buckets: { ...agreement.buckets, our402Ready: 1000, our402NotReady: 0, not402Ready: 7, nullCheckedReady: 9 },
        overlap: 1000,
        agreeSharePct: 100,
      },
    };
    expect(x402ListAgreementSentence(mutated)).toContain("1,000");
    expect(x402ListAgreementSentence(mutated)).not.toBe(x402ListAgreementSentence());
    expect(x402ListAgreementSentence(mutated)).toContain("100.0%");
  });

  it("derives the R656 traction reconciliation and shows its chain and attribution caveat", () => {
    const traction = X402_LIST.traction;
    expect(traction).toBeTruthy();
    if (!traction) return;
    expect(traction.at).toBe("2026-12-20");
    expect(Math.round(traction.perService.sumUsd30d)).toBe(347584);
    expect(Math.round(traction.stats.volumeUsd30d)).toBe(398646);
    expect(traction.byNetworkClass["Base-only"].sharePct).toBe(35);
    expect(traction.byNetworkClass["Base+Solana"].sharePct).toBe(64.7);
    expect(traction.hostClass.our402.sharePct).toBe(72.7);
    expect(traction.topServices.largest.shareOfPerServicePct).toBe(59);
    expect(traction.topServices.largest.baseShareOfListPct).toBe(12.2);
    expect(traction.topServices.largest.topBuyerSharePct).toBe(95.6);
    expect(traction.topServices.baseAgreement.agreementPct).toBe(99.5);
    expect(traction.facilitator.gapPct).toBe(0.8);
    expect(traction.stats.coverageOfMeasuredFlowPct).toBe(16.7);

    const sentence = x402ListTractionSentence();
    for (const needle of ["facilitator-settled USDC only", "$347,584", "$398,646"]) {
      expect(sentence).toContain(needle);
    }
    const split = x402ListTractionSplitSentence();
    for (const needle of ["35.0%", "64.7%", "72.7%"]) {
      expect(split).toContain(needle);
    }
    const detail = x402ListTractionDetailSentence();
    for (const needle of [
      "laso-finance",
      "$205,161",
      "59.0%",
      "$24,940",
      "95.6%",
      "bitrefill",
      "$1,840",
      "$639,216",
      "ax1-console",
      "99.5%",
      "$2,096,237",
      "$2,114,080",
      "0.8%",
      "16.7%",
      "Never compare x402-list's traction with our Base-USDC settlement count without the chain and attribution caveat.",
    ]) {
      expect(detail).toContain(needle);
    }
    const mutated = { ...X402_LIST, traction: { ...traction, at: "2026-12-21" } };
    expect(x402ListTractionSentence(mutated)).toContain("2026-12-21");
    expect(x402ListTractionSentence(mutated)).not.toBe(sentence);
  });

  it("prints both settlement denominators side by side, with the gap and the metered JSON", () => {
    const settlement = X402_LIST.settlement;
    expect(settlement).toBeTruthy();
    if (!settlement) return;
    expect(settlement.list.sharePct).toBe(15.1);
    expect(settlement.x402stats.sharePct).toBe(18.3);
    expect(settlement.gapPct).toBe(21.2);
    expect(settlement.statsJson.status).toBe(402);
    expect(settlement.statsJson.error).toBe("metering_fee_required");
    expect(settlement.statsJson.priceUsd).toBe(0.01);
    const sentence = x402ListSettlementSentence();
    for (const needle of [
      "$386,979",
      "15.1%",
      "$2,562,775",
      "$2,114,080",
      "18.3%",
      "21.2% apart",
      "2026-12-17",
      "not a share of the x402stats total",
      "402 metering_fee_required",
      "$0.01 per call",
      "1,458 measured services",
    ]) {
      expect(sentence).toContain(needle);
    }
    const guard = x402ListSettlementGuardSentence();
    expect(guard).toContain("A settlement share is only printed with the denominator it belongs to");
    expect(guard).toContain("check-x402-list refuses a share without one");
    // A snapshot with no settlement read claims no share at all.
    expect(x402ListSettlementSentence({ ...X402_LIST, settlement: null })).not.toContain("%");
  });

  it("renders the block on /pricing with the read date, attribution, import share and second-observation wording", () => {
    const html = renderToStaticMarkup(createElement(PricingPage));
    const match = html.match(/<section[^>]*id="x402-list-audit"[\s\S]*?<\/section>/);
    expect(match).toBeTruthy();
    const text = (match?.[0] ?? "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&middot;/g, "·")
      .replace(/&rsquo;|&#x27;|&apos;/g, "'")
      .replace(/&ldquo;|&rdquo;/g, '"')
      .replace(/\s+/g, " ")
      .trim();
    for (const needle of [
      X402_LIST.at,
      "Data: x402-list.com (CC BY 4.0)",
      "19.9%",
      "second observation, not independent verification",
      "99.0%",
      "1,169",
      "52",
      "487",
      "18 of 20",
      "laminarity-relay",
      "envelope-shape",
      "97.8%",
      "48",
      "hibra-ai-swap",
      "body-only v1",
      "$347,584",
      "$398,646",
      "35.0%",
      "64.7%",
      "72.7%",
      "laso-finance",
      "$205,161",
      "$24,940",
      "95.6%",
      "bitrefill",
      "$639,216",
      "ax1-console",
      "99.5%",
      "$2,096,237",
      "$2,114,080",
      "Never compare x402-list's traction with our Base-USDC settlement count without the chain and attribution caveat.",
    ]) {
      expect(text).toContain(needle);
    }
    expect(text).not.toMatch(/\bconfirms?\b/i);
    const scrubbed = text.replace(/second observation, not independent verification/gi, "");
    expect(scrubbed).not.toMatch(/\bindependent verification\b/i);
  });
});

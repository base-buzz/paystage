/**
 * x402-list.com's public directory, captured daily and joined to our census (#1298).
 *
 * Every figure here is derived from the dated snapshot by `scripts/capture-x402-list.mjs` and
 * re-derived by `scripts/check-x402-list.mjs`. Nothing on a page retypes a count. Two facts are
 * part of the data contract:
 *
 *  - **Attribution is required by the licence**: any surface that shows these rows carries
 *    `X402_LIST_ATTRIBUTION` (`Data: x402-list.com (CC BY 4.0)`).
 *  - **`status` is x402-list.com's own third-party field** (`online` / `offline` / `degraded`),
 *    carried as published. It is not a PayStage liveness or payment claim.
 */
import GENERATED from "@/lib/x402-list.generated.json";

export const X402_LIST_ATTRIBUTION = "Data: x402-list.com (CC BY 4.0)";
export const X402_LIST_LICENSE = "CC-BY-4.0";
export const X402_LIST_SOURCE_URL = "https://x402-list.com/api/v1/services";
export const X402_LIST_SITE_URL = "https://x402-list.com";
export const X402_LIST_STATUS_NOTE =
  "status is x402-list.com's own third-party status field, carried as published; it is not a liveness or payment claim by PayStage.";
export const X402_LIST_ASSESSMENT_NOTE =
  "x402-list.com's five list-exposed assessment families (reliability, compliance, economics, risk, traction) are stored with source x402-list and the read date. synthesis/summary is AI-labelled and not stored as a measured family; site and domain require the metered detail record and are not fetched. risk 'clean' is x402-list.com's own flag, not a PayStage verdict; an unmeasured traction status carries null measures, never zero.";

export interface X402ListSource {
  name: string;
  site: string;
  url: string;
  pages: number;
  license: string;
  attributionRequired: boolean;
  attribution: string;
  citeAs: string;
}

export interface X402ListHostRow {
  host: string;
  source: string[];
  serviceSlugs: string[];
  serviceCount: number;
  statuses: Record<string, number>;
  endpointCount: number;
  verifiedServices: number;
  lastCheckedAt: string | null;
}

export interface X402ListCounts {
  services: number;
  endpoints: number;
  hosts: number;
  verified: number;
  paymentReady: number;
  networks: number;
  status: Record<string, number>;
  listedSources?: Record<string, number>;
  imported?: number;
  importSharePct?: number;
}

export interface X402ListAssessmentCounts {
  source: string;
  readAt: string | null;
  readDate: string | null;
  servicesWithAssessment: number;
  families: string[];
  excludedFamilies: string[];
  reliabilityMeasured: number;
  economicsMeasured: number;
  complianceGrades: Record<string, number>;
  complianceGraded?: number;
  complianceGradeA?: number;
  complianceGradeASharePct?: number;
  complianceGradeAWithFailedCheck?: number;
  complianceEnvelopeChecks?: number | null;
  riskLevels: Record<string, number>;
  tractionStatuses: Record<string, number>;
}

export interface X402ListPriceHigher {
  slug: string;
  listMinUsd: number;
  probeUsd: number;
  percentHigher: number;
}

export interface X402ListPriceProbe {
  slug: string;
  listMinUsd: number;
  probeUsd: number | null;
  differenceUsd?: number;
  percentHigher?: number;
  error?: string;
}

export interface X402ListAgreement {
  schema: string;
  at: string;
  measuredAt: string | null;
  remeasured: boolean | null;
  sources: Record<string, unknown> | null;
  note: string | null;
  list: Record<string, unknown> | null;
  census: Record<string, unknown> | null;
  buckets: {
    inCensus: number;
    our402Ready: number;
    our402NotReady: number;
    nullCheckedReady: number;
    not402Ready: number;
    notInCensusReady: number;
  };
  overlap: number;
  agreeSharePct: number;
  paymentReadyInBuckets: number;
  priceAgreement: {
    sampled: number;
    exact: number;
    higherAtProbe: X402ListPriceHigher[];
    lowerAtProbe: { slug: string; listMinUsd: number; probeUsd: number }[];
    unparsed: { slug: string; listMinUsd: number; error?: string }[];
  };
  priceProbes: X402ListPriceProbe[];
  assessments: {
    source: string;
    envelopeChecks: number | null;
    grades: Record<string, number>;
    graded: number;
    gradeA: number;
    gradeASharePct: number;
    gradeAWithFailedCheck: number | null;
  };
  bodyOnlyV1: {
    slug: string;
    paymentReady: boolean;
    grade: string;
    passed: number | null;
    total: number | null;
    failedChecks: string[];
    liveStatus: number | null;
    paymentRequiredHeader: boolean;
    x402Version: number | null;
  };
}

export interface X402ListSummary {
  schema: string;
  at: string;
  fetchedAt: string;
  source: X402ListSource;
  attribution: string;
  license: string;
  attributionRequired: boolean;
  statusNote: string;
  assessmentNote: string;
  units: string;
  assessments: X402ListAssessmentCounts;
  agreement?: X402ListAgreement | null;
  counts: X402ListCounts;
  census: {
    at: string;
    source: string | null;
    snapshot: string | null;
    hostSource: string | null;
    hosts: number;
    hostsInCensus: number;
    hostsOutsideCensus: number;
  };
  outsideCensus: string[];
  diff: {
    previousAt: string | null;
    added: string[];
    removed: string[];
    note: string | null;
  };
  hosts: X402ListHostRow[];
  sourceTotal: number;
  fetched: number;
  complete: boolean;
}

export const X402_LIST = GENERATED as unknown as X402ListSummary;

/** The attribution line a surface showing these rows must print. */
export function x402ListAttribution(summary: X402ListSummary = X402_LIST): string {
  return summary.attribution || X402_LIST_ATTRIBUTION;
}

/** The capture date is the snapshot's own date, never the wall clock. */
export function x402ListFetchDate(summary: X402ListSummary = X402_LIST): string {
  return String(summary.at);
}

/** The third-party status split, named as the source's field rather than our verdict. */
export function x402ListStatusSentence(summary: X402ListSummary = X402_LIST): string {
  const entries = Object.entries(summary.counts.status).sort(([a], [b]) => a.localeCompare(b));
  const parts = entries.map(([status, count]) => `${count} ${status}`);
  return `x402-list.com's own status field on ${summary.at}: ${parts.join(", ")} — a third-party status, not a liveness claim by PayStage.`;
}

/** The census diff: how many listed hosts are outside our census, and the shared denominator. */
export function x402ListCensusSentence(summary: X402ListSummary = X402_LIST): string {
  return (
    `${summary.counts.hosts} listed hosts on ${summary.at} — ${summary.census.hostsInCensus} in the ` +
    `${summary.census.hosts}-host census (${summary.census.at}) and ${summary.census.hostsOutsideCensus} outside it.`
  );
}

const count = (value: number) => value.toLocaleString("en-US");
const pct = (value: number) => `${value.toFixed(1)}%`;

/** The generated counts, with the snapshot's own read date. */
export function x402ListReadSentence(summary: X402ListSummary = X402_LIST): string {
  return (
    `x402-list.com listed ${count(summary.counts.services)} services on its ${summary.at} read: ` +
    `${count(summary.counts.paymentReady)} marked payment_ready and ${count(summary.counts.verified)} ` +
    `with its paid-call verified badge.`
  );
}

/** Imports from the same public sources, as a share of the listed set. */
export function x402ListImportSentence(summary: X402ListSummary = X402_LIST): string {
  const sources = summary.counts.listedSources ?? {};
  const label = (key: string) => (key === "bazaar" ? "Bazaar" : key);
  const importedParts = Object.entries(sources)
    .filter(([key]) => key.startsWith("imported:"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${label(key.replace(/^imported:/, ""))} ${count(value)}`);
  const imported = summary.counts.imported ?? 0;
  const share = summary.counts.importSharePct ?? 0;
  return (
    `${pct(share)} of the listings (${count(imported)} of ${count(summary.counts.services)}) are imports from ` +
    `the same public sources${importedParts.length > 0 ? `: ${importedParts.join(", ")}` : ""}.`
  );
}

/** The agreement audit line, read from the generated snapshot's agreement block. */
export function x402ListAgreementSentence(summary: X402ListSummary = X402_LIST): string {
  const agreement = summary.agreement;
  if (!agreement || !agreement.buckets) {
    return (
      `Not measured for this ${summary.at} snapshot; the last dated x402-list snapshot keeps its counts ` +
      `and the agreement is not claimed.`
    );
  }
  const b = agreement.buckets;
  const date = agreement.at;
  const lead = agreement.remeasured === false ? `Last measured ${date}` : `Measured ${date}`;
  return (
    `${lead} on our ${count(Number(agreement.census?.hosts ?? 0))}-host census: of the ` +
    `${count(agreement.overlap)} services on hosts our census marks 402, ${count(b.our402Ready)} ` +
    `(${pct(agreement.agreeSharePct)}) are payment_ready and ${count(b.our402NotReady)} are not. ` +
    `${count(b.not402Ready)} payment_ready services sit on hosts we last saw as non-402, ` +
    `${count(b.nullCheckedReady)} sit on hosts we never checked, and ${count(b.notInCensusReady)} are outside our census.`
  );
}

/** The sampled live-402 price comparison, read from the generated agreement block. */
export function x402ListPriceSentence(summary: X402ListSummary = X402_LIST): string {
  const agreement = summary.agreement;
  if (!agreement || !agreement.priceAgreement) return "";
  const price = agreement.priceAgreement;
  const higher = price.higherAtProbe
    .map((row) => `${row.slug} is ${row.percentHigher.toFixed(0)}% higher (list $${row.listMinUsd} vs live $${row.probeUsd})`)
    .join("; ");
  const unparsed = price.unparsed.map((row) => row.slug).join(", ");
  return (
    `${price.exact} of ${price.sampled} grade-A ready services match the live 402 price exactly` +
    `${higher ? `; ${higher}` : ""}${unparsed ? `; ${price.unparsed.length} unparsed: ${unparsed}` : ""}.`
  );
}

/** A is an envelope-shape grade, not a quality grade; the share and failed-check count are generated. */
export function x402ListGradeSentence(summary: X402ListSummary = X402_LIST): string {
  const agreement = summary.agreement;
  const checks =
    agreement?.assessments?.envelopeChecks ??
    summary.assessments.complianceEnvelopeChecks ??
    null;
  const grades = agreement?.assessments?.grades ?? summary.assessments.complianceGrades;
  const graded =
    agreement?.assessments?.graded ??
    summary.assessments.complianceGraded ??
    Object.entries(grades).filter(([grade]) => grade !== "unknown").reduce((sum, [, value]) => sum + value, 0);
  const gradeA = agreement?.assessments?.gradeA ?? grades.A ?? 0;
  const share =
    agreement?.assessments?.gradeASharePct ??
    summary.assessments.complianceGradeASharePct ??
    (graded > 0 ? (gradeA / graded) * 100 : 0);
  const failed =
    agreement?.assessments?.gradeAWithFailedCheck ??
    summary.assessments.complianceGradeAWithFailedCheck ??
    0;
  return (
    `An envelope-shape grade${checks ? ` (${checks} challenge-envelope checks)` : ""}, not a quality grade: ` +
    `${count(gradeA)} of ${count(graded)} graded services (${pct(share)}) carry it, and ${count(failed)} A-grade ` +
    `services carry a failed check.`
  );
}

/** payment_ready includes body-only v1 challenges, named from the generated agreement block. */
export function x402ListPaymentReadySentence(summary: X402ListSummary = X402_LIST): string {
  const body = summary.agreement?.bodyOnlyV1;
  if (!body) {
    return "payment_ready includes body-only v1 challenges, which a standard v2 header client cannot read; no named example is in this snapshot.";
  }
  const failed = body.failedChecks.length > 0 ? `, ${body.failedChecks.join(", ")} false` : "";
  return (
    `The payment_ready flag includes body-only v1 challenges: ${body.slug} is listed payment_ready with grade ${body.grade} ` +
    `(${body.passed}/${body.total}${failed}) and answers a v1 body-only 402 with no PAYMENT-REQUIRED header, ` +
    `which a standard v2 header client cannot read.`
  );
}

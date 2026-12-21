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
  riskLevels: Record<string, number>;
  tractionStatuses: Record<string, number>;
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

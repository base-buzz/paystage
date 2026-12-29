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

export interface X402ListTraction {
  schema: string;
  at: string;
  measuredAt: string | null;
  sources: Record<string, unknown> | null;
  predicate: string | null;
  comparisonCaveat: string | null;
  perService: {
    services: number;
    measured: number;
    nonzero: number;
    sumUsd30d: number;
    txCount30d: number;
  };
  stats: {
    volumeUsd30d: number;
    settlements30d: number;
    measuredServices: number;
    uniqueBuyers30d: number;
    top10SharePct: number;
    top1SharePct: number;
    top1TopBuyerSharePct: number;
    coverageOfMeasuredFlowPct: number;
  };
  perServiceShareOfDedupPct: number;
  byNetworkClass: Record<string, { services: number; usd30d: number; txCount30d: number; sharePct: number }>;
  hostClass: Record<"our402" | "neverChecked" | "non402" | "notInCensus", { usd30d: number; sharePct: number }>;
  topServices: {
    largest: {
      slug: string;
      usd30d: number;
      shareOfPerServicePct: number;
      baseInflow30d: number;
      baseShareOfListPct: number;
      topBuyerSharePct: number;
      networks: string[];
    };
    baseInflowOutlier: {
      slug: string;
      usd30d: number;
      baseInflow30d: number;
      listShareOfBaseInflowPct: number;
    };
    baseAgreement: {
      slug: string;
      usd30d: number;
      censusScaledBase30d: number;
      agreementPct: number;
    };
  };
  facilitator: {
    listVolumeUsd30d: number;
    x402statsRawVolumeUsd30d: number;
    gapPct: number;
    dedupShareOfListVolumePct: number;
  };
}

/**
 * The settlement-share read (#1571): one numerator, two denominators. x402-list's published
 * share is of *its own* facilitator sum (a sum per facilitator, not deduplicated); x402stats'
 * 30-day raw total is the other. The two totals differ by about a fifth, so the same numerator
 * is a larger share of the smaller denominator.
 */
export interface X402ListSettlement {
  schema: string;
  at: string;
  measuredAt: string | null;
  readAt: string;
  sourceUrl: string | null;
  measuredServices: number | null;
  topServiceSharePct: number | null;
  denominatorNote: string | null;
  list: { numeratorUsd: number; sharePct: number; denominatorUsd: number; denominatorInferred: boolean };
  x402stats: {
    numeratorUsd: number;
    sharePct: number;
    denominatorUsd: number;
    denominatorInferred: boolean;
    readAt: string;
  };
  gapPct: number;
  statsJson: {
    url: string | null;
    readAt: string | null;
    status: number;
    error: string;
    priceUsd: number;
    metered: boolean;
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
  traction?: X402ListTraction | null;
  settlement?: X402ListSettlement | null;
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

const usdRound = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;
const usdFloor = (value: number) => `$${Math.floor(value).toLocaleString("en-US")}`;

/** The R656 traction reconciliation headline, derived from the generated snapshot's traction block. */
export function x402ListTractionSentence(summary: X402ListSummary = X402_LIST): string {
  const traction = summary.traction;
  if (!traction) {
    return "Traction was not reconciled for this snapshot; no 30-day volume claim is made.";
  }
  const ps = traction.perService;
  const stats = traction.stats;
  return (
    `x402-list's 30-day traction (${traction.at}) is facilitator-settled USDC only — a tracked settler as tx sender, a listed payTo recipient, self-payments excluded, across Base, Solana and Celo — a measured floor, not an ecosystem total. ` +
    `The per-service sum is ${usdRound(ps.sumUsd30d)} over ${count(ps.txCount30d)} transfers (${count(ps.nonzero)} nonzero of ${count(ps.measured)} measured), against its stats dedup total of ${usdRound(stats.volumeUsd30d)} over ${count(stats.settlements30d)} settlements (${count(stats.measuredServices)} measured, ${count(stats.uniqueBuyers30d)} buyers): the per-service sum is ${pct(traction.perServiceShareOfDedupPct)} of the dedup total, the top 10 services are ${pct(stats.top10SharePct)} and the top one ${pct(stats.top1SharePct)}.`
  );
}

/** Where the R656 traction sits: chain mix and our census host classes. */
export function x402ListTractionSplitSentence(summary: X402ListSummary = X402_LIST): string {
  const traction = summary.traction;
  if (!traction) return "";
  const baseOnly = traction.byNetworkClass["Base-only"] ?? { usd30d: 0, sharePct: 0 };
  const baseSolana = traction.byNetworkClass["Base+Solana"] ?? { usd30d: 0, sharePct: 0 };
  const hosts = traction.hostClass;
  return (
    `${pct(baseOnly.sharePct)} is Base-only (${usdRound(baseOnly.usd30d)}) and ${pct(baseSolana.sharePct)} Base+Solana (${usdRound(baseSolana.usd30d)}); the API does not split a multi-chain service's volume by chain. ` +
    `${pct(hosts.our402.sharePct)} sits on services whose host our census last saw answer 402, ${pct(hosts.neverChecked.sharePct)} on never-checked hosts and ${pct(hosts.non402.sharePct)} on non-402 hosts.`
  );
}

/** The top services, facilitator totals and chain/attribution caveat beside the traction headline. */
export function x402ListTractionDetailSentence(summary: X402ListSummary = X402_LIST): string {
  const traction = summary.traction;
  if (!traction) return "";
  const stats = traction.stats;
  const largest = traction.topServices.largest;
  const outlier = traction.topServices.baseInflowOutlier;
  const agreement = traction.topServices.baseAgreement;
  return (
    `${largest.slug} is ${usdRound(largest.usd30d)} (${pct(largest.shareOfPerServicePct)} of the per-service sum) with ${usdFloor(largest.baseInflow30d)} Base inflow (${pct(largest.baseShareOfListPct)}) and ${pct(largest.topBuyerSharePct)} from one buyer; ${outlier.slug} lists ${usdRound(outlier.usd30d)} against ${usdFloor(outlier.baseInflow30d)} Base inflow; ${agreement.slug} agrees ${pct(agreement.agreementPct)} (${usdRound(agreement.usd30d)} vs ${usdFloor(agreement.censusScaledBase30d)} Base, census-scaled). ` +
    `The list's facilitator volume is ${usdRound(traction.facilitator.listVolumeUsd30d)} over 30 days against x402stats' ${usdRound(traction.facilitator.x402statsRawVolumeUsd30d)} raw (${pct(traction.facilitator.gapPct)} apart), and the listed traction is ${pct(stats.coverageOfMeasuredFlowPct)} of the measurable facilitator flow. ` +
    `Never compare x402-list's traction with our Base-USDC settlement count without the chain and attribution caveat.`
  );
}

/**
 * Both settlement denominators side by side (#1571). x402-list's share is a share of its own
 * non-deduplicated facilitator sum, not of x402stats' raw total, and the two are about a fifth
 * apart; the per-facilitator JSON that would settle the difference is metered.
 * Every share is printed with the denominator it belongs to.
 */
export function x402ListSettlementSentence(summary: X402ListSummary = X402_LIST): string {
  const s = summary.settlement;
  if (!s) return "The settlement-share read was not reconciled for this snapshot; no share of a facilitator total is claimed.";
  const stats = summary.traction?.stats;
  return (
    `x402-list home (read ${s.at}): ${usdRound(s.list.numeratorUsd)} paid to listed services over 30 days is ${pct(s.list.sharePct)} of all facilitator settlement, and that denominator is its own non-deduplicated facilitator sum of ~${usdRound(s.list.denominatorUsd)} (implied by its published share, not published as a number)${s.measuredServices ? `, over ${count(s.measuredServices)} measured services` : ""}${s.topServiceSharePct !== null ? ` with ${pct(s.topServiceSharePct)} of it to one service` : ""}. ` +
    `x402stats' 30-day raw total is ${usdRound(s.x402stats.denominatorUsd)} (read ${s.x402stats.readAt.slice(0, 10)}), so the same ${usdRound(s.x402stats.numeratorUsd)} is ${pct(s.x402stats.sharePct)} of that denominator: the two denominators are ${pct(s.gapPct)} apart, and ${pct(s.list.sharePct)} is not a share of the x402stats total. ` +
    (stats
      ? `x402-list's own dedup total for the same window is ${usdRound(stats.volumeUsd30d)} (read ${summary.traction?.at}), which is ${pct(summary.traction?.facilitator.dedupShareOfListVolumePct ?? 0)} of its facilitator sum. `
      : "") +
    `The per-facilitator settlement JSON is ${s.statsJson.url ?? "x402-list.com/api/v1/stats"}: on ${s.statsJson.readAt?.slice(0, 10) ?? s.at} it answered ${s.statsJson.status} ${s.statsJson.error} with $${s.statsJson.priceUsd.toFixed(2)} per call, so it cannot be re-read from the free data without paying and the two totals are quoted, not reconciled by us.`
  );
}

/** The same share printed without its denominator is the defect; this is the guard sentence a page cites. */
export function x402ListSettlementGuardSentence(summary: X402ListSummary = X402_LIST): string {
  const s = summary.settlement;
  if (!s) return "";
  return (
    `A settlement share is only printed with the denominator it belongs to: ${pct(s.list.sharePct)} is of x402-list's ~${usdRound(s.list.denominatorUsd)} sum, ${pct(s.x402stats.sharePct)} is of x402stats' ${usdRound(s.x402stats.denominatorUsd)} raw, and check-x402-list refuses a share without one.`
  );
}

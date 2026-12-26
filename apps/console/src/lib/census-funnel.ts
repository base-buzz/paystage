/**
 * #1568 — the census funnel: 6,516 hosts → 5,704 priced → 4,548 answering 402 → 3,969 with
 * a payee (2026-12-14 sweep join) → 3,830 with all three; 1,456 have no lastCheck at all.
 *
 * Every count, gap, source and sentence is read from `census-funnel.generated.json` (mirror of
 * the ops artifact `docs/state/census-funnel-2026-12-17.json`, derived from
 * `docs/state/host-census-2026-12-15.json` and `docs/state/host-sweep-2026-12-14.json`).
 * This page module types no number: a count that drifts from the artifact fails the guard.
 */
import data from "./census-funnel.generated.json";

export interface CensusFunnelStep {
  key: "hosts" | "priced" | "answering402" | "payee" | "allThree";
  label: string;
  count: number;
  sharePct: number;
  field: string | null;
  source: string;
  gapFromPrevious: number | null;
  gapReason: string | null;
}

export interface CensusFunnelArtifact {
  schema: string;
  row: number;
  measuredOn: string;
  title: string;
  sources: {
    census: {
      path: string;
      asOf: string;
      probedAt: string | null;
      reprobedAt: string | null;
      hosts: number;
      payeeField: string | null;
      note: string;
    };
    sweep: {
      path: string;
      asOf: string;
      at: string | null;
      rows: number;
      joinedCensusHosts: number;
      unjoinedCensusHosts: number;
      joinedWithPayTo: number;
      joinedNonZeroPayToHosts: number;
      zeroPayToSweepRows: number;
      note: string;
    };
  };
  steps: CensusFunnelStep[];
  gaps: {
    hostsToPriced: number;
    pricedToAnswering402: number;
    answering402ToPayee: number;
    payeeToAllThree: number;
    note: string;
  };
  counts: Record<string, number>;
  unchecked: {
    count: number;
    sharePct: number;
    field: string;
    label: string;
    notDead: boolean;
    sentence: string;
    note: string;
  };
  live: { count: number; sharePct: number };
  statusCounts: Record<string, number>;
  seller: {
    label: string;
    count: number;
    step: string;
    definition: string;
    sentence: string;
    note: string;
    counts: { step: string; count: number; maxHosts: number; forbidden: number[] };
  };
  liveState?: CensusFunnelLiveState;
  statement: string;
}

/**
 * The live-state block (#2052, adopting ops #1706): a 402 is not one state. `deployment_disabled`
 * is a Vercel deployment that is switched off (402, `x-vercel-error: DEPLOYMENT_DISABLED`, no
 * accepts) and is neither a live x402 seller nor a paywall; `402-without-manifest` is an x402
 * seller whose discovery file is absent.
 */
export interface CensusFunnelLiveState {
  schema: string;
  row: number;
  label: string;
  title: string;
  measuredOn: string;
  classes: {
    key: string;
    label: string;
    state: string;
    count: number;
    hosts: string[];
    definition: string;
  }[];
  deploymentDisabled: {
    state: string;
    label: string;
    title: string;
    count: number;
    hostList: string[];
    xVercelError: string;
    contentType: string;
    contentLength: number;
    accepts: unknown[];
    payeeNow: string | null;
    sentence: string;
    note: string;
    notPaidSeller: boolean;
    notPaywall: boolean;
  };
  manifestless: {
    state: string;
    label: string;
    title: string;
    count: number;
    hostList: string[];
    inCensus: number;
    notInCensus: string[];
    sentence: string;
    note: string;
  };
  counts: Record<string, number>;
  sources: Record<string, unknown>;
  artifact: string;
  sentence: string;
  note: string;
  issues: string[];
}

export const CENSUS_FUNNEL = data as unknown as CensusFunnelArtifact;

export function formatFunnelCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function funnelGapLabel(gap: number | null): string {
  if (gap === null) return "start of funnel";
  return `−${formatFunnelCount(gap)} from previous step`;
}

export interface PriceWithout402SplitArtifact {
  label: string;
  title: string;
  measuredOn: string;
  total: number;
  documentedPath: number;
  noPath: number;
  noPathBreakdown: { notInCleanPass: number; cleanPassNoPath: number };
  notInCleanPass: number;
  cleanPassNoPath: number;
  probed: number;
  probedMatchesDocumentedPath: boolean;
  at402: number;
  at402Pct: number;
  challenge: { header: number; body: number; neither: number };
  notFound404: number;
  unreachable: number;
  ok200: number;
  badRequest400: number;
  other: number;
  statusCounts: Record<string, number>;
  classes: { key: string; label: string; count: number; sharePct: number }[];
  priorClasses: { key: string; label: string; count: number; sharePct: number }[];
  statusClasses: { key: string; label: string; count: number; sharePct: number }[];
  discoverySplit?: {
    schema: string;
    row: number;
    measuredOn: string;
    total: number;
    counts: { total: number; recovered402: number; discoveryNo402: number; validatedNo402: number; noDiscovery: number };
    prior: { notFound404: number; ok200: number };
    recoveredByPrior: { prior404: number; prior200: number };
    classes: { key: string; label: string; count: number; sharePct: number }[];
    priorClasses: { key: string; label: string; count: number; sharePct: number }[];
    notDeadClass: string;
    sources: Record<string, unknown>;
    sentence: string;
    note: string;
    listFile: string;
  };
  sources: {
    reprobe: { path: string; asOf: string; note: string };
    cleanPass: { path: string; asOf: string };
    census: { path: string; asOf: string };
  };
  sentence: string;
  note: string;
}

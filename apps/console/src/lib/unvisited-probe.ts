/**
 * The three coverage numbers behind `/price-index` (#796 / R138).
 *
 * R138 found that 79 of 100 never-visited hosts answered a 402 — the unaudited tail was not dead,
 * it was unmeasured. The row asked for that tail to be probed at a listed path and for the market
 * to stop publishing one "live" percentage. This module reads the committed per-host artefact from
 * that pass and exposes **exactly three numbers that partition the population**:
 *
 *   priced                 already recorded live at a listed path before this pass
 *   sampled-reachable      never checked before; answered a 402 at its listed path on `probeDate`
 *   checked-not-reachable  every other host, including a probe that failed with its status
 *
 * `priced + sampledReachable + checkedNotReachable === hostCount`, and `scripts/check-unvisited-probe.mjs`
 * re-derives all four from the artefact's rows. Nothing here is typed by the page: the numbers are
 * read from the same committed bytes the guard reads, and the probe date travels with them.
 */
import generated from "@/lib/unvisited-probe.generated.json";

export type CoverageBucket = "priced" | "sampled-reachable" | "checked-not-reachable";

export interface UnvisitedProbeRow {
  host: string;
  path: string;
  url: string;
  method: string;
  priceUsd: number | null;
  listingCheckedOn: string | null;
  listingLive: boolean | null;
  bucket: CoverageBucket;
  methodNote: string;
  probe: null | {
    readOn: string;
    readAt: string;
    status: number | null;
    bytes: number;
    attempts: number;
    elapsedMs: number;
    outcome: string;
    challengeClass: string;
    x402Version: number | null;
    acceptCount: number;
    unreachable: boolean;
    failure: string | null;
  };
}

export interface UnvisitedProbe {
  schema: string;
  probeDate: string;
  timeZone: string;
  method: string;
  population: {
    listings: number;
    pricedHosts: number;
    pricedWithListedPath: number;
    excludedWithoutListedPath: number;
    alreadyConfirmed: number;
    alreadyCheckedNotLive: number;
    neverChecked: number;
    probed: number;
    hostCount: number;
  };
  coverage: {
    priced: number;
    sampledReachable: number;
    checkedNotReachable: number;
    total: number;
    closes: boolean;
    note: string;
  };
  probeSummary: {
    probes: number;
    answered402: number;
    readable: number;
    v2: number;
    v1: number;
    stalePath: number;
    parseFailure: number;
    unreachable: number;
    wrongState: number;
    statusCounts: Record<string, number>;
  };
  probeWindow: { startedAt: string; finishedAt: string } | null;
  rows: UnvisitedProbeRow[];
}

export const UNVISITED_PROBE = generated as unknown as UnvisitedProbe;
export const UNVISITED_COVERAGE = UNVISITED_PROBE.coverage;
export const UNVISITED_POPULATION = UNVISITED_PROBE.population;

/** The three published numbers, in the order the page renders them. */
export interface CoverageNumber {
  bucket: CoverageBucket;
  label: string;
  value: number;
  method: string;
}

export function coverageNumbers(): CoverageNumber[] {
  return [
    {
      bucket: "priced",
      label: "priced",
      value: UNVISITED_COVERAGE.priced,
      method: "a recorded check at a listed path answered before this pass",
    },
    {
      bucket: "sampled-reachable",
      label: "sampled-reachable",
      value: UNVISITED_COVERAGE.sampledReachable,
      method: `answered a 402 at the listed path on the ${UNVISITED_PROBE.probeDate} probe`,
    },
    {
      bucket: "checked-not-reachable",
      label: "checked-not-reachable",
      value: UNVISITED_COVERAGE.checkedNotReachable,
      method: "a recorded not-answered answer, or a probe that answered no 402 — its status is in the artefact",
    },
  ];
}

export function unvisitedCoverageSentence(): string {
  const c = UNVISITED_COVERAGE;
  return (
    `${c.priced} priced · ${c.sampledReachable} sampled-reachable · ${c.checkedNotReachable} checked-not-reachable, ` +
    `over ${c.total.toLocaleString("en-US")} priced hosts with a listed path, probed ${UNVISITED_PROBE.probeDate}.`
  );
}

/** Reachable today is a derived sum, never a fourth bucket. */
export function reachableToday(): number {
  return UNVISITED_COVERAGE.priced + UNVISITED_COVERAGE.sampledReachable;
}

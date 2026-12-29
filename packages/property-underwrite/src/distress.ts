/**
 * The 311 distress index: what the city was called about at one address, weighted, with the counts it
 * was computed from always beside it.
 *
 * What this is: a **count of service requests by category, weighted by how much each category says
 * about a building's condition**, normalised per request and reported per address.
 *
 * What this is not, and the copy must keep saying so: a request is a report, not a finding. A noisy
 * neighbour, a single tenant with a grudge or a data-entry mistake all produce requests, and none of
 * them is a defect in the collateral. So the index never returns a bare score: every answer carries
 * the weighted and unweighted counts, the per-category breakdown, the window, and the number of
 * distinct request types. The score is a reason to look, and the counts are what to look at.
 *
 * Weights are per category name (NYC's own `complaint_type`), each one stated with why:
 *  - building-condition requests (heat/hot water, elevator, "unsanitary condition", structural,
 *    plumbing, electrical) are weighted high: they describe the habitable condition of the asset;
 *  - habitability-adjacent requests (rodent, lead, mold, water leak) are medium;
 *  - street/noise/parking requests are low: they describe the block, not the building.
 * An unknown category gets the base weight, never zero, because "we have not seen this type" is not
 * "this type is irrelevant".
 */

import type { ServiceRequest, SourceId } from "./types.js";

/** The lowest weight: a category we do not recognise still counts as one request. */
export const BASE_WEIGHT = 1;

/** Category → weight, with the reason in the comment beside each band. */
const WEIGHTS: Record<string, number> = {
  // Habitability and safety of the building itself.
  "HEAT/HOT WATER": 5,
  ELEVATOR: 4,
  "UNSANITARY CONDITION": 4,
  PLUMBING: 4,
  "ELECTRIC": 4,
  "GENERAL": 3,
  "STRUCTURAL": 5,
  "SAFETY": 4,
  "FIRE SAFETY": 4,
  "WATER LEAK": 3,
  // Habitability-adjacent: pests, mold, air.
  "RODENT": 2,
  "LEAD": 3,
  "MOLD": 3,
  "AIR QUALITY": 2,
  "ASBESTOS": 3,
  // The block, not the building.
  "NOISE - RESIDENTIAL": 1,
  "NOISE - STREET/SIDEWALK": 1,
  "ILLEGAL PARKING": 1,
  "STREET LIGHT CONDITION": 1,
  "DIRTY CONDITIONS": 1,
  "SANITATION CONDITION": 1,
};

/** The window the index counts, in days. */
export const DEFAULT_WINDOW_DAYS = 365;

export interface DistressCategory {
  complaintType: string;
  count: number;
  weight: number;
  weighted: number;
}

export interface DistressProvenance {
  source: SourceId;
  snapshot: string;
  /** Requests in the input set from this source and snapshot. */
  count: number;
}

export interface DistressIndex {
  /** Weighted requests in the window. */
  weightedCount: number;
  /** Raw requests in the window. */
  requestCount: number;
  /** Requests with no parseable `createdAt`; counted in neither the window nor the categories. */
  undated: number;
  /** `weightedCount / requestCount`, the average weight of a request, or null with no requests. */
  score: number | null;
  /** `weightedCount` per year over the window's length, for comparing windows of different length. */
  weightedPerYear: number | null;
  /** Distinct complaint types, a low count with a high weight is one bad problem, not a bad block. */
  distinctTypes: number;
  window: { days: number; from: string; to: string };
  categories: DistressCategory[];
  /** Open requests at the time of the read, and the oldest of them. */
  open: { count: number; oldest: string | null };
  /** Every source/snapshot the input requests came from, with the count from each. */
  provenance: DistressProvenance[];
  /** Always present: what this number is and is not. */
  caveat: string;
}

export const DISTRESS_CAVEAT =
  "A 311 request is a report, not a finding. The index weights requests by category and counts " +
  "distinct types; it measures how often a place was complained about, not the condition of the " +
  "building. Read it beside the assessment and the owner's litigation, never as a verdict on the collateral.";

function weightOf(complaintType: string | null): number {
  if (complaintType === null) return BASE_WEIGHT;
  return WEIGHTS[complaintType.toUpperCase()] ?? BASE_WEIGHT;
}

/** Parse an ISO instant, or null. NYC writes `2020-09-23T12:46:00.000`. */
function instant(value: string | null): number | null {
  if (value === null || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Build the index for one address's requests.
 *
 * `now` is the window's end and is required: an index "for the last year" that does not say which year
 * is not reproducible. Requests with no parseable `createdAt` are counted in neither the window nor the
 * categories and are reported in `undated`.
 */
export function buildDistressIndex(
  requests: ServiceRequest[],
  options: { now: string; windowDays?: number },
): DistressIndex {
  const days = options.windowDays ?? DEFAULT_WINDOW_DAYS;
  const to = instant(options.now);
  if (to === null) throw new Error(`now is not an instant: ${options.now}`);
  const from = to - days * 86_400_000;

  const inWindow: ServiceRequest[] = [];
  let undated = 0;
  for (const request of requests) {
    const created = instant(request.createdAt);
    if (created === null) {
      undated += 1;
      continue;
    }
    if (created >= from && created <= to) inWindow.push(request);
  }

  const counts = new Map<string, number>();
  for (const request of inWindow) {
    const key = request.complaintType ?? "UNKNOWN";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const categories: DistressCategory[] = [...counts.entries()]
    .map(([complaintType, count]) => {
      const weight = weightOf(complaintType);
      return { complaintType, count, weight, weighted: count * weight };
    })
    .sort((a, b) => b.weighted - a.weighted || b.count - a.count || a.complaintType.localeCompare(b.complaintType));

  const weightedCount = categories.reduce((sum, category) => sum + category.weighted, 0);
  const requestCount = inWindow.length;

  // A missing status is not evidence the request is open; only a present, non-closed status is.
  const openRequests = requests.filter((request) => {
    const status = (request.status ?? "").trim().toLowerCase();
    return status.length > 0 && status !== "closed";
  });
  const openDates = openRequests.map((request) => instant(request.createdAt)).filter((ms): ms is number => ms !== null);

  const provenanceMap = new Map<string, DistressProvenance>();
  for (const request of requests) {
    const key = `${request.provenance.source}\u0000${request.provenance.snapshot}`;
    const prior = provenanceMap.get(key);
    provenanceMap.set(key, {
      source: request.provenance.source,
      snapshot: request.provenance.snapshot,
      count: (prior?.count ?? 0) + 1,
    });
  }
  const provenance = [...provenanceMap.values()].sort(
    (a, b) =>
      a.source.localeCompare(b.source) ||
      a.snapshot.localeCompare(b.snapshot),
  );

  return {
    weightedCount,
    requestCount,
    undated,
    score: requestCount === 0 ? null : Math.round((weightedCount / requestCount) * 1000) / 1000,
    weightedPerYear: Math.round((weightedCount / days) * 365 * 1000) / 1000,
    distinctTypes: categories.length,
    window: { days, from: new Date(from).toISOString(), to: new Date(to).toISOString() },
    categories,
    open: {
      count: openRequests.length,
      oldest: openDates.length === 0 ? null : new Date(Math.min(...openDates)).toISOString(),
    },
    provenance,
    caveat: DISTRESS_CAVEAT,
  };
}

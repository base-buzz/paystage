/**
 * The assessment trajectory: every year a property has a value, in order, with the change between
 * consecutive years and the one summary a lender reads first.
 *
 * Rules that make the number honest:
 *  - **A gap is a gap.** A missing year is not interpolated and not treated as zero change; the
 *    trajectory lists the years it has and `gaps` names the missing ones inside the observed span.
 *  - **A change is only computed between two observed years.** `delta` is `null` when either side is
 *    missing, never `current - 0`.
 *  - **The summary names its base.** `cagr` is annualised from the first to the last observed value
 *    over the years between them, and returns null when either endpoint is missing or the first value
 *    is not positive (a percentage change from zero is not a number).
 *  - **A reassessment is not a market move.** Counties reassess on different cycles, so the summary
 *    also reports the largest single-year jump and its year: a 40% one-year jump is a reassessment or a
 *    correction, and a lender should look at it, not read it as appreciation.
 */

import type { Assessment, PropertyRecord, Provenance } from "./types.js";

/** Always travelled with a trajectory: county assessed values are opinions on different cycles. */
export const TRAJECTORY_CAVEAT =
  "Assessed and market values are the county's own figures on its own reassessment cycle. A large single-year " +
  "jump can be a reassessment rather than a market move, a missing year is a gap rather than zero change, " +
  "and a market value is not a sale price.";

export interface TrajectoryPoint {
  year: number;
  assessed: number | null;
  market: number | null;
  /** Change in `assessed` from the previous observed year, or null when either value is missing. */
  assessedDelta: number | null;
  /** Change in `market` from the previous observed year, or null when either value is missing. */
  marketDelta: number | null;
  /** Every source row that produced this point, so the value can be traced back to its capture. */
  provenance: Provenance[];
}

export interface TrajectorySummary {
  firstYear: number | null;
  lastYear: number | null;
  firstAssessed: number | null;
  lastAssessed: number | null;
  /** Total change between the first and last observed assessed values. */
  assessedChange: number | null;
  /** Compound annual growth rate, as a fraction (0.043 = 4.3%), or null when it cannot be computed. */
  cagr: number | null;
  /** The largest single-year assessed jump (absolute dollars) and its year, or null when there are <2 points. */
  largestJump: { year: number; delta: number } | null;
  /** Years inside the observed span with no assessment at all. */
  gaps: number[];
}

export interface Trajectory {
  points: TrajectoryPoint[];
  summary: TrajectorySummary;
}

/**
 * Collapse several rows for one (property, year) into one value: the largest assessed total wins,
 * and every contributing provenance is kept so the point remains traceable.
 */
function byYear(
  assessments: Assessment[],
): Map<number, { assessed: number | null; market: number | null; provenance: Provenance[] }> {
  const out = new Map<number, { assessed: number | null; market: number | null; provenance: Provenance[] }>();
  for (const a of assessments) {
    const prior = out.get(a.year);
    const assessed = Math.max(prior?.assessed ?? Number.NEGATIVE_INFINITY, a.assessed ?? Number.NEGATIVE_INFINITY);
    const market = Math.max(prior?.market ?? Number.NEGATIVE_INFINITY, a.market ?? Number.NEGATIVE_INFINITY);
    out.set(a.year, {
      assessed: Number.isFinite(assessed) ? assessed : null,
      market: Number.isFinite(market) ? market : null,
      provenance: [...(prior?.provenance ?? []), a.provenance],
    });
  }
  return out;
}

export function buildTrajectory(assessments: Assessment[]): Trajectory {
  const years = [...byYear(assessments).entries()].sort((a, b) => a[0] - b[0]);
  const points: TrajectoryPoint[] = [];
  let previous: { year: number; assessed: number | null; market: number | null } | null = null;
  for (const [year, value] of years) {
    points.push({
      year,
      assessed: value.assessed,
      market: value.market,
      assessedDelta:
        previous !== null && previous.assessed !== null && value.assessed !== null
          ? value.assessed - previous.assessed
          : null,
      marketDelta:
        previous !== null && previous.market !== null && value.market !== null
          ? value.market - previous.market
          : null,
      provenance: value.provenance,
    });
    previous = { year, ...value };
  }

  const withAssessed = points.filter((p) => p.assessed !== null);
  const first = withAssessed[0] ?? null;
  const last = withAssessed[withAssessed.length - 1] ?? null;

  let cagr: number | null = null;
  if (first !== null && last !== null && first.year < last.year && first.assessed !== null && last.assessed !== null) {
    if (first.assessed > 0 && last.assessed > 0) {
      const yearsBetween = last.year - first.year;
      cagr = Math.round(((last.assessed / first.assessed) ** (1 / yearsBetween) - 1) * 1e6) / 1e6;
    }
  }

  let largestJump: { year: number; delta: number } | null = null;
  for (let i = 1; i < points.length; i += 1) {
    const point = points[i] as TrajectoryPoint;
    const prior = points[i - 1] as TrajectoryPoint;
    // Only a consecutive-year change is a single-year jump; a delta across a gap belongs in the gap.
    if (point.assessedDelta === null || point.year !== prior.year + 1) continue;
    if (largestJump === null || Math.abs(point.assessedDelta) > Math.abs(largestJump.delta)) {
      largestJump = { year: point.year, delta: point.assessedDelta };
    }
  }

  const gaps: number[] = [];
  if (points.length >= 2) {
    const present = new Set(points.map((p) => p.year));
    const start = points[0]?.year ?? 0;
    const end = points[points.length - 1]?.year ?? 0;
    // A 200-year gap is a data error (a roll year typed as 1815), not a hundred missing rolls; only spans
    // a person could actually own are enumerated.
    if (end - start <= 60) {
      for (let y = start + 1; y < end; y += 1) if (!present.has(y)) gaps.push(y);
    }
  }

  return {
    points,
    summary: {
      firstYear: first?.year ?? null,
      lastYear: last?.year ?? null,
      firstAssessed: first?.assessed ?? null,
      lastAssessed: last?.assessed ?? null,
      assessedChange:
        first !== null && last !== null && first.assessed !== null && last.assessed !== null
          ? last.assessed - first.assessed
          : null,
      cagr,
      largestJump,
      gaps,
    },
  };
}

/**
 * The trajectory of one joined property: every assessment from every record that shares its identity,
 * each still carrying the source it came from.
 */
export function trajectoryOf(records: PropertyRecord[]): Trajectory {
  return buildTrajectory(records.flatMap((record) => record.assessments));
}

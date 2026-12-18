/**
 * #999 — the 7×7 referral matrix: the pure half.
 *
 * **What the store can answer today: nothing.** A schema read on 2026-12-14 found no referral table and no
 * referral column: `public.events` carries `source`, `tool`, `decision`, `channel`, `demand_host` and
 * `caller_provenance` (see `apps/hosted/src/telemetry.ts`), but no `referrer` and no `destination`. The planned
 * `public.referrals` table is #991 and is unbuilt. So the production loader below returns **no evidence**, and
 * this module keeps that fact separate from a measured zero.
 *
 * The formatter is the part a future writer plugs into: hand it a pair count and the `source` values from the
 * rows behind it, and it prints `n records · source label`. Two rules are load-bearing:
 *
 *  1. **No count is `—`.** A pair with no rows is no evidence, not zero traffic. The panel never prints `0`.
 *  2. **The label is the stored `source`, verbatim.** It is not inferred from the domain, the tool, the time of
 *     day or the operator's memory. A row with no `source` prints `unattributed`, which is itself a finding
 *     (rule 3: record provenance, never judge motive).
 */

/** The seven domains the property plan counts. `402board.xyz` is the alias domain of `402board.com`, and is
 *  included because the plan's table lists it and because its DNS state is its own fact (delegated, no record). */
export const REFERRAL_PROPERTIES = [
  "paystage.xyz",
  "402board.com",
  "402board.xyz",
  "vouchguard.app",
  "intel402.xyz",
  "the402pump.fun",
  "mint402.xyz",
] as const;

export type ReferralProperty = (typeof REFERRAL_PROPERTIES)[number];

/** The row's window. One constant so the caption and the (future) query cannot disagree. */
export const REFERRAL_WINDOW_DAYS = 7;

/** The cell vocabulary the panel explains. Only the diagonal is `self`; the rest come from `events.source`. */
export const REFERRAL_LABELS = ["self", "unknown-agent", "operator-agent", "dev-loadgen", "unattributed"] as const;

/** One referral record, as the (not-yet-existing) writer would store it. */
export interface ReferralPair {
  referrer: string;
  destination: string;
  /** The event's `source` value. `null`/blank prints `unattributed`. */
  source: string | null;
}

/** A pair's aggregate: how many records, and which source values were on them. */
export interface ReferralCellData {
  /** `null` means no evidence (no records / source unavailable). A measured zero is also no evidence here. */
  count: number | null;
  sources: string[];
}

export interface ReferralCellView extends ReferralCellData {
  referrer: ReferralProperty;
  destination: ReferralProperty;
  /** True only on the diagonal. */
  diagonal: boolean;
}

export interface ReferralMatrixView {
  rows: Array<{
    referrer: ReferralProperty;
    cells: ReferralCellView[];
  }>;
}

/** True when `value` is one of the seven property domains. */
export function isReferralProperty(value: unknown): value is ReferralProperty {
  return typeof value === "string" && (REFERRAL_PROPERTIES as readonly string[]).includes(value);
}

/**
 * Collapse the stored `source` values to one label.
 *
 * Facts, not inference: the values are used as written (trimmed and case-preserved), de-duplicated, sorted so
 * two renders of the same data agree, and joined when a pair genuinely contains more than one source. A pair
 * with no usable source is `unattributed`, never `unknown-agent` and never a guess.
 */
export function sourceLabel(sources: ReadonlyArray<string | null | undefined>): string {
  const labels = [
    ...new Set(
      sources
        .filter((source): source is string => typeof source === "string")
        .map((source) => source.trim())
        .filter((source) => source !== ""),
    ),
  ].sort();
  return labels.length === 0 ? "unattributed" : labels.join(" + ");
}

/**
 * The cell formatter — the one place the three states are distinguished.
 *
 *   - diagonal                     → `self`
 *   - no evidence / zero records   → `—` (never `0`, never `0 records`)
 *   - n records                    → `n record(s) · source label`
 *
 * A negative, fractional or non-finite count is treated as no evidence rather than printed: no store can
 * produce a fractional row count, and a negative one would be a bug that should look like absence, not traffic.
 */
export function formatReferralCell(input: {
  diagonal?: boolean;
  count?: number | null;
  sources?: ReadonlyArray<string | null | undefined>;
}): string {
  if (input.diagonal) return "self";
  const count = input.count;
  if (typeof count !== "number" || !Number.isFinite(count) || !Number.isInteger(count) || count <= 0) return "—";
  return `${count} ${count === 1 ? "record" : "records"} · ${sourceLabel(input.sources ?? [])}`;
}

/**
 * Count referral records into the 7×7 grid.
 *
 * Records whose referrer or destination is not one of the seven domains are ignored: they are real events, but
 * they are not cells in this matrix, and stretching them into an "other" row would make the axis lie about being
 * seven properties. Self-pairs are not counted either — the diagonal is `self` by definition, not by evidence.
 */
export function buildReferralMatrix(pairs: ReadonlyArray<ReferralPair>): ReferralMatrixView {
  const counts = new Map<string, { count: number; sources: string[] }>();

  for (const pair of pairs) {
    if (!isReferralProperty(pair.referrer) || !isReferralProperty(pair.destination)) continue;
    if (pair.referrer === pair.destination) continue;
    const key = `${pair.referrer}\u0000${pair.destination}`;
    const current = counts.get(key) ?? { count: 0, sources: [] };
    current.count += 1;
    if (typeof pair.source === "string" && pair.source.trim() !== "") current.sources.push(pair.source);
    counts.set(key, current);
  }

  return {
    rows: REFERRAL_PROPERTIES.map((referrer) => ({
      referrer,
      cells: REFERRAL_PROPERTIES.map((destination) => {
        const diagonal = referrer === destination;
        const aggregate = counts.get(`${referrer}\u0000${destination}`);
        return {
          referrer,
          destination,
          diagonal,
          count: aggregate?.count ?? null,
          sources: aggregate?.sources ?? [],
        };
      }),
    })),
  };
}

/**
 * What the panel prints when the source is absent. One sentence, and it names the three facts a reader needs:
 * which store was checked, which field is missing, and which row would add it.
 */
export const REFERRAL_ABSENCE_MESSAGE =
  "No referral source exists yet: public.events has no referrer or destination column, and the planned public.referrals table (#991) is unbuilt. Every pair below is no evidence, not zero.";

/** The source line in the caption. It says what was read, not a table name that does not exist. */
export const REFERRAL_SOURCE_LABEL = "public.events · source column · referrer → destination";

/** The state every caller gets when it has not read a source: the honest empty grid, not a zero. */
export const EMPTY_REFERRAL_STATE: ReferralMatrixState = {
  status: "unavailable",
  windowDays: REFERRAL_WINDOW_DAYS,
  source: REFERRAL_SOURCE_LABEL,
  reason: "no_referral_source",
  message: REFERRAL_ABSENCE_MESSAGE,
};

export type ReferralMatrixState =
  | {
      status: "available";
      windowDays: number;
      source: string;
      pairs: ReferralPair[];
    }
  | {
      status: "unavailable";
      windowDays: number;
      source: string;
      reason: "no_referral_source" | "not_configured" | "forbidden" | "unreachable";
      message: string;
    };

/**
 * The production read. It deliberately returns `no_referral_source` rather than querying a table that does not
 * exist: an empty-looking grid from a 400/404 would be a guess dressed as a measurement.
 *
 * When #991 writes `referrer` and `destination` (on `events` or on `public.referrals`), this function becomes a
 * read of that column and returns `status: "available"`; the component, formatter and tests do not change.
 */
export async function loadReferralMatrix(): Promise<ReferralMatrixState> {
  return {
    status: "unavailable",
    windowDays: REFERRAL_WINDOW_DAYS,
    source: REFERRAL_SOURCE_LABEL,
    reason: "no_referral_source",
    message: REFERRAL_ABSENCE_MESSAGE,
  };
}

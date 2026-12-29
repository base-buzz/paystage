import "server-only";

import { asCount } from "@/lib/numeric";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * The Lanes table (#1744): every `loop.items` row in state `taken`, read through one service-role view.
 *
 * The state block's `Lanes:` line said "N of 30 · oldest Xm · stale Y" and no admin page said which
 * rows those were — the 7 stale leases found at 18:36 NZDT were invisible until a DB query. `loop.items`
 * itself is not exposed on PostgREST, so this module reads `public.loop_lanes`, a view over `loop.items`
 * restricted to `state = 'taken'` (the SQL is committed at `apps/console/sql/loop_lanes.sql` and applied
 * by the Master). **Until the view exists the read degrades to a named absence** (`view_missing`) and the
 * table is not rendered — an unread source never becomes a zero.
 */

/** The published lane cap (30) — the denominator of the "live of cap" summary. */
export const LANE_CAP = 30;

/** The view this module reads. */
export const LANES_VIEW = "loop_lanes";

export interface LaneRow {
  id: number;
  title: string;
  repo: string | null;
  taken_by: string | null;
  taken_at: string | null;
  lease_expires_at: string | null;
}

export type LanesState = "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable" | "view_missing";

export interface LanesRead {
  state: LanesState;
  rows: LaneRow[];
  /** Rows read; null when the view could not be read (never 0 — that is a different fact). */
  n: number | null;
}

interface LaneDbRow {
  id: number | string | null;
  title: string | null;
  repo: string | null;
  taken_by: string | null;
  taken_at: string | null;
  lease_expires_at: string | null;
}

export type LaneLeaseState = "live" | "stale" | "unknown";

export interface LaneLine {
  id: number;
  title: string;
  repo: string | null;
  /** `taken_by` shortened for the table: the `session-` prefix dropped and the id cut to 8 chars. */
  lane: string;
  /** The full taken_by value (the tooltip carries it). */
  session: string | null;
  takenAt: string | null;
  ageMinutes: number | null;
  lease: LaneLeaseState;
  leaseExpiresAt: string | null;
  /** Minutes until the lease expires (negative: expired that many minutes ago); null when undated. */
  leaseMinutes: number | null;
}

export interface LanesSummary {
  /** Leases not yet expired. */
  live: number;
  stale: number;
  cap: number;
  oldest: { id: number; title: string; ageMinutes: number | null } | null;
}

export interface LanesView {
  state: LanesState;
  rows: LaneLine[];
  summary: LanesSummary | null;
}

const MINUTE = 60_000;

/** `session-658cd043-bd50-…` → `658cd043`; anything else is shown as-is, shortened to 8 chars. */
export function shortLane(takenBy: string | null): string {
  if (!takenBy) return "—";
  const bare = takenBy.replace(/^session-/, "");
  return bare.slice(0, 8);
}

function minutes(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return Math.round((now - parsed) / MINUTE);
}

/**
 * Order and classify the taken rows: oldest claim first (taken_at, undated last by id), a lease is live
 * while `lease_expires_at > now`, stale when it has passed, unknown when the row has no usable date.
 */
export function summariseLanes(read: LanesRead, now: number = Date.now()): LanesView {
  if (read.state !== "ok") return { state: read.state, rows: [], summary: null };
  const rows = [...read.rows]
    .sort((a, b) => {
      const ta = a.taken_at ? Date.parse(a.taken_at) : Number.NaN;
      const tb = b.taken_at ? Date.parse(b.taken_at) : Number.NaN;
      const va = Number.isFinite(ta) ? ta : Number.POSITIVE_INFINITY;
      const vb = Number.isFinite(tb) ? tb : Number.POSITIVE_INFINITY;
      if (va !== vb) return va - vb;
      return a.id - b.id;
    })
    .map((row): LaneLine => {
      const expires = row.lease_expires_at ? Date.parse(row.lease_expires_at) : Number.NaN;
      const lease: LaneLeaseState = !Number.isFinite(expires) ? "unknown" : expires > now ? "live" : "stale";
      return {
        id: row.id,
        title: row.title,
        repo: row.repo,
        lane: shortLane(row.taken_by),
        session: row.taken_by,
        takenAt: row.taken_at,
        ageMinutes: minutes(row.taken_at, now),
        lease,
        leaseExpiresAt: row.lease_expires_at,
        leaseMinutes: Number.isFinite(expires) ? Math.round((expires - now) / MINUTE) : null,
      };
    });
  const live = rows.filter((row) => row.lease === "live").length;
  const stale = rows.filter((row) => row.lease === "stale").length;
  const oldest = rows.find((row) => row.ageMinutes !== null) ?? null;
  return {
    state: "ok",
    rows,
    summary: { live, stale, cap: LANE_CAP, oldest: oldest ? { id: oldest.id, title: oldest.title, ageMinutes: oldest.ageMinutes } : null },
  };
}

/**
 * Read the taken rows through the view. A 404 from PostgREST means the view has not been applied yet
 * (PGRST205 "relation not found") and is reported as `view_missing`, not as an empty queue.
 */
export async function readLanes(): Promise<LanesRead> {
  const result = await selectRowsStrict<LaneDbRow>(
    LANES_VIEW,
    "select=id,title,repo,taken_by,taken_at,lease_expires_at&order=taken_at.asc",
  );
  if (!result.ok) {
    const state: LanesState = result.status === 404 ? "view_missing" : result.reason;
    return { state, rows: [], n: null };
  }
  const rows: LaneRow[] = [];
  for (const row of result.rows) {
    if (!row) continue;
    // The id is a bigint column: decode it at this one boundary (#1104 numeric-decode rule).
    const id = asCount(row.id);
    if (id === null) continue;
    rows.push({
      id,
      title: row.title ?? "",
      repo: row.repo,
      taken_by: row.taken_by,
      taken_at: row.taken_at,
      lease_expires_at: row.lease_expires_at,
    });
  }
  return { state: "ok", rows, n: rows.length };
}

/** The one sentence the table's summary line and the banner share. */
export function lanesFailureSentence(state: LanesState): string {
  switch (state) {
    case "not_configured":
      return "The admin has no Supabase URL configured (NEXT_PUBLIC_SUPABASE_URL is unset)";
    case "no_service_key":
      return "The admin has no service key for the loop view";
    case "forbidden":
      return "The loop_lanes view refused the read (401/403)";
    case "view_missing":
      return "The loop_lanes view is not applied on this deployment yet (it is a service-role view over loop.items; the SQL is in apps/console/sql/loop_lanes.sql)";
    case "unreachable":
      return "The loop_lanes view did not answer";
    default:
      return "The loop_lanes view could not be read";
  }
}

/** The age column: `2h 45m`, `45m`, or `—` when the row has no usable date. */
export function formatLaneAge(ageMinutes: number | null): string {
  if (ageMinutes === null) return "—";
  if (ageMinutes < 0) return "in the future";
  if (ageMinutes < 60) return `${ageMinutes}m`;
  const hours = Math.floor(ageMinutes / 60);
  const rest = ageMinutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** The full sentence above the table: live of cap, stale count and the oldest claim. */
export function lanesSummaryLine(summary: { live: number; stale: number; cap: number; oldest: { id: number; title: string; ageMinutes: number | null } | null }): string {
  const oldest = summary.oldest ? `oldest claim #${summary.oldest.id} ${formatLaneAge(summary.oldest.ageMinutes)}` : "no dated claim";
  return `${summary.live} of ${summary.cap} live · ${summary.stale} stale · ${oldest}`;
}

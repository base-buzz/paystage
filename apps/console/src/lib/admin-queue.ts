import "server-only";

import { windowBounds, type OverviewWindow } from "@/lib/admin-overview";
import {
  dayBuckets, loopFailureSentence, readLoopItems, readLoopTelemetry,
  type LoopItemsRead, type LoopMergeHealthSummary, type LoopTelemetryRead,
} from "@/lib/admin-loop";
import { readLanes, summariseLanes, type LanesView } from "@/lib/admin-lanes";
import type { Bucket } from "@/lib/admin-format";
import { asCount } from "@/lib/numeric";
import { countRows, selectRowsStrict } from "@/lib/supabase";

/**
 * The Queue tab: what is open, what is blocked, what closed, and what is claimable next.
 *
 * Two live sources, each read through the Worker:
 *
 *  1. **the loop API** — `/telemetry?window=` carries `queue: [{state, n}]`, the hourly rollup
 *     (`closed_total`, `median_minutes_to_merge`) and `merge_health` (#1221): conflict rate from
 *     `loop.events`, lanes in flight against the declared cap, the claim-age histogram with the TTL
 *     boundary, and closures per day split merged-on-attempt vs needed-rebase. Each figure carries
 *     its own as-of, window and n; a missing block is a named state, not a set of zeros. `/items`
 *     carries row-level `id, title, state, gate, created_at, closed_at` for every non-closed row plus
 *     closed rows with a `closed_at`.
 *     `created_at` is the row's first loop event (falling back to `updated_at` for imported rows
 *     that predate the event log), because `loop.items` has no created_at column. The Queue tab
 *     reads `/items` for row age and computes a true percentile_cont(0.5) over closed rows in the
 *     window.
 *  2. **`backlog_rows`** — the queue's index and lock (status, gate, claimed_by, lease_expires_at),
 *     read through the same PostgREST helper the rest of the console uses. It carries ids and gates,
 *     which is what the "oldest claimable" panel needs.
 *
 * **Oldest means earliest `filed_at` (#1167).** `backlog_rows.filed_at` is the row's filing time,
 * backfilled from the earliest import that carried it (not the row's `created_at`, which is import
 * time); rows with no `filed_at` sort after dated rows, by row id. `backlog-sync import` writes
 * `filed_at` for new rows, preserving the value a re-import finds.
 *
 * Every failure is `null` or a named reason. An unread source never becomes a zero.
 */

export interface QueueRow {
  id: number;
  title: string;
  gate: string | null;
  claimed_by: string | null;
  lease_expires_at: string | null;
  /** Filing time: the earliest import that carried the row, not the DB insert time. */
  filed_at: string | null;
}

export interface OldestClaim {
  id: number;
  title: string;
  claimedBy: string;
  filedAt: string | null;
  /** Age in days since `filed_at`; null when the row carries no usable filing date. */
  ageDays: number | null;
}

/** `backlog_rows` as PostgREST returns it when `id` is selected `::text`. */
interface BacklogDbRow {
  id: string | null;
  title: string | null;
  gate: string | null;
  claimed_by: string | null;
  lease_expires_at: string | null;
  filed_at: string | null;
}

export interface QueueBacklogRead {
  state: "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable";
  /** Open rows actually read, the denominator for every count below. */
  n: number | null;
  openByGate: Bucket[];
  /** The oldest open row per blocking gate: earliest `filed_at`, then lowest row id. */
  oldestByGate: { gate: string; id: number; title: string }[];
  /** Open rows whose claim is free or expired, earliest `filed_at` first (undated rows last, by id). */
  claimable: QueueRow[];
  claimableN: number | null;
  /** The active claim held longest by filing time, for the Queue scorecard; null when nothing is claimed. */
  oldestClaim?: OldestClaim | null;
}

export interface QueueMergeHealthSummary {
  state: "ok" | "missing" | "not_configured" | "forbidden" | "unreachable";
  asOf: string | null;
  window: string | null;
  conflictRate: {
    n: number;
    mergeAttempts: number;
    successes: number;
    mergeFailures: number;
    conflictFailures: number;
    conflictPct: number | null;
    failurePct: number | null;
    byReason: { key: string; count: number }[];
    asOf: string | null;
    window: string | null;
  } | null;
  lanes: {
    n: number;
    inFlight: number;
    cap: number | null;
    limiting: string | null;
    capAsOf: string | null;
    capSource: string | null;
    capNote: string | null;
    overCap: boolean | null;
    staleClaims: number;
    takenClaims: number;
    oldestClaimMinutes: number | null;
    asOf: string | null;
    window: string | null;
  } | null;
  claimAge: {
    n: number;
    ttlMinutes: number;
    ttlSource: string | null;
    bins: { key: string; label: string; fromMin: number; toMin: number | null; count: number; pastTtl: boolean }[];
    pastTtlClaims: number;
    oldestMinutes: number | null;
    asOf: string | null;
    window: string | null;
  } | null;
  closures: {
    n: number;
    onAttempt: number;
    neededRebase: number;
    days: { key: string; onAttempt: number; neededRebase: number; total: number }[];
    asOf: string | null;
    window: string | null;
  } | null;
}

export interface QueueTelemetrySummary {
  state: "ok" | "not_configured" | "forbidden" | "unreachable";
  generatedAt: string | null;
  byState: Bucket[];
  closures: Bucket[];
  /** How many hourly rows in the window the loop API actually reported. */
  hoursCovered: number | null;
  mergeHealth: QueueMergeHealthSummary;
}

export interface QueueItem {
  id: number;
  title: string;
  state: string;
  gate: string | null;
  created_at: string | null;
  closed_at: string | null;
}

export interface QueueItemsSummary {
  state: "ok" | "not_configured" | "forbidden" | "unreachable";
  generatedAt: string | null;
  rows: QueueItem[];
  /** percentile_cont(0.5) of (closed_at − created_at) in minutes over rows closed in the window. */
  p50Close: { minutes: number; n: number } | null;
}

export interface QueueData {
  window: OverviewWindow;
  readAt: string;
  telemetry: QueueTelemetrySummary;
  items: QueueItemsSummary;
  backlog: QueueBacklogRead;
  /**
   * #1744: the Lanes table — every taken row with its lane, repo, age and lease state, from the
   * `loop_lanes` view over `loop.items`. Degrades to a named absence when the view is not applied.
   */
  lanes: LanesView;
}

const GATE_NONE = /^(none|unknown|-|)$/i;
const BACKLOG_PAGE = 1_000;
const BACKLOG_MAX = 10_000;

function isBlocking(gate: string | null): boolean {
  return Boolean(gate && !GATE_NONE.test(gate.trim()));
}

const DAY_MS = 86_400_000;

function fa(filedAt: string | null): number {
  const parsed = filedAt ? Date.parse(filedAt) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** Earliest filing time first; a row with no usable `filed_at` is older only by row id, so it sorts last. */
export function compareOldest(a: QueueRow, b: QueueRow): number {
  const fa = a.filed_at ? Date.parse(a.filed_at) : Number.NaN;
  const fb = b.filed_at ? Date.parse(b.filed_at) : Number.NaN;
  const va = Number.isFinite(fa) ? fa : Number.POSITIVE_INFINITY;
  const vb = Number.isFinite(fb) ? fb : Number.POSITIVE_INFINITY;
  if (va !== vb) return va - vb;
  return a.id - b.id;
}

/** Empty merge-health summary: a named absence, never a zero-filled figure. */
export function emptyMergeHealth(state: QueueMergeHealthSummary["state"]): QueueMergeHealthSummary {
  return { state, asOf: null, window: null, conflictRate: null, lanes: null, claimAge: null, closures: null };
}

/** Map the loop API's merge-health block to the Queue tab's summary shape. */
export function summariseMergeHealth(
  health: LoopMergeHealthSummary | null,
  window: OverviewWindow,
  now: number,
  missingState: QueueMergeHealthSummary["state"],
): QueueMergeHealthSummary {
  if (!health || health.state !== "ok") return emptyMergeHealth(missingState);
  const asOf = health.asOf ?? null;
  const healthWindow = health.window ?? null;

  let conflictRate: QueueMergeHealthSummary["conflictRate"] = null;
  if (health.conflict_rate) {
    const cr = health.conflict_rate;
    conflictRate = {
      n: cr.n,
      mergeAttempts: cr.merge_attempts,
      successes: cr.successes,
      mergeFailures: cr.merge_failures,
      conflictFailures: cr.conflict_failures,
      conflictPct: cr.conflict_pct ?? (cr.conflict_rate === null ? null : Number((cr.conflict_rate * 100).toFixed(1))),
      failurePct: cr.failure_pct,
      byReason: cr.failures_by_reason.map((entry) => ({ key: entry.key, count: entry.n })),
      asOf: cr.as_of ?? asOf,
      window: cr.window ?? healthWindow,
    };
  }

  let lanes: QueueMergeHealthSummary["lanes"] = null;
  if (health.lanes_in_flight) {
    const l = health.lanes_in_flight;
    lanes = {
      n: l.n,
      inFlight: l.in_flight,
      cap: l.cap,
      limiting: l.limiting,
      capAsOf: l.cap_as_of,
      capSource: l.cap_source,
      capNote: l.cap_note,
      overCap: l.over_cap,
      staleClaims: l.stale_claims,
      takenClaims: l.taken_claims,
      oldestClaimMinutes: l.oldest_claim_minutes,
      asOf: l.as_of ?? asOf,
      window: l.window ?? healthWindow,
    };
  }

  let claimAge: QueueMergeHealthSummary["claimAge"] = null;
  if (health.claim_age) {
    const c = health.claim_age;
    claimAge = {
      n: c.n,
      ttlMinutes: c.ttl_minutes,
      ttlSource: c.ttl_source,
      bins: c.bins.map((bin) => ({
        key: bin.key,
        label: bin.label,
        fromMin: bin.from_min,
        toMin: bin.to_min,
        count: bin.count,
        pastTtl: bin.past_ttl,
      })),
      pastTtlClaims: c.past_ttl_claims,
      oldestMinutes: c.oldest_minutes,
      asOf: c.as_of ?? asOf,
      window: c.window ?? healthWindow,
    };
  }

  let closures: QueueMergeHealthSummary["closures"] = null;
  if (health.closures_by_day) {
    const c = health.closures_by_day;
    const bounds = windowBounds(window, now);
    const days = new Map<string, { key: string; onAttempt: number; neededRebase: number; total: number }>();
    for (const day of dayBuckets(bounds.start, bounds.end)) {
      days.set(day, { key: day, onAttempt: 0, neededRebase: 0, total: 0 });
    }
    for (const row of c.days) {
      const key = row.day.slice(0, 10);
      const entry = days.get(key) ?? { key, onAttempt: 0, neededRebase: 0, total: 0 };
      entry.onAttempt += row.on_attempt;
      entry.neededRebase += row.needed_rebase;
      entry.total += row.on_attempt + row.needed_rebase;
      days.set(key, entry);
    }
    closures = {
      n: c.n,
      onAttempt: c.on_attempt,
      neededRebase: c.needed_rebase,
      days: [...days.values()].sort((a, b) => a.key.localeCompare(b.key)),
      asOf: c.as_of ?? asOf,
      window: c.window ?? healthWindow,
    };
  }

  return {
    state: "ok",
    asOf,
    window: healthWindow,
    conflictRate,
    lanes,
    claimAge,
    closures,
  };
}

/** The telemetry half. Pure so the window arithmetic has a test without a database or a socket. */
export function summariseQueueTelemetry(
  read: LoopTelemetryRead,
  window: OverviewWindow,
  now: number,
): QueueTelemetrySummary {
  if (!read.ok) {
    return {
      state: read.reason,
      generatedAt: null,
      byState: [],
      closures: [],
      hoursCovered: null,
      mergeHealth: emptyMergeHealth(read.reason),
    };
  }

  const bounds = windowBounds(window, now);
  const hours = read.hours
    .map((row) => ({ row, at: Date.parse(row.hour) }))
    .filter((entry) => Number.isFinite(entry.at) && entry.at >= bounds.start && entry.at < bounds.end)
    .sort((a, b) => a.at - b.at);

  const counts = new Map<string, number>();
  for (const day of dayBuckets(bounds.start, bounds.end)) counts.set(day, 0);
  let covered = 0;
  for (const entry of hours) {
    const key = new Date(entry.at).toISOString().slice(0, 10);
    if (!counts.has(key)) continue;
    counts.set(key, (counts.get(key) ?? 0) + entry.row.closed_total);
    covered += 1;
  }

  return {
    state: "ok",
    generatedAt: read.generatedAt,
    byState: read.queue.map((row) => ({ key: row.state, count: row.n })),
    closures: [...counts.entries()].map(([key, count]) => ({ key, count })),
    hoursCovered: covered,
    mergeHealth: summariseMergeHealth(read.mergeHealth, window, now, "missing"),
  };
}

/**
 * Postgres `percentile_cont(p)` with linear interpolation over the sorted finite values. Exported so
 * the fixture/unit tests pin the p50 arithmetic rather than trusting a median-of-medians proxy.
 */
export function percentileCont(p: number, values: number[]): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const rank = p * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (rank - lower);
}

/** A short row age (`3h 12m`, `5d 4h`) from createdAt to the page's read time, or null when unreadable. */
export function ageLabel(createdAt: string | null | undefined, now: string | number): string | null {
  if (!createdAt) return null;
  const created = Date.parse(createdAt);
  const at = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(created) || !Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.floor((at - created) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

/** The `/items` half: the rows (for age lookups) and the true p50 over rows closed in the window. */
export function summariseQueueItems(
  read: LoopItemsRead,
  window: OverviewWindow,
  now: number,
): QueueItemsSummary {
  if (!read.ok) {
    return { state: read.reason, generatedAt: null, rows: [], p50Close: null };
  }

  const bounds = windowBounds(window, now);
  const durations: number[] = [];
  for (const row of read.items) {
    if (row.state !== "closed" || !row.closed_at || !row.created_at) continue;
    const closedAt = Date.parse(row.closed_at);
    const createdAt = Date.parse(row.created_at);
    if (!Number.isFinite(closedAt) || !Number.isFinite(createdAt)) continue;
    if (closedAt < bounds.start || closedAt >= bounds.end || closedAt < createdAt) continue;
    durations.push((closedAt - createdAt) / 60_000);
  }

  const p50 = percentileCont(0.5, durations);
  return {
    state: "ok",
    generatedAt: read.generatedAt,
    rows: read.items,
    p50Close: p50 === null ? null : { minutes: p50, n: durations.length },
  };
}

/** The backlog half. Pure so an empty read and an unread table are visibly different in a test. */
export function summariseBacklog(
  read: { ok: true; rows: QueueRow[] } | { ok: false; reason: QueueBacklogRead["state"] },
  now: number,
): QueueBacklogRead {
  if (!read.ok) {
    const state = read.reason === "not_configured" || read.reason === "no_service_key" || read.reason === "forbidden" || read.reason === "unreachable" ? read.reason : "unreachable";
    return { state, n: null, openByGate: [], oldestByGate: [], claimable: [], claimableN: null, oldestClaim: null };
  }

  const rows = read.rows;
  const gateCounts = new Map<string, number>();
  const oldest = new Map<string, QueueRow>();
  const claimable: QueueRow[] = [];
  let oldestClaim: OldestClaim | null = null;
  for (const row of rows) {
    const gate = isBlocking(row.gate) ? (row.gate as string).trim() : null;
    if (gate) {
      gateCounts.set(gate, (gateCounts.get(gate) ?? 0) + 1);
      const current = oldest.get(gate);
      if (!current || compareOldest(row, current) < 0) oldest.set(gate, row);
    }
    const lease = row.lease_expires_at ? Date.parse(row.lease_expires_at) : Number.NaN;
    const free = !row.claimed_by || !Number.isFinite(lease) || lease <= now;
    if (free) claimable.push(row);
    else {
      const claimed: QueueRow = row;
      if (!oldestClaim || compareOldest(claimed, { ...claimed, id: oldestClaim.id, filed_at: oldestClaim.filedAt, title: oldestClaim.title }) < 0) {
        const filedAt = Number.isFinite(fa(claimed.filed_at)) ? new Date(fa(claimed.filed_at)!).toISOString() : null;
        oldestClaim = {
          id: claimed.id,
          title: claimed.title,
          claimedBy: claimed.claimed_by ?? "unknown",
          filedAt,
          ageDays: filedAt ? Math.max(0, Math.floor((now - Date.parse(filedAt)) / DAY_MS)) : null,
        };
      }
    }
  }

  claimable.sort(compareOldest);
  return {
    state: "ok",
    n: rows.length,
    openByGate: [...gateCounts.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
    oldestByGate: [...oldest.entries()]
      .map(([gate, row]) => ({ gate, id: row.id, title: row.title }))
      .sort((a, b) => a.id - b.id),
    claimable: claimable.slice(0, 5),
    claimableN: claimable.length,
    oldestClaim,
  };
}

async function readOpenBacklogRows(): Promise<{ ok: true; rows: QueueRow[] } | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" }> {
  const rows: QueueRow[] = [];
  for (let offset = 0; ; offset += BACKLOG_PAGE) {
    const result = await selectRowsStrict<BacklogDbRow>(
      "backlog_rows",
      `select=id::text,title,gate,claimed_by,lease_expires_at,filed_at&status=eq.open&order=id.asc&limit=${BACKLOG_PAGE}&offset=${offset}`,
    );
    if (!result.ok) return { ok: false, reason: result.reason };
    for (const row of result.rows) {
      const id = asCount(row.id);
      /* A row without a readable id cannot be ranked or shown honestly; skip it rather than inventing 0. */
      if (id === null) continue;
      rows.push({
        id,
        title: typeof row.title === "string" ? row.title : "",
        gate: typeof row.gate === "string" ? row.gate : null,
        claimed_by: typeof row.claimed_by === "string" ? row.claimed_by : null,
        lease_expires_at: typeof row.lease_expires_at === "string" ? row.lease_expires_at : null,
        filed_at: typeof row.filed_at === "string" ? row.filed_at : null,
      });
    }
    if (rows.length > BACKLOG_MAX) return { ok: false, reason: "unreachable" };
    if (result.rows.length < BACKLOG_PAGE) break;
  }
  return { ok: true, rows };
}

export async function readQueue(window: OverviewWindow, now: number = Date.now()): Promise<QueueData> {
  const [telemetry, items, backlog, lanes] = await Promise.all([
    readLoopTelemetry(window),
    readLoopItems(),
    readOpenBacklogRows(),
    readLanes(),
  ]);
  return {
    window,
    readAt: new Date(now).toISOString(),
    telemetry: summariseQueueTelemetry(telemetry, window, now),
    items: summariseQueueItems(items, window, now),
    backlog: summariseBacklog(backlog, now),
    lanes: summariseLanes(lanes, now),
  };
}

/** The queue badge: the number of open rows, or null when the table cannot be read (no badge, not a zero). */
export async function readQueueOpenCount(): Promise<number | null> {
  // A count is a header, not a body: `limit=1` would report 1, not the queue depth.
  const counted = await countRows("backlog_rows", "status=eq.open");
  return counted.ok ? counted.count : null;
}

/** Re-exported so a page can name the failure without duplicating the sentence. */
export { loopFailureSentence };

import "server-only";

import { windowBounds, type OverviewWindow } from "@/lib/admin-overview";
import { dayBuckets, loopFailureSentence, readLoopTelemetry, type LoopTelemetryRead } from "@/lib/admin-loop";
import type { Bucket } from "@/lib/admin-format";
import { asCount } from "@/lib/numeric";
import { countRows, selectRowsStrict } from "@/lib/supabase";

/**
 * The Queue tab: what is open, what is blocked, what closed, and what is claimable next.
 *
 * Two live sources, because the loop's own schema is not on the REST surface:
 *
 *  1. **the loop API's `/telemetry`** — `queue: [{state, n}]` and the hourly rollup, which carries
 *     `closed_total` and `median_minutes_to_merge`. This is the only place a queue *state* count is
 *     exposed, and it is an aggregate: it does not carry item ids, gates or ages.
 *  2. **`backlog_rows`** — the queue's index and lock (status, gate, claimed_by, lease_expires_at),
 *     read through the same PostgREST helper the rest of the console uses. It carries ids and gates,
 *     which is what the "oldest claimable" panel needs.
 *
 * **The gaps are part of the model, not a footnote.** `loop.items` is unexposed, so:
 *   - "blocked by gate with the oldest age" can carry the gate counts and the oldest **row id**, but
 *     not an age — no source reachable from the Worker records when a row was filed;
 *   - "time-to-close p50" is the loop's **time to merge** (`median_minutes_to_merge`), not item close
 *     time, and the panel says so;
 *   - "oldest" is ordered by row number (the table's filing order), not by a timestamp it does not have.
 *
 * Every failure is `null` or a named reason. An unread source never becomes a zero.
 */

export interface QueueRow {
  id: number;
  title: string;
  gate: string | null;
  claimed_by: string | null;
  lease_expires_at: string | null;
}

/** `backlog_rows` as PostgREST returns it when `id` is selected `::text`. */
interface BacklogDbRow {
  id: string | null;
  title: string | null;
  gate: string | null;
  claimed_by: string | null;
  lease_expires_at: string | null;
}

export interface QueueBacklogRead {
  state: "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable";
  /** Open rows actually read, the denominator for every count below. */
  n: number | null;
  openByGate: Bucket[];
  /** The oldest open row per blocking gate, by row id — the table carries no filed/created timestamp. */
  oldestByGate: { gate: string; id: number; title: string }[];
  /** Open rows whose claim is free or expired, oldest row number first. */
  claimable: QueueRow[];
  claimableN: number | null;
}

export interface QueueTelemetrySummary {
  state: "ok" | "not_configured" | "forbidden" | "unreachable";
  generatedAt: string | null;
  byState: Bucket[];
  closures: Bucket[];
  /** How many hourly rows in the window the loop API actually reported. */
  hoursCovered: number | null;
  /** The newest hourly row's median minutes to merge, and the hour it belongs to. */
  p50Merge: { minutes: number; hour: string } | null;
  p50Sample: number | null;
}

export interface QueueData {
  window: OverviewWindow;
  readAt: string;
  telemetry: QueueTelemetrySummary;
  backlog: QueueBacklogRead;
}

const GATE_NONE = /^(none|unknown|-|)$/i;
const BACKLOG_PAGE = 1_000;
const BACKLOG_MAX = 10_000;

function isBlocking(gate: string | null): boolean {
  return Boolean(gate && !GATE_NONE.test(gate.trim()));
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
      p50Merge: null,
      p50Sample: null,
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

  // The newest hourly median, not an average of medians: averaging a percentile invents a statistic.
  const withMedian = hours.filter((entry) => entry.row.median_minutes_to_merge !== null);
  const newestMedian = withMedian.length > 0 ? withMedian[withMedian.length - 1] : null;

  return {
    state: "ok",
    generatedAt: read.generatedAt,
    byState: read.queue.map((row) => ({ key: row.state, count: row.n })),
    closures: [...counts.entries()].map(([key, count]) => ({ key, count })),
    hoursCovered: covered,
    p50Merge:
      newestMedian && newestMedian.row.median_minutes_to_merge !== null
        ? { minutes: newestMedian.row.median_minutes_to_merge, hour: new Date(newestMedian.at).toISOString() }
        : null,
    p50Sample: withMedian.length,
  };
}

/** The backlog half. Pure so an empty read and an unread table are visibly different in a test. */
export function summariseBacklog(
  read: { ok: true; rows: QueueRow[] } | { ok: false; reason: QueueBacklogRead["state"] },
  now: number,
): QueueBacklogRead {
  if (!read.ok) {
    const state = read.reason === "not_configured" || read.reason === "no_service_key" || read.reason === "forbidden" || read.reason === "unreachable" ? read.reason : "unreachable";
    return { state, n: null, openByGate: [], oldestByGate: [], claimable: [], claimableN: null };
  }

  const rows = read.rows;
  const gateCounts = new Map<string, number>();
  const oldest = new Map<string, QueueRow>();
  const claimable: QueueRow[] = [];
  for (const row of rows) {
    const gate = isBlocking(row.gate) ? (row.gate as string).trim() : null;
    if (gate) {
      gateCounts.set(gate, (gateCounts.get(gate) ?? 0) + 1);
      const current = oldest.get(gate);
      if (!current || row.id < current.id) oldest.set(gate, row);
    }
    const lease = row.lease_expires_at ? Date.parse(row.lease_expires_at) : Number.NaN;
    const free = !row.claimed_by || !Number.isFinite(lease) || lease <= now;
    if (free) claimable.push(row);
  }

  claimable.sort((a, b) => a.id - b.id);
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
  };
}

async function readOpenBacklogRows(): Promise<{ ok: true; rows: QueueRow[] } | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" }> {
  const rows: QueueRow[] = [];
  for (let offset = 0; ; offset += BACKLOG_PAGE) {
    const result = await selectRowsStrict<BacklogDbRow>(
      "backlog_rows",
      `select=id::text,title,gate,claimed_by,lease_expires_at&status=eq.open&order=id.asc&limit=${BACKLOG_PAGE}&offset=${offset}`,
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
      });
    }
    if (rows.length > BACKLOG_MAX) return { ok: false, reason: "unreachable" };
    if (result.rows.length < BACKLOG_PAGE) break;
  }
  return { ok: true, rows };
}

export async function readQueue(window: OverviewWindow, now: number = Date.now()): Promise<QueueData> {
  const [telemetry, backlog] = await Promise.all([readLoopTelemetry(), readOpenBacklogRows()]);
  return {
    window,
    readAt: new Date(now).toISOString(),
    telemetry: summariseQueueTelemetry(telemetry, window, now),
    backlog: summariseBacklog(backlog, now),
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

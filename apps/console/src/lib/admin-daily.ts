import "server-only";

import { selectRowsStrict } from "@/lib/supabase";

/**
 * `admin_daily` — the one-row-per-UTC-day rollup for chart series the dashboard tabs cannot derive from
 * today's state (#1328, `docs/specs/admin-charts-page.md` wave 2).
 *
 * **Not a second source of truth.** Each metric is a snapshot of the reader the admin already trusts,
 * and this module names that reader beside every series. The table itself is written by the hourly loop
 * tick (`apps/console/sql/admin_daily.sql`, `public.admin_daily_capture`), not read from a second query:
 *
 *   - `queue.state.<state>`        mirrors the Queue tab's "Open items by state" panel (loop API
 *                                  `/telemetry` · `queue[]`, which is `loop.items` grouped by state);
 *   - `queue.oldest_claim_minutes` mirrors the Queue tab's oldest claim
 *                                  (loop API `/telemetry` · `merge_health.lanes.oldest_claim_minutes`);
 *   - `property.traffic.<domain>`  mirrors the Traffic tab's events reader (`public.events` rows in the
 *                                  UTC day, grouped by property); the six properties sum to that total.
 *
 * **Missing is not zero.** A day with no row is a gap, not a 0; a readable day with no events is a
 * recorded 0 on the property rows. An empty series tells the panel `recordingSince` and `recordedDays`,
 * so it can print "no series yet — recording since <date>" and draw nothing (never a zero line).
 *
 * **A week is the readiness bar.** `ready` is true once the table holds at least seven distinct UTC
 * days; before that the wave-1 panels keep their "recording since" label.
 */

export const QUEUE_STATE_PREFIX = "queue.state.";
export const OLDEST_CLAIM_AGE_METRIC = "queue.oldest_claim_minutes";
export const PROPERTY_TRAFFIC_PREFIX = "property.traffic.";

/**
 * The six properties on the Properties tab, in the same order as `PROPERTY_PERFORMANCE_IDS`.
 * Kept here so this module can be tested without importing the whole property-performance tree; the
 * test suite asserts the two lists match.
 */
export const ADMIN_DAILY_PROPERTIES = [
  "402board.com",
  "paystage.xyz",
  "vouchguard.app",
  "intel402.xyz",
  "the402pump.fun",
  "mint402.xyz",
] as const;

export type AdminDailyProperty = (typeof ADMIN_DAILY_PROPERTIES)[number];

export const ADMIN_DAILY_READERS = {
  queueState: {
    metric: `${QUEUE_STATE_PREFIX}<state>`,
    reader: "loop API /telemetry · queue[] (loop.items grouped by state) — Queue tab \"Open items by state\"",
  },
  oldestClaimAge: {
    metric: OLDEST_CLAIM_AGE_METRIC,
    reader: "loop API /telemetry · merge_health.lanes.oldest_claim_minutes — Queue tab oldest claim",
  },
  propertyTraffic: {
    metric: `${PROPERTY_TRAFFIC_PREFIX}<domain>`,
    reader: "events · all rows grouped by UTC day and property — Traffic tab events reader",
  },
} as const;

export const ADMIN_DAILY_WINDOWS = ["24h", "7d", "30d"] as const;
export type AdminDailyWindow = (typeof ADMIN_DAILY_WINDOWS)[number];
export const DEFAULT_ADMIN_DAILY_WINDOW: AdminDailyWindow = "7d";

export type AdminDailyReadState = "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable";

export interface AdminDailyRow {
  day: string;
  metric: string;
  value: number;
  captured_at: string;
}

export interface DailyPoint {
  day: string;
  value: number;
  capturedAt: string;
}

export interface DailySeries {
  key: string;
  label: string;
  /** The reader this series mirrors, verbatim from `ADMIN_DAILY_READERS`. */
  source: string;
  points: DailyPoint[];
  latest: DailyPoint | null;
  peak: DailyPoint | null;
  minimum: DailyPoint | null;
}

export interface AdminDailyData {
  window: AdminDailyWindow;
  readAt: string;
  read: { state: AdminDailyReadState; n: number | null };
  /** UTC day keys in the requested window, oldest first (today included). */
  days: string[];
  /** The first UTC day ever recorded in the table, or null when the table is empty/unread. */
  recordingSince: string | null;
  /** Distinct UTC days present in the last 30 days (what readiness is measured on). */
  recordedDays: number;
  /** Distinct days for each metric family, so a panel can say which series is still recording. */
  recordedDaysByFamily: { queueStates: number; oldestClaimAge: number; propertyTraffic: number };
  /** True once the rollup holds at least a week of UTC days. */
  ready: boolean;
  queueStates: DailySeries[];
  oldestClaimAge: DailySeries | null;
  propertyTraffic: DailySeries[];
  n: number | null;
}

const DAY_MS = 86_400_000;

export function parseAdminDailyWindow(raw: string | null | undefined): AdminDailyWindow {
  return raw === "24h" || raw === "7d" || raw === "30d" ? raw : DEFAULT_ADMIN_DAILY_WINDOW;
}

export function windowDayCount(window: AdminDailyWindow): number {
  return window === "24h" ? 1 : window === "7d" ? 7 : 30;
}

export function utcDayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** UTC day keys covering the window, oldest first, ending on today's UTC date. */
export function windowDays(window: AdminDailyWindow, now: number): string[] {
  const count = windowDayCount(window);
  const days: string[] = [];
  for (let i = count - 1; i >= 0; i--) days.push(utcDayKey(now - i * DAY_MS));
  return days;
}

/** The inclusive first UTC day the API queries so the 30-day history can measure readiness. */
export function historySinceDay(now: number): string {
  return utcDayKey(now - 29 * DAY_MS);
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function validDay(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const day = value.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(`${day}T00:00:00Z`)) ? day : null;
}

function validIso(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/** Normalise one PostgREST row; malformed rows are dropped rather than rendered as zeros. */
export function parseAdminDailyRow(raw: unknown): AdminDailyRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const day = validDay(row.day);
  const metric = typeof row.metric === "string" ? row.metric.trim() : "";
  const value = finiteNumber(row.value);
  const capturedAt = validIso(row.captured_at);
  if (!day || !metric || value === null || !capturedAt) return null;
  return { day, metric, value, captured_at: capturedAt };
}

function comparePoints(a: DailyPoint, b: DailyPoint): number {
  return a.day.localeCompare(b.day);
}

function makeSeries(key: string, label: string, source: string, points: DailyPoint[]): DailySeries {
  const sorted = [...points].sort(comparePoints);
  const latest = sorted.length ? sorted[sorted.length - 1] : null;
  let peak: DailyPoint | null = null;
  let minimum: DailyPoint | null = null;
  for (const point of sorted) {
    if (peak === null || point.value > peak.value) peak = point;
    if (minimum === null || point.value < minimum.value) minimum = point;
  }
  return { key, label, source, points: sorted, latest, peak, minimum };
}

export interface SummariseAdminDailyOptions {
  window: AdminDailyWindow;
  now: number;
  /** Optional explicit first-recorded day (from a separate min query); defaults to the earliest row given. */
  recordingSince?: string | null;
}

/**
 * Pure grouping, exported so the window/readiness arithmetic can be tested without a database.
 * Rows outside the window are ignored for the series but still count toward `recordedDays` when they
 * belong to the 30-day history slice read for readiness.
 */
export function summariseAdminDaily(rows: readonly AdminDailyRow[], options: SummariseAdminDailyOptions): AdminDailyData {
  const { window, now } = options;
  const days = windowDays(window, now);
  const inWindow = new Set(days);
  const parsed = rows.map((row) => parseAdminDailyRow(row)).filter((row): row is AdminDailyRow => row !== null);

  const uniqueDays = new Set(parsed.map((row) => row.day));
  const queueStatesByState = new Map<string, DailyPoint[]>();
  const oldestPoints: DailyPoint[] = [];
  const trafficByDomain = new Map<string, DailyPoint[]>();
  const queueStateDays = new Set<string>();
  const oldestDays = new Set<string>();
  const trafficDays = new Set<string>();

  // Newest captured_at wins if a fixture or an out-of-order read carries the same (day, metric) twice.
  const byKey = new Map<string, AdminDailyRow>();
  for (const row of parsed) {
    const key = `${row.day}\u0000${row.metric}`;
    const previous = byKey.get(key);
    if (!previous || Date.parse(row.captured_at) >= Date.parse(previous.captured_at)) byKey.set(key, row);
  }

  for (const row of byKey.values()) {
    const point: DailyPoint = { day: row.day, value: row.value, capturedAt: row.captured_at };
    if (row.metric.startsWith(QUEUE_STATE_PREFIX)) {
      const state = row.metric.slice(QUEUE_STATE_PREFIX.length);
      if (!state) continue;
      queueStateDays.add(row.day);
      if (!inWindow.has(row.day)) continue;
      const list = queueStatesByState.get(state) ?? [];
      list.push(point);
      queueStatesByState.set(state, list);
    } else if (row.metric === OLDEST_CLAIM_AGE_METRIC) {
      oldestDays.add(row.day);
      if (inWindow.has(row.day)) oldestPoints.push(point);
    } else if (row.metric.startsWith(PROPERTY_TRAFFIC_PREFIX)) {
      const domain = row.metric.slice(PROPERTY_TRAFFIC_PREFIX.length);
      if (!(ADMIN_DAILY_PROPERTIES as readonly string[]).includes(domain)) continue;
      trafficDays.add(row.day);
      if (!inWindow.has(row.day)) continue;
      const list = trafficByDomain.get(domain) ?? [];
      list.push(point);
      trafficByDomain.set(domain, list);
    }
  }

  const queueStates = [...queueStatesByState.entries()]
    .map(([state, points]) => makeSeries(`${QUEUE_STATE_PREFIX}${state}`, state, ADMIN_DAILY_READERS.queueState.reader, points))
    .sort((a, b) => {
      const av = a.latest?.value ?? -1;
      const bv = b.latest?.value ?? -1;
      return bv - av || a.label.localeCompare(b.label);
    });

  const oldestClaimAge = oldestPoints.length
    ? makeSeries(OLDEST_CLAIM_AGE_METRIC, "oldest claim age", ADMIN_DAILY_READERS.oldestClaimAge.reader, oldestPoints)
    : null;

  const propertyTraffic = ADMIN_DAILY_PROPERTIES.map((domain) =>
    makeSeries(
      `${PROPERTY_TRAFFIC_PREFIX}${domain}`,
      domain,
      ADMIN_DAILY_READERS.propertyTraffic.reader,
      trafficByDomain.get(domain) ?? [],
    ),
  );

  const recordingSince =
    options.recordingSince ??
    (uniqueDays.size ? [...uniqueDays].sort()[0] : null);

  return {
    window,
    readAt: new Date(now).toISOString(),
    read: { state: "ok", n: parsed.length },
    days,
    recordingSince: validDay(recordingSince),
    recordedDays: uniqueDays.size,
    recordedDaysByFamily: {
      queueStates: queueStateDays.size,
      oldestClaimAge: oldestDays.size,
      propertyTraffic: trafficDays.size,
    },
    ready: uniqueDays.size >= 7,
    queueStates,
    oldestClaimAge,
    propertyTraffic,
    n: parsed.length,
  };
}

/** The shape every failure path returns: named state, no invented zeros, no series. */
export function emptyAdminDaily(
  window: AdminDailyWindow,
  now: number,
  state: Exclude<AdminDailyReadState, "ok">,
): AdminDailyData {
  return {
    window,
    readAt: new Date(now).toISOString(),
    read: { state, n: null },
    days: windowDays(window, now),
    recordingSince: null,
    recordedDays: 0,
    recordedDaysByFamily: { queueStates: 0, oldestClaimAge: 0, propertyTraffic: 0 },
    ready: false,
    queueStates: [],
    oldestClaimAge: null,
    propertyTraffic: [],
    n: null,
  };
}

const READ_PAGE_SIZE = 1_000;
const READ_MAX_ROWS = 10_000;

/**
 * Read the last 30 UTC days of `admin_daily` (the widest chart window) plus the first recorded day.
 * Returns a named failure on an unread table — never an empty series that looks like a measured zero.
 */
export async function readAdminDaily(
  window: AdminDailyWindow = DEFAULT_ADMIN_DAILY_WINDOW,
  now: number = Date.now(),
): Promise<AdminDailyData> {
  const since = historySinceDay(now);
  const today = utcDayKey(now);
  const rows: AdminDailyRow[] = [];

  for (let offset = 0; ; offset += READ_PAGE_SIZE) {
    const result = await selectRowsStrict<unknown>(
      "admin_daily",
      `select=day,metric,value,captured_at&day=gte.${since}&day=lte.${today}&order=day.asc,metric.asc&limit=${READ_PAGE_SIZE}&offset=${offset}`,
    );
    if (!result.ok) return emptyAdminDaily(window, now, result.reason);
    for (const raw of result.rows) {
      const row = parseAdminDailyRow(raw);
      if (row) rows.push(row);
    }
    if (rows.length > READ_MAX_ROWS) return emptyAdminDaily(window, now, "unreachable");
    if (result.rows.length < READ_PAGE_SIZE) break;
  }

  const earliest = await selectRowsStrict<{ day?: unknown }>(
    "admin_daily",
    "select=day&order=day.asc&limit=1",
  );
  const recordingSince = earliest.ok ? validDay(earliest.rows[0]?.day) : null;

  return summariseAdminDaily(rows, { window, now, recordingSince: recordingSince ?? undefined });
}

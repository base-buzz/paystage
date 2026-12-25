import "server-only";

/**
 * The loop API payloads, parsed once for the admin tabs.
 *
 * The loop schema is deliberately **not** exposed through PostgREST (decision 2026-12-12), so the
 * Worker reads the host's loop API with a bearer token. The contract is two endpoints on
 * `bin/loop-api.mjs`:
 *
 *   `GET ${LOOP_API_URL}/telemetry` → `{ generated_at, last_tick, hours, sessions, queue, properties, properties_basis }`
 *   `GET ${LOOP_API_URL}/items`     → `{ generated_at, count, items: [{ id, title, state, gate, created_at, closed_at }] }`
 *
 * The Queue tab reads `/items` for row age and a true percentile_cont(0.5) over closed rows.
 *
 * What this reader is careful about, because every tab depends on it:
 *
 *  - **a missing token is `not_configured`, never an empty array** — an unconfigured deployment and a
 *    quiet loop are different facts, and rendering the first as the second is the bug this exists to stop;
 *  - **a field that is absent stays absent** (`null`), never `0`, so a panel can say "not reported";
 *  - **`last_tick` is the scheduler's own heartbeat** — `max(loop.events.at)` where `kind='tick'`. It is
 *    `null` when no tick is recorded, never a zero or the epoch; `generated_at` is the API's answer time,
 *    and the newest hourly row is an aggregate, neither of which is a tick (see the Machine tab).
 */

const LOOP_TIMEOUT_MS = 5_000;

export interface LoopHourRow {
  hour: string;
  closed_total: number;
  median_minutes_to_merge: number | null;
  queue_waiting: number | null;
  jam: number | null;
  rows_taken: number | null;
}

export interface LoopSession {
  session_id: string;
  parent_session_id: string | null;
  role: string;
  row_id: number | null;
  action: string | null;
  summary: string | null;
  created_at: string;
  minutes_since: number | null;
}

export interface LoopQueueCount {
  state: string;
  n: number;
}

export interface LoopItem {
  id: number;
  title: string;
  state: string;
  gate: string | null;
  /** The row's filing time: its first loop event, or updated_at for imported rows that predate events. */
  created_at: string | null;
  closed_at: string | null;
}

export type LoopItemsRead =
  | {
      ok: true;
      /** The API's own answer time (`generated_at`), or null when it did not state one. */
      generatedAt: string | null;
      items: LoopItem[];
    }
  | { ok: false; reason: "not_configured" | "forbidden" | "unreachable" };

export interface LoopMergeHealthSummary {
  /** `not_reported` when the API answered without the `merge_health` block (#1221). */
  state: "ok" | "not_reported";
  asOf: string | null;
  /** All taken rows, including stale leases; null when the API did not report it. */
  claimed: number | null;
  live: number | null;
  stale: number | null;
  cap: number | null;
  /** Age of the oldest taken claim in minutes, or null when no claim was reported. */
  oldestMinutes: number | null;
}

export type LoopTelemetryRead =
  | {
      ok: true;
      /** The API's own answer time (`generated_at`), or null when it did not state one. */
      generatedAt: string | null;
      /** The newest `loop.events.at` with `kind='tick'`, or null when no tick is recorded. */
      lastTick: string | null;
      hours: LoopHourRow[];
      sessions: LoopSession[];
      queue: LoopQueueCount[];
      mergeHealth: LoopMergeHealthSummary;
    }
  | { ok: false; reason: "not_configured" | "forbidden" | "unreachable" };

export const LOOP_NOT_CONFIGURED = "the loop API is not configured on this deployment (LOOP_API_URL and LOOP_API_TOKEN are unset)";

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function parseHours(value: unknown): LoopHourRow[] {
  if (!Array.isArray(value)) return [];
  const rows: LoopHourRow[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const hour = textOrNull(row.hour);
    const closed = numberOrNull(row.closed_total);
    if (!hour || closed === null) continue;
    rows.push({
      hour,
      closed_total: Math.max(0, Math.trunc(closed)),
      median_minutes_to_merge: numberOrNull(row.median_minutes_to_merge),
      queue_waiting: numberOrNull(row.queue_waiting),
      jam: numberOrNull(row.jam),
      rows_taken: numberOrNull(row.rows_taken),
    });
  }
  return rows;
}

function parseSessions(value: unknown): LoopSession[] {
  if (!Array.isArray(value)) return [];
  const rows: LoopSession[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const sessionId = textOrNull(row.session_id);
    const createdAt = textOrNull(row.created_at);
    if (!sessionId || !createdAt || !Number.isFinite(Date.parse(createdAt))) continue;
    const rowId = numberOrNull(row.row_id);
    rows.push({
      session_id: sessionId,
      parent_session_id: textOrNull(row.parent_session_id),
      role: textOrNull(row.role) ?? "unknown",
      row_id: rowId === null ? null : Math.trunc(rowId),
      action: textOrNull(row.action),
      summary: textOrNull(row.summary),
      created_at: new Date(Date.parse(createdAt)).toISOString(),
      minutes_since: numberOrNull(row.minutes_since),
    });
  }
  return rows;
}

function parseQueue(value: unknown): LoopQueueCount[] {
  if (!Array.isArray(value)) return [];
  const rows: LoopQueueCount[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const state = textOrNull(row.state);
    const n = numberOrNull(row.n);
    if (!state || n === null) continue;
    rows.push({ state, n: Math.max(0, Math.trunc(n)) });
  }
  return rows.sort((a, b) => b.n - a.n || a.state.localeCompare(b.state));
}

function isoOrNull(value: unknown): string | null {
  const text = textOrNull(value);
  if (!text) return null;
  const at = Date.parse(text);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

function parseItems(value: unknown): LoopItem[] {
  if (!Array.isArray(value)) return [];
  const rows: LoopItem[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const id = numberOrNull(row.id);
    const state = textOrNull(row.state);
    if (id === null || !state) continue;
    rows.push({
      id: Math.trunc(id),
      title: textOrNull(row.title) ?? "",
      state,
      gate: textOrNull(row.gate),
      created_at: isoOrNull(row.created_at),
      closed_at: isoOrNull(row.closed_at),
    });
  }
  return rows.sort((a, b) => a.id - b.id);
}

function parseMergeHealth(value: unknown, generatedAt: string | null): LoopMergeHealthSummary {
  const absent: LoopMergeHealthSummary = {
    state: "not_reported",
    asOf: generatedAt,
    claimed: null,
    live: null,
    stale: null,
    cap: null,
    oldestMinutes: null,
  };
  if (!value || typeof value !== "object") return absent;
  const record = value as Record<string, unknown>;
  const claimAge = record.claim_age && typeof record.claim_age === "object" ? (record.claim_age as Record<string, unknown>) : null;
  const lanes =
    record.lanes_in_flight && typeof record.lanes_in_flight === "object"
      ? (record.lanes_in_flight as Record<string, unknown>)
      : null;
  if (!claimAge && !lanes) return absent;
  const asOfRaw = textOrNull(claimAge?.as_of) ?? textOrNull(lanes?.as_of) ?? textOrNull(record.as_of) ?? generatedAt;
  const asOf = asOfRaw && Number.isFinite(Date.parse(asOfRaw)) ? new Date(Date.parse(asOfRaw)).toISOString() : null;
  return {
    state: "ok",
    asOf,
    claimed: numberOrNull(claimAge?.n) ?? numberOrNull(lanes?.taken_claims),
    live: numberOrNull(lanes?.in_flight),
    stale: numberOrNull(lanes?.stale_claims),
    cap: numberOrNull(lanes?.cap),
    oldestMinutes: numberOrNull(claimAge?.oldest_minutes) ?? numberOrNull(lanes?.oldest_claim_minutes),
  };
}

/** The one telemetry read. A failure is a named state, never an empty payload. */
export async function readLoopTelemetry(): Promise<LoopTelemetryRead> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };

  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/telemetry`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "forbidden" };
    if (!response.ok) return { ok: false, reason: "unreachable" };
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") return { ok: false, reason: "unreachable" };
    const record = payload as Record<string, unknown>;
    const generatedAt = textOrNull(record.generated_at);
    const answeredAt = generatedAt && Number.isFinite(Date.parse(generatedAt)) ? new Date(Date.parse(generatedAt)).toISOString() : null;
    const lastTickRaw = textOrNull(record.last_tick);
    const lastTick = lastTickRaw && Number.isFinite(Date.parse(lastTickRaw)) ? new Date(Date.parse(lastTickRaw)).toISOString() : null;
    return {
      ok: true,
      generatedAt: answeredAt,
      lastTick,
      hours: parseHours(record.hours),
      sessions: parseSessions(record.sessions),
      queue: parseQueue(record.queue),
      mergeHealth: parseMergeHealth(record.merge_health, answeredAt),
    };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** The row-level read for the Queue tab: ages, gates and a true closed-row p50. */
export async function readLoopItems(): Promise<LoopItemsRead> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };

  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/items`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "forbidden" };
    if (!response.ok) return { ok: false, reason: "unreachable" };
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") return { ok: false, reason: "unreachable" };
    const record = payload as Record<string, unknown>;
    if (!Array.isArray(record.items)) return { ok: false, reason: "unreachable" };
    const generatedAt = textOrNull(record.generated_at);
    return {
      ok: true,
      generatedAt: generatedAt && Number.isFinite(Date.parse(generatedAt)) ? new Date(Date.parse(generatedAt)).toISOString() : null,
      items: parseItems(record.items),
    };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/** The sentence every panel prints when the loop API is unset or unreachable. Never a zero. */
export function loopFailureSentence(reason: "not_configured" | "forbidden" | "unreachable"): string {
  if (reason === "not_configured") return LOOP_NOT_CONFIGURED;
  if (reason === "forbidden") return "the loop API refused the token (401/403), so nothing here was read";
  return "the loop API did not answer, so nothing here was read";
}

/** UTC calendar days intersecting [start, end). One bar per day, gaps included as explicit zero-length days. */
export function dayBuckets(start: number, end: number): string[] {
  const DAY = 86_400_000;
  const first = Math.floor(start / DAY) * DAY;
  const keys: string[] = [];
  for (let at = first; at < end; at += DAY) keys.push(new Date(at).toISOString().slice(0, 10));
  return keys;
}

import "server-only";

/**
 * The loop API's `/telemetry` payload, parsed once for the admin tabs.
 *
 * The loop schema is deliberately **not** exposed through PostgREST (decision 2026-12-12), so the
 * Worker reads the host's loop API with a bearer token. The contract is one endpoint:
 * `GET ${LOOP_API_URL}/telemetry` returns
 * `{ generated_at, hours, sessions, queue, properties, properties_basis }` (`bin/loop-api.mjs`).
 *
 * What this reader is careful about, because every tab depends on it:
 *
 *  - **a missing token is `not_configured`, never an empty array** — an unconfigured deployment and a
 *    quiet loop are different facts, and rendering the first as the second is the bug this exists to stop;
 *  - **a field that is absent stays absent** (`null`), never `0`, so a panel can say "not reported";
 *  - **`generated_at` is the API's answer time, not the loop's last tick.** The newest hourly row is the
 *    closest fact to a tick, and the scheduler's own heartbeat is a gap (see the Machine tab).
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
    return {
      ok: true,
      generatedAt: answeredAt,
      hours: parseHours(record.hours),
      sessions: parseSessions(record.sessions),
      queue: parseQueue(record.queue),
      mergeHealth: parseMergeHealth(record.merge_health, answeredAt),
    };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/* ── /research (#1649) ─────────────────────────────────────────────────────────────────────────────
 *
 * `GET ${LOOP_API_URL}/research` is the research queue and claim ledger: status counts and the
 * queued subjects (with levers/gates) from `docs/research-backlog.md`, plus `loop.research_claims`
 * totals and timestamps. The response is shaped by `bin/lib/loop-research.mjs` on the ops side.
 *
 * The same two rules as `/telemetry` apply, and they are the whole point of this reader:
 *  - **an absent source is null, never zero** — `queue.status_counts`/`claims.totals` are null when
 *    their source could not be read, and each carries a named error in `errors[]`;
 *  - **a missing token is `not_configured`**, not an empty queue.
 */

export interface LoopResearchQueued {
  id: string;
  subject: string;
  lever: string | null;
  gate: string;
  gate_detail: string | null;
  pickable: boolean;
}

export interface LoopResearchStatusCounts {
  answered: number;
  queued: number;
  unset: number;
  blocked: number;
  total: number;
}

export interface LoopResearchClaimTotals {
  total: number | null;
  answered: number | null;
  open: number | null;
  running: number | null;
  reclaimed: number | null;
}

export interface LoopResearchSource {
  /** The file or table this block reads, as the API names it. */
  name: string;
  ok: boolean;
  updatedAt: string | null;
  error: string | null;
}

export type LoopResearchRead =
  | {
      ok: true;
      generatedAt: string | null;
      queue: {
        source: LoopResearchSource;
        statusCounts: LoopResearchStatusCounts | null;
        queued: LoopResearchQueued[] | null;
      };
      claims: {
        source: LoopResearchSource;
        totals: LoopResearchClaimTotals | null;
        lastClaimedAt: string | null;
        lastAnsweredAt: string | null;
        lastUpdate: string | null;
      };
      /** The named missing sources, each `{ source, error }`. Empty when every source answered. */
      errors: Array<{ source: string; error: string }>;
    }
  | { ok: false; reason: "not_configured" | "forbidden" | "unreachable" };

function isoOrNull(value: unknown): string | null {
  const text = textOrNull(value);
  if (!text || !Number.isFinite(Date.parse(text))) return null;
  return new Date(Date.parse(text)).toISOString();
}

function recordOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * The source line for one block. `/research` states it twice: `sources.queue`/`sources.claims` carry
 * `{ path|table, ok, updated_at, error }`, and the block itself repeats `source`/`updated_at`/`error`.
 * The `sources` entry is preferred and the block is the fallback, so neither spelling loses the date.
 */
function parseResearchSource(listed: unknown, block: Record<string, unknown>, fallbackName: string): LoopResearchSource {
  const record = recordOrNull(listed) ?? {};
  const name = textOrNull(record.path) ?? textOrNull(record.table) ?? textOrNull(record.source) ?? textOrNull(block.source) ?? fallbackName;
  const updatedAt = isoOrNull(record.updated_at) ?? isoOrNull(block.updated_at);
  const error = textOrNull(record.error) ?? textOrNull(block.error);
  const ok = typeof record.ok === "boolean" ? record.ok : block.available === true && error === null;
  return { name, ok, updatedAt, error };
}

function parseResearchStatusCounts(value: unknown): LoopResearchStatusCounts | null {
  const record = recordOrNull(value);
  if (!record) return null;
  const total = numberOrNull(record.total);
  if (total === null) return null;
  const n = (key: string) => numberOrNull(record[key]) ?? 0;
  return {
    answered: n("answered"),
    queued: n("queued"),
    unset: n("unset"),
    blocked: n("blocked"),
    total,
  };
}

function parseResearchQueued(value: unknown): LoopResearchQueued[] | null {
  if (!Array.isArray(value)) return null;
  const rows: LoopResearchQueued[] = [];
  for (const entry of value) {
    const record = recordOrNull(entry);
    const id = textOrNull(record?.id);
    if (!record || !id) continue;
    rows.push({
      id,
      subject: textOrNull(record.subject) ?? "",
      lever: textOrNull(record.lever),
      gate: textOrNull(record.gate) ?? "none",
      gate_detail: textOrNull(record.gate_detail),
      pickable: record.pickable === true,
    });
  }
  return rows;
}

function parseResearchClaimTotals(value: unknown): LoopResearchClaimTotals | null {
  const record = recordOrNull(value);
  if (!record) return null;
  return {
    total: numberOrNull(record.total),
    answered: numberOrNull(record.answered),
    open: numberOrNull(record.open),
    running: numberOrNull(record.running),
    reclaimed: numberOrNull(record.reclaimed),
  };
}

function parseResearchErrors(value: unknown): Array<{ source: string; error: string }> {
  if (!Array.isArray(value)) return [];
  const rows: Array<{ source: string; error: string }> = [];
  for (const entry of value) {
    const record = recordOrNull(entry);
    const source = textOrNull(record?.source);
    const error = textOrNull(record?.error);
    if (source && error) rows.push({ source, error });
  }
  return rows;
}

/** The one `/research` read. A failure is a named state, never an empty queue. */
export async function readLoopResearch(): Promise<LoopResearchRead> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };

  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/research`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, reason: "forbidden" };
    if (!response.ok) return { ok: false, reason: "unreachable" };
    const payload: unknown = await response.json();
    if (!payload || typeof payload !== "object") return { ok: false, reason: "unreachable" };
    const record = payload as Record<string, unknown>;
    const queue = recordOrNull(record.queue) ?? {};
    const claims = recordOrNull(record.claims) ?? {};
    const sources = recordOrNull(record.sources) ?? {};
    return {
      ok: true,
      generatedAt: isoOrNull(record.generated_at),
      queue: {
        source: parseResearchSource(sources.queue, queue, "docs/research-backlog.md"),
        statusCounts: parseResearchStatusCounts(queue.status_counts),
        queued: parseResearchQueued(queue.queued),
      },
      claims: {
        source: parseResearchSource(sources.claims, claims, "loop.research_claims"),
        totals: parseResearchClaimTotals(claims.totals),
        lastClaimedAt: isoOrNull(claims.last_claimed_at),
        lastAnsweredAt: isoOrNull(claims.last_answered_at),
        lastUpdate: isoOrNull(claims.last_update),
      },
      errors: parseResearchErrors(record.errors),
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

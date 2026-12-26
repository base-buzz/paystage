import "server-only";

/**
 * The loop API payloads, parsed once for the admin tabs.
 *
 * The loop schema is deliberately **not** exposed through PostgREST (decision 2026-12-12), so the
 * Worker reads the host's loop API with a bearer token. The contract is two endpoints on
 * `bin/loop-api.mjs`:
 *
 *   `GET ${LOOP_API_URL}/telemetry?window=24h|7d|30d` → `{ generated_at, last_tick, hours, sessions, queue, properties, properties_basis, merge_health }`
 *   `GET ${LOOP_API_URL}/items` → `{ generated_at, count, items: [{ id, title, state, gate, created_at, closed_at }] }`
 *
 * The Queue tab reads `/items` for row age and a true percentile_cont(0.5) over closed rows, and
 * `merge_health` on `/telemetry` for conflict rate, lanes in flight against the cap, claim-age
 * distribution with the TTL boundary, and closures per day split merged-on-attempt vs needed-rebase (#1221).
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
  /** Peak lanes in flight that hour; null when the rollup did not report it. */
  max_concurrent_lanes: number | null;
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

export interface LoopMergeHealthConflictRate {
  as_of: string | null;
  window: string | null;
  n: number;
  merge_attempts: number;
  successes: number;
  merge_failures: number;
  conflict_failures: number;
  conflict_rate: number | null;
  conflict_pct: number | null;
  failure_pct: number | null;
  failures_by_reason: { key: string; n: number }[];
}

export interface LoopMergeHealthLanes {
  as_of: string | null;
  window: string | null;
  n: number;
  in_flight: number;
  cap: number | null;
  limiting: string | null;
  cap_as_of: string | null;
  cap_source: string | null;
  cap_note: string | null;
  over_cap: boolean | null;
  stale_claims: number;
  taken_claims: number;
  oldest_claim_minutes: number | null;
}

export interface LoopMergeHealthClaimAge {
  as_of: string | null;
  window: string | null;
  n: number;
  ttl_minutes: number;
  ttl_source: string | null;
  bins: { key: string; label: string; from_min: number; to_min: number | null; count: number; past_ttl: boolean }[];
  past_ttl_claims: number;
  oldest_minutes: number | null;
}

export interface LoopMergeHealthClosures {
  as_of: string | null;
  window: string | null;
  n: number;
  on_attempt: number;
  needed_rebase: number;
  days: { day: string; on_attempt: number; needed_rebase: number; total: number }[];
}

export interface LoopMergeHealthSummary {
  /** `not_reported` when the API answered without the `merge_health` block (#1221). */
  state: "ok" | "not_reported";
  asOf: string | null;
  window: string | null;
  /** All taken rows, including stale leases; null when the API did not report it. */
  claimed: number | null;
  live: number | null;
  stale: number | null;
  cap: number | null;
  /** Age of the oldest taken claim in minutes, or null when no claim was reported. */
  oldestMinutes: number | null;
  /** The four Queue-tab figures (#1221); each stays null when the API did not report it. */
  conflict_rate: LoopMergeHealthConflictRate | null;
  lanes_in_flight: LoopMergeHealthLanes | null;
  claim_age: LoopMergeHealthClaimAge | null;
  closures_by_day: LoopMergeHealthClosures | null;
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
      /** Null when the API answered without a `merge_health` block; a partial block keeps absent figures null. */
      mergeHealth: LoopMergeHealthSummary | null;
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
      max_concurrent_lanes: numberOrNull(row.max_concurrent_lanes),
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

function countOrNull(value: unknown): number | null {
  const n = numberOrNull(value);
  return n === null ? null : Math.max(0, Math.trunc(n));
}

function parseConflictRate(value: unknown): LoopMergeHealthConflictRate | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const attempts = countOrNull(row.merge_attempts ?? row.n);
  if (attempts === null) return null;
  const byReason = Array.isArray(row.failures_by_reason)
    ? row.failures_by_reason.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const item = entry as Record<string, unknown>;
        const key = textOrNull(item.key);
        const n = countOrNull(item.n);
        return key && n !== null ? [{ key, n }] : [];
      })
    : [];
  return {
    as_of: isoOrNull(row.as_of),
    window: textOrNull(row.window),
    n: countOrNull(row.n) ?? attempts,
    merge_attempts: attempts,
    successes: countOrNull(row.successes) ?? 0,
    merge_failures: countOrNull(row.merge_failures) ?? 0,
    conflict_failures: countOrNull(row.conflict_failures) ?? 0,
    conflict_rate: numberOrNull(row.conflict_rate),
    conflict_pct: numberOrNull(row.conflict_pct),
    failure_pct: numberOrNull(row.failure_pct),
    failures_by_reason: byReason,
  };
}

function parseLanes(value: unknown): LoopMergeHealthLanes | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const inFlight = countOrNull(row.in_flight);
  const n = countOrNull(row.n);
  if (inFlight === null || n === null) return null;
  const overCap = typeof row.over_cap === "boolean" ? row.over_cap : null;
  return {
    as_of: isoOrNull(row.as_of),
    window: textOrNull(row.window),
    n,
    in_flight: inFlight,
    cap: countOrNull(row.cap),
    limiting: textOrNull(row.limiting),
    cap_as_of: isoOrNull(row.cap_as_of),
    cap_source: textOrNull(row.cap_source),
    cap_note: textOrNull(row.cap_note),
    over_cap: overCap,
    stale_claims: countOrNull(row.stale_claims) ?? 0,
    taken_claims: countOrNull(row.taken_claims) ?? inFlight,
    oldest_claim_minutes: numberOrNull(row.oldest_claim_minutes),
  };
}

function parseClaimAge(value: unknown): LoopMergeHealthClaimAge | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const ttl = numberOrNull(row.ttl_minutes);
  const n = countOrNull(row.n);
  if (ttl === null || ttl <= 0 || n === null || !Array.isArray(row.bins)) return null;
  const bins: LoopMergeHealthClaimAge["bins"] = [];
  for (const entry of row.bins) {
    if (!entry || typeof entry !== "object") continue;
    const bin = entry as Record<string, unknown>;
    const key = textOrNull(bin.key);
    const label = textOrNull(bin.label);
    const from = numberOrNull(bin.from_min);
    const count = countOrNull(bin.count);
    if (!key || !label || from === null || count === null) continue;
    bins.push({
      key,
      label,
      from_min: from,
      to_min: numberOrNull(bin.to_min),
      count,
      past_ttl: bin.past_ttl === true,
    });
  }
  return {
    as_of: isoOrNull(row.as_of),
    window: textOrNull(row.window),
    n,
    ttl_minutes: ttl,
    ttl_source: textOrNull(row.ttl_source),
    bins,
    past_ttl_claims: countOrNull(row.past_ttl_claims) ?? 0,
    oldest_minutes: numberOrNull(row.oldest_minutes),
  };
}

function parseClosures(value: unknown): LoopMergeHealthClosures | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const n = countOrNull(row.n);
  if (n === null) return null;
  const days: LoopMergeHealthClosures["days"] = [];
  if (Array.isArray(row.days)) {
    for (const entry of row.days) {
      if (!entry || typeof entry !== "object") continue;
      const day = entry as Record<string, unknown>;
      const key = textOrNull(day.day);
      const onAttempt = countOrNull(day.on_attempt);
      const neededRebase = countOrNull(day.needed_rebase);
      if (!key || onAttempt === null || neededRebase === null) continue;
      days.push({ day: key, on_attempt: onAttempt, needed_rebase: neededRebase, total: onAttempt + neededRebase });
    }
  }
  return {
    as_of: isoOrNull(row.as_of),
    window: textOrNull(row.window),
    n,
    on_attempt: countOrNull(row.on_attempt) ?? days.reduce((sum, d) => sum + d.on_attempt, 0),
    needed_rebase: countOrNull(row.needed_rebase) ?? days.reduce((sum, d) => sum + d.needed_rebase, 0),
    days: days.sort((a, b) => a.day.localeCompare(b.day)),
  };
}

/**
 * Parse the `/telemetry?window=` merge-health block. Returns null when the API sent no block at
 * all; a partial block keeps every figure it did not report null, never zero (#1221).
 */
export function parseMergeHealth(value: unknown, generatedAt: string | null = null): LoopMergeHealthSummary | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const conflictRate = parseConflictRate(row.conflict_rate);
  const lanes = parseLanes(row.lanes_in_flight);
  const claimAge = parseClaimAge(row.claim_age);
  const closures = parseClosures(row.closures_by_day);
  const anyFigure = Boolean(conflictRate || lanes || claimAge || closures);
  const asOfRaw =
    textOrNull(row.as_of) ??
    conflictRate?.as_of ??
    lanes?.as_of ??
    claimAge?.as_of ??
    closures?.as_of ??
    generatedAt;
  const asOf = isoOrNull(asOfRaw) ?? generatedAt;
  return {
    state: anyFigure ? "ok" : "not_reported",
    asOf,
    window:
      textOrNull(row.window) ??
      conflictRate?.window ??
      lanes?.window ??
      claimAge?.window ??
      closures?.window ??
      null,
    claimed: claimAge?.n ?? lanes?.taken_claims ?? null,
    live: lanes?.in_flight ?? null,
    stale: lanes?.stale_claims ?? null,
    cap: lanes?.cap ?? null,
    oldestMinutes: claimAge?.oldest_minutes ?? lanes?.oldest_claim_minutes ?? null,
    conflict_rate: conflictRate,
    lanes_in_flight: lanes,
    claim_age: claimAge,
    closures_by_day: closures,
  };
}

/** The one telemetry read. A failure is a named state, never an empty payload. */
export async function readLoopTelemetry(window: string = "24h"): Promise<LoopTelemetryRead> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { ok: false, reason: "not_configured" };

  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/telemetry?window=${encodeURIComponent(window)}`, {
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

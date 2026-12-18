import "server-only";

import { selectRowsStrict } from "@/lib/supabase";

/**
 * The Telemetry Manager (TM) snapshot for the admin Machine tab (#1614).
 *
 * TM writes `docs/state/telemetry/latest.json` and `docs/state/schedule-health.json` on the host. The console
 * Worker cannot read repo files, so the snapshot is read from the two live paths #1647 provides:
 *
 *   1. **Supabase** — the singleton row in `public.admin_telemetry_snapshot` (service-role only), published by
 *      TM's scheduled run (`docs/proposals/admin-telemetry-snapshot.sql`). This is the production path because
 *      the loop-api tunnel was retired (#1639).
 *   2. **Loop API** — `GET ${LOOP_API_URL}/telemetry-manager` (alias `/snapshot`), which reads the two repo
 *      files on each request. Used when the host API is configured.
 *
 * Both paths return the normalised snapshot from `bin/lib/telemetry-snapshot.mjs`. The parser here also accepts
 * the raw `latest.json` shape, and applies the one rule every panel depends on: **an absent field is `null`,
 * never `0`**. A measured zero (no OOM kills, zero requests, no current alerts) stays `0` / `[]`. A failed
 * Cloudflare zone fetch is absence (`null`), not zero traffic.
 */

export const TELEMETRY_MANAGER_TABLE = "admin_telemetry_snapshot";
export const TELEMETRY_MANAGER_ROW_ID = 1;
const LOOP_TIMEOUT_MS = 5_000;

export const TM_VITALS_FIELDS = [
  "memTotalMb",
  "memAvailMb",
  "memUsedMb",
  "load1",
  "oomKills",
  "diskFreeGb",
] as const;

export type TmVitalField = (typeof TM_VITALS_FIELDS)[number];

export interface TelemetryManagerVitals {
  at: string | null;
  memTotalMb: number | null;
  memAvailMb: number | null;
  memUsedMb: number | null;
  load1: number | null;
  oomKills: number | null;
  diskFreeGb: number | null;
}

export interface TelemetryManagerZone {
  name: string;
  tag: string | null;
  ok: boolean | null;
  status: number | null;
  /** Null when the zone fetch failed or the zone was absent; a successful empty fetch is 0. */
  requests: number | null;
  /** Null when the zone fetch failed or the zone was absent; a successful empty fetch is 0. */
  bytes: number | null;
}

export interface TelemetryManagerAlert {
  key: string | null;
  message: string | null;
}

export interface TelemetryManagerScheduleSource {
  sessionId: string | null;
  title: string | null;
  schedules: number | null;
  healthy: boolean | null;
  kind: string | null;
  detail: string | null;
  provider: string | null;
  lastDelivery: string | null;
  awaiting: boolean | null;
}

export interface TelemetryManagerScheduleHealth {
  at: string | null;
  targets: number | null;
  unhealthy: number | null;
  /** Null when the source list was not recorded; an empty list is a recorded "no schedule sources". */
  sources: TelemetryManagerScheduleSource[] | null;
}

export interface TelemetryManagerTrafficSummary {
  ok: boolean | null;
  at: string | null;
  error: string | null;
}

export interface TelemetryManagerSnapshot {
  generated_at: string | null;
  /** TM's own measurement time (`latest.json.at`), distinct from the Worker's read time. */
  at: string | null;
  vitals: TelemetryManagerVitals;
  /** Null when the traffic read never ran; a zone's `requests` is null when its fetch failed. */
  zones: TelemetryManagerZone[] | null;
  /** Null when the alert set was not recorded; `[]` is a measured "no current alerts". */
  alerts: TelemetryManagerAlert[] | null;
  waitingOnDave: number | null;
  sessions_waiting_approval: number | null;
  scheduleHealth: TelemetryManagerScheduleHealth | null;
  traffic: TelemetryManagerTrafficSummary | null;
  sources: Record<string, unknown> | null;
}

export type TelemetryManagerReadState =
  | "ok"
  | "not_configured"
  | "no_service_key"
  | "forbidden"
  | "unreachable"
  | "not_recorded";

export type TelemetryManagerRead =
  | {
      state: "ok";
      source: "supabase" | "loop";
      /** The snapshot's own read/generation time when the live path stated one. */
      readAt: string | null;
      snapshot: TelemetryManagerSnapshot;
    }
  | { state: Exclude<TelemetryManagerReadState, "ok">; snapshot: null };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

function parseVitals(value: unknown): TelemetryManagerVitals {
  const src = asRecord(value) ?? {};
  return {
    at: isoOrNull(src.at),
    memTotalMb: numberOrNull(src.memTotalMb),
    memAvailMb: numberOrNull(src.memAvailMb),
    memUsedMb: numberOrNull(src.memUsedMb),
    load1: numberOrNull(src.load1),
    oomKills: numberOrNull(src.oomKills),
    diskFreeGb: numberOrNull(src.diskFreeGb),
  };
}

function parseZones(value: unknown): TelemetryManagerZone[] | null {
  if (!Array.isArray(value)) return null;
  const rows: TelemetryManagerZone[] = [];
  for (const entry of value) {
    const src = asRecord(entry);
    if (!src) continue;
    const name = textOrNull(src.name);
    if (!name) continue;
    const ok = booleanOrNull(src.ok);
    rows.push({
      name,
      tag: textOrNull(src.tag),
      ok,
      status: numberOrNull(src.status),
      // A failed fetch's 0 is absence, not traffic. The normaliser already nulls it; this also covers a raw file.
      requests: ok === false ? null : numberOrNull(src.requests),
      bytes: ok === false ? null : numberOrNull(src.bytes),
    });
  }
  return rows;
}

function parseAlerts(value: unknown): TelemetryManagerAlert[] | null {
  if (!Array.isArray(value)) return null;
  const rows: TelemetryManagerAlert[] = [];
  for (const entry of value) {
    const src = asRecord(entry);
    if (!src) continue;
    rows.push({ key: textOrNull(src.key), message: textOrNull(src.message) });
  }
  return rows;
}

function parseScheduleHealth(value: unknown): TelemetryManagerScheduleHealth | null {
  const src = asRecord(value);
  if (!src) return null;
  let sources: TelemetryManagerScheduleSource[] | null = null;
  if (Array.isArray(src.sources)) {
    sources = [];
    for (const entry of src.sources) {
      const row = asRecord(entry);
      if (!row) continue;
      sources.push({
        sessionId: textOrNull(row.sessionId),
        title: textOrNull(row.title),
        schedules: numberOrNull(row.schedules),
        healthy: booleanOrNull(row.healthy),
        kind: textOrNull(row.kind),
        detail: textOrNull(row.detail),
        provider: textOrNull(row.provider),
        lastDelivery: isoOrNull(row.lastDelivery),
        awaiting: booleanOrNull(row.awaiting),
      });
    }
  }
  return {
    at: isoOrNull(src.at),
    targets: numberOrNull(src.targets),
    unhealthy: numberOrNull(src.unhealthy),
    sources,
  };
}

/**
 * Normalise either the #1647 snapshot or a raw `latest.json` payload. Absent fields become `null`; an absent
 * snapshot object itself returns `null` (the caller names the absence, it does not invent an empty snapshot).
 */
export function parseTelemetryManagerSnapshot(
  raw: unknown,
  fallbackGeneratedAt: string | null = null,
): TelemetryManagerSnapshot | null {
  const record = asRecord(raw);
  if (!record) return null;
  const metrics = asRecord(record.metrics);
  const rawTraffic = asRecord(metrics?.traffic);
  const rawHuman = asRecord(metrics?.humanQueue);
  const traffic = rawTraffic ?? asRecord(record.traffic);
  return {
    generated_at: isoOrNull(record.generated_at) ?? fallbackGeneratedAt,
    at: isoOrNull(record.at),
    vitals: parseVitals(record.vitals ?? metrics?.vitals),
    zones: parseZones(record.zones ?? rawTraffic?.zones),
    alerts: parseAlerts(record.alerts),
    waitingOnDave: numberOrNull(record.waitingOnDave ?? record.waiting_on_dave ?? rawHuman?.waitingOnDave),
    sessions_waiting_approval: numberOrNull(record.sessions_waiting_approval ?? metrics?.sessions_waiting_approval),
    scheduleHealth: parseScheduleHealth(record.scheduleHealth ?? record.schedule_health),
    traffic: traffic ? { ok: booleanOrNull(traffic.ok), at: isoOrNull(traffic.at), error: textOrNull(traffic.error) } : null,
    sources: asRecord(record.sources),
  };
}

interface SnapshotDbRow {
  id?: unknown;
  generated_at?: unknown;
  updated_at?: unknown;
  snapshot?: unknown;
}

async function readSupabaseSnapshot(): Promise<TelemetryManagerRead> {
  const result = await selectRowsStrict<SnapshotDbRow>(
    TELEMETRY_MANAGER_TABLE,
    `id=eq.${TELEMETRY_MANAGER_ROW_ID}&select=id,generated_at,updated_at,snapshot&limit=1`,
  );
  if (!result.ok) {
    // A missing table (404 / PostgREST PGRST205) means the live path has not been applied yet: not recorded,
    // not an empty snapshot.
    if (result.status === 404) return { state: "not_recorded", snapshot: null };
    return { state: result.reason, snapshot: null };
  }
  const row = result.rows[0];
  const fallbackAt = isoOrNull(row?.generated_at);
  const snapshot = parseTelemetryManagerSnapshot(row?.snapshot, fallbackAt);
  if (!snapshot) return { state: "not_recorded", snapshot: null };
  return { state: "ok", source: "supabase", readAt: fallbackAt, snapshot };
}

async function readLoopSnapshot(): Promise<TelemetryManagerRead> {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  if (!base || !token) return { state: "not_configured", snapshot: null };
  try {
    const response = await fetch(`${base.replace(/\/+$/, "")}/telemetry-manager`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) return { state: "forbidden", snapshot: null };
    if (!response.ok) return { state: "unreachable", snapshot: null };
    const payload: unknown = await response.json();
    const readAt = isoOrNull(asRecord(payload)?.generated_at);
    const snapshot = parseTelemetryManagerSnapshot(payload, readAt);
    if (!snapshot) return { state: "unreachable", snapshot: null };
    return { state: "ok", source: "loop", readAt, snapshot };
  } catch {
    return { state: "unreachable", snapshot: null };
  }
}

/** The one live read behind the Machine tab and `GET /api/admin/telemetry-manager`. */
export async function readTelemetryManager(): Promise<TelemetryManagerRead> {
  const supabase = await readSupabaseSnapshot();
  if (supabase.state === "ok") return supabase;

  const loopConfigured = Boolean(process.env.LOOP_API_URL?.trim() && process.env.LOOP_API_TOKEN?.trim());
  if (!loopConfigured) return supabase;

  const loop = await readLoopSnapshot();
  if (loop.state === "ok") return loop;
  // When Supabase had no path at all (or the snapshot table is not recorded yet), the loop API's own failure is
  // the useful fact. Otherwise keep the Supabase failure that stopped the preferred production path.
  if (supabase.state === "not_configured" || supabase.state === "not_recorded") return loop;
  return supabase;
}

/** One sentence for the absence banner; never a zero and never repeated per panel. */
export function telemetryManagerFailureSentence(state: Exclude<TelemetryManagerReadState, "ok">): string {
  if (state === "not_configured") {
    return "No live path is configured for the Telemetry Manager snapshot (neither the Supabase snapshot table nor the loop API is set on this deployment). Host vitals, per-zone traffic, alerts, waiting-on-Dave and schedule health would be filled from docs/state/telemetry/latest.json + docs/state/schedule-health.json.";
  }
  if (state === "no_service_key") {
    return "The Telemetry Manager snapshot read needs a service key the Worker does not have (SUPABASE_SERVICE_ROLE_KEY unset), so host vitals, per-zone traffic, alerts, waiting-on-Dave and schedule health were not read.";
  }
  if (state === "not_recorded") {
    return "No Telemetry Manager snapshot has been recorded on the live path yet (the admin_telemetry_snapshot row/table is absent), so host vitals, per-zone traffic, alerts, waiting-on-Dave and schedule health are not recorded.";
  }
  if (state === "forbidden") {
    return "The Telemetry Manager snapshot read was refused (401/403), so host vitals, per-zone traffic, alerts, waiting-on-Dave and schedule health were not read.";
  }
  return "The Telemetry Manager snapshot source did not answer, so host vitals, per-zone traffic, alerts, waiting-on-Dave and schedule health were not read.";
}

import "server-only";

import { selectRowsStrict, type SelectResult } from "@/lib/supabase";

/**
 * The Telemetry Manager (TM) snapshot on the admin Machine tab (#1648).
 *
 * #1647 made the snapshot readable from two live places with one contract
 * (`bin/lib/telemetry-snapshot.mjs` in the ops tree):
 *
 *  - the loop API's `/telemetry` payload carries `telemetry_manager` (and `/telemetry-manager` answers
 *    the same object directly), read live from the host's state files;
 *  - the console Worker's live path is the singleton row `id=1` in
 *    `public.admin_telemetry_snapshot` (service role), published by `bin/telemetry-publish.mjs`.
 *
 * This module parses both into the same typed snapshot. The one rule it must never break: **an absent
 * field is `null` (rendered "not recorded"), never `0`; a measured zero stays `0`, and an absent
 * `alerts` block (`null`) is a different fact from a measured empty `alerts: []`.**
 */

export const TELEMETRY_SNAPSHOT_TABLE = "admin_telemetry_snapshot";
export const NOT_RECORDED = "not recorded";
export const NOT_REPORTED = "not reported";

export interface TelemetryVitals {
  at: string | null;
  memTotalMb: number | null;
  memAvailMb: number | null;
  memUsedMb: number | null;
  load1: number | null;
  oomKills: number | null;
  diskFreeGb: number | null;
}

export interface TelemetryZone {
  name: string;
  tag: string | null;
  requests: number | null;
  bytes: number | null;
  ok: boolean | null;
  status: number | null;
  errors: string | null;
}

export interface TelemetryAlert {
  key: string | null;
  message: string | null;
}

export interface TelemetryLastTurn {
  at: string | null;
  kind: string | null;
  error: string | null;
}

export interface TelemetryScheduleSource {
  sessionId: string | null;
  title: string | null;
  schedules: number | null;
  healthy: boolean | null;
  kind: string | null;
  detail: string | null;
  provider: string | null;
  lastDelivery: string | null;
  awaiting: boolean | null;
  lastTurn: TelemetryLastTurn | null;
}

export interface TelemetryScheduleHealth {
  at: string | null;
  targets: number | null;
  unhealthy: number | null;
  sources: TelemetryScheduleSource[] | null;
}

export interface TelemetrySourceFreshness {
  at: string | null;
  ageHours: number | null;
  fresh: boolean | null;
  stale: boolean | null;
  missing: boolean | null;
}

export interface TelemetryTrafficMeta {
  ok: boolean | null;
  at: string | null;
  error: string | null;
}

export interface TelemetryMainRun {
  repo: string | null;
  conclusion: string | null;
  createdAt: string | null;
  headSha: string | null;
  status: string | null;
  url: string | null;
}

export interface TelemetryManagerSnapshot {
  generatedAt: string | null;
  at: string | null;
  vitals: TelemetryVitals;
  zones: TelemetryZone[] | null;
  alerts: TelemetryAlert[] | null;
  waitingOnDave: number | null;
  sessions_waiting_approval: number | null;
  scheduleHealth: TelemetryScheduleHealth | null;
  traffic: TelemetryTrafficMeta | null;
  sources: Record<string, TelemetrySourceFreshness> | null;
  main: TelemetryMainRun | null;
}

export type TelemetryManagerReadState =
  | "ok"
  | "not_configured"
  | "no_service_key"
  | "forbidden"
  | "unreachable"
  | "missing_table"
  | "not_published"
  | "not_recorded";

export interface TelemetryManagerRead {
  state: TelemetryManagerReadState;
  source: "loop_api" | "supabase" | null;
  asOf: string | null;
  snapshot: TelemetryManagerSnapshot | null;
  /** HTTP status when PostgREST answered with a failure, for the banner. */
  status?: number;
}

export function numberOrNull(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  return Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : null;
}

function errorTextOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() === "" ? null : value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function objectOrNull(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function normalizeVitals(value: unknown): TelemetryVitals {
  const src = objectOrNull(value) ?? {};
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

function normalizeZone(value: unknown): TelemetryZone | null {
  const src = objectOrNull(value);
  if (!src) return null;
  const name = textOrNull(src.name);
  if (!name) return null;
  return {
    name,
    tag: textOrNull(src.tag),
    requests: numberOrNull(src.requests),
    bytes: numberOrNull(src.bytes),
    ok: booleanOrNull(src.ok),
    status: numberOrNull(src.status),
    errors: errorTextOrNull(src.errors),
  };
}

function normalizeAlerts(value: unknown): TelemetryAlert[] | null {
  // null/absent is "not recorded"; an explicit array (including []) is a measurement.
  if (!Array.isArray(value)) return null;
  const out: TelemetryAlert[] = [];
  for (const entry of value) {
    const src = objectOrNull(entry);
    if (!src) continue;
    out.push({ key: textOrNull(src.key), message: textOrNull(src.message) });
  }
  return out;
}

function normalizeScheduleSource(value: unknown): TelemetryScheduleSource | null {
  const src = objectOrNull(value);
  if (!src) return null;
  const turn = objectOrNull(src.lastTurn);
  return {
    sessionId: textOrNull(src.sessionId),
    title: textOrNull(src.title),
    schedules: numberOrNull(src.schedules),
    healthy: booleanOrNull(src.healthy),
    kind: textOrNull(src.kind),
    detail: textOrNull(src.detail),
    provider: textOrNull(src.provider),
    lastDelivery: isoOrNull(src.lastDelivery),
    awaiting: booleanOrNull(src.awaiting),
    lastTurn: turn
      ? {
          at: isoOrNull(turn.at),
          kind: textOrNull(turn.kind),
          error: textOrNull(turn.error),
        }
      : null,
  };
}

function normalizeScheduleHealth(value: unknown): TelemetryScheduleHealth | null {
  const src = objectOrNull(value);
  if (!src) return null;
  const sources = Array.isArray(src.sources)
    ? src.sources.map(normalizeScheduleSource).filter((entry): entry is TelemetryScheduleSource => entry !== null)
    : null;
  return {
    at: isoOrNull(src.at),
    targets: numberOrNull(src.targets),
    unhealthy: numberOrNull(src.unhealthy),
    sources,
  };
}

function normalizeFreshness(value: unknown): Record<string, TelemetrySourceFreshness> | null {
  const src = objectOrNull(value);
  if (!src) return null;
  const out: Record<string, TelemetrySourceFreshness> = {};
  for (const [name, raw] of Object.entries(src)) {
    const entry = objectOrNull(raw) ?? {};
    out[name] = {
      at: isoOrNull(entry.at),
      ageHours: numberOrNull(entry.ageHours),
      fresh: booleanOrNull(entry.fresh),
      stale: booleanOrNull(entry.stale),
      missing: booleanOrNull(entry.missing),
    };
  }
  return out;
}

function normalizeTrafficMeta(value: unknown): TelemetryTrafficMeta | null {
  const src = objectOrNull(value);
  if (!src) return null;
  return {
    ok: booleanOrNull(src.ok),
    at: isoOrNull(src.at),
    error: textOrNull(src.error),
  };
}

function normalizeMain(value: unknown): TelemetryMainRun | null {
  const src = objectOrNull(value);
  if (!src) return null;
  return {
    repo: textOrNull(src.repo),
    conclusion: textOrNull(src.conclusion),
    createdAt: isoOrNull(src.createdAt),
    headSha: textOrNull(src.headSha),
    status: textOrNull(src.status),
    url: textOrNull(src.url),
  };
}

/**
 * Parse one TM snapshot (the #1647 normalised contract). Also accepts the #1614 draft nesting
 * (`metrics.vitals`, `metrics.traffic`, `metrics.humanQueue`) so an older payload cannot become zeros.
 * Returns null only when the value is not an object at all.
 */
export function parseTelemetryManagerSnapshot(raw: unknown): TelemetryManagerSnapshot | null {
  const src = objectOrNull(raw);
  if (!src) return null;
  const metrics = objectOrNull(src.metrics) ?? src;
  const traffic = objectOrNull(metrics.traffic);
  const humanQueue = objectOrNull(metrics.humanQueue);
  const rawZones = Array.isArray(src.zones)
    ? src.zones
    : traffic && Array.isArray(traffic.zones)
      ? traffic.zones
      : null;
  const zones = rawZones === null
    ? null
    : rawZones.map(normalizeZone).filter((zone): zone is TelemetryZone => zone !== null);
  return {
    generatedAt: isoOrNull(src.generated_at),
    at: isoOrNull(src.at),
    vitals: normalizeVitals(metrics.vitals),
    zones,
    alerts: normalizeAlerts(src.alerts),
    waitingOnDave: numberOrNull(src.waitingOnDave) ?? numberOrNull(humanQueue?.waitingOnDave),
    sessions_waiting_approval: numberOrNull(src.sessions_waiting_approval) ?? numberOrNull(metrics.sessions_waiting_approval),
    scheduleHealth: normalizeScheduleHealth(src.scheduleHealth ?? src.schedule_health),
    traffic: normalizeTrafficMeta(traffic),
    sources: normalizeFreshness(src.sources),
    main: normalizeMain(src.main ?? metrics.main),
  };
}

export function telemetryManagerSourceLine(read: TelemetryManagerRead): string {
  if (read.source === "loop_api") return "loop API /telemetry · telemetry_manager";
  return "Supabase · public.admin_telemetry_snapshot";
}

/** The sentences the absence banner prints. Never a zero, never an empty healthy list. */
export function telemetryManagerAbsence(read: TelemetryManagerRead): { source: string; what: string } {
  const panels =
    "The host vitals, per-zone 24h traffic, alerts, waiting-on-Dave and schedule-health panels would be filled from it.";
  switch (read.state) {
    case "not_configured":
      return {
        source: "Telemetry Manager · telemetry_manager snapshot",
        what: `Neither the loop API telemetry_manager block nor Supabase is configured on this deployment, so the snapshot was not read. ${panels}`,
      };
    case "no_service_key":
      return {
        source: "Telemetry Manager · public.admin_telemetry_snapshot",
        what: `The console needs a Supabase service key to read public.admin_telemetry_snapshot. ${panels}`,
      };
    case "missing_table":
      return {
        source: "Telemetry Manager · public.admin_telemetry_snapshot",
        what: `PostgREST answered 404 for public.admin_telemetry_snapshot — the table has not been created yet (SQL proposal docs/proposals/admin-telemetry-snapshot.sql). ${panels}`,
      };
    case "not_published":
      return {
        source: "Telemetry Manager · public.admin_telemetry_snapshot",
        what: `public.admin_telemetry_snapshot has no row id=1 yet — the scheduled Telemetry Manager publish has not run. ${panels}`,
      };
    case "forbidden":
      return {
        source: "Telemetry Manager · public.admin_telemetry_snapshot",
        what: `PostgREST refused the service-role read of public.admin_telemetry_snapshot (401/403). ${panels}`,
      };
    case "not_recorded":
      return {
        source: "Telemetry Manager · public.admin_telemetry_snapshot",
        what: `The snapshot row exists but carries no readable snapshot object, so nothing was recorded for the Telemetry Manager panels. ${panels}`,
      };
    case "unreachable":
      return {
        source: "Telemetry Manager · telemetry_manager snapshot",
        what: `The live snapshot read did not answer, so nothing was recorded for the Telemetry Manager panels. ${panels}`,
      };
    case "ok":
      return { source: "Telemetry Manager", what: "" };
  }
}

export type TelemetrySnapshotRow = {
  generated_at?: unknown;
  updated_at?: unknown;
  snapshot?: unknown;
};

/**
 * Choose the live path: a loop API `telemetry_manager` block when the loop API answered with one,
 * otherwise the console Worker's Supabase singleton row. Absent is a named state, never an empty object.
 */
export async function readTelemetryManagerSnapshot({
  loopSnapshot = null,
  selectRows = selectRowsStrict,
}: {
  loopSnapshot?: TelemetryManagerSnapshot | null;
  selectRows?: (table: string, query: string) => Promise<SelectResult<TelemetrySnapshotRow>>;
} = {}): Promise<TelemetryManagerRead> {
  if (loopSnapshot) {
    return {
      state: "ok",
      source: "loop_api",
      asOf: loopSnapshot.at ?? loopSnapshot.generatedAt,
      snapshot: loopSnapshot,
    };
  }

  const result = await selectRows(
    TELEMETRY_SNAPSHOT_TABLE,
    "id=eq.1&select=generated_at,updated_at,snapshot&limit=1",
  );
  if (!result.ok) {
    if (result.reason === "unreachable" && result.status === 404) {
      return { state: "missing_table", source: "supabase", asOf: null, snapshot: null, status: 404 };
    }
    return { state: result.reason, source: "supabase", asOf: null, snapshot: null, status: result.status };
  }
  const row = result.rows[0];
  if (!row) return { state: "not_published", source: "supabase", asOf: null, snapshot: null };
  const snapshot = parseTelemetryManagerSnapshot(row.snapshot);
  if (!snapshot) return { state: "not_recorded", source: "supabase", asOf: null, snapshot: null };
  return {
    state: "ok",
    source: "supabase",
    asOf: isoOrNull(row.updated_at) ?? snapshot.generatedAt ?? snapshot.at,
    snapshot,
  };
}

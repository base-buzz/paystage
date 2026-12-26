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

export interface TelemetryManagerRouteModel {
  provider: string | null;
  model: string | null;
  keyEnv: string | null;
}

export interface TelemetryManagerRoutingRole {
  role: string;
  models: TelemetryManagerRouteModel[];
}

/** Per-role routing preferences cached from `loop.model_routing_config` (Section B, 2026-12-19). */
export interface TelemetryManagerModelRouting {
  syncedAt: string | null;
  roles: TelemetryManagerRoutingRole[] | null;
}

export interface TelemetryManagerScorecardLane {
  role: string;
  provider: string;
  model: string;
  started: number | null;
  merged: number | null;
  firstPassMerged: number | null;
  ciBounced: number | null;
  parked: number | null;
  avgSteps: number | null;
  avgWallMin: number | null;
  failuresInfra: number | null;
  failuresCapability: number | null;
  failuresUnknown: number | null;
  stepLatencyMsMedian: number | null;
  stallRate: number | null;
  tokensUncachedIn: number | null;
  tokensCachedIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  costPricedLanes: number | null;
  costUnpricedLanes: number | null;
  costPricedMerged: number | null;
  costPerMergedLaneUsd: number | null;
}

export interface TelemetryManagerScorecardKey {
  keyEnv: string;
  account: string | null;
  provider: string | null;
  model: string | null;
  probes: number | null;
  healthy: number | null;
  healthyPct24h: number | null;
  cooldowns24h: number | null;
  mergedRowsPerKey24h: number | null;
}

/** The TM v2 model scorecard (Section B, 2026-12-19; per-window #1718): per-route performance, absent = null. */
export interface TelemetryManagerModelScorecard {
  at: string | null;
  windowHours: number | null;
  lanes: TelemetryManagerScorecardLane[] | null;
  keys: TelemetryManagerScorecardKey[] | null;
}

export interface TelemetryManagerRouteChoice {
  role: string;
  hold: boolean;
  reason: string | null;
  account: string | null;
  free: boolean | null;
  provider: string | null;
  model: string | null;
  modelRoute: string | null;
  keyEnv: string | null;
}

export interface TelemetryManagerRouterEndpoint {
  name: string;
  provider: string | null;
  model: string | null;
  keyEnv: string | null;
  state: string | null;
  cooling: boolean | null;
  cooldownUntil: string | null;
  usable: boolean | null;
  lastProbeAt: string | null;
  latencyMs: number | null;
  lastError: string | null;
  laneOnly: boolean | null;
}

export interface TelemetryManagerPoolCounts {
  live: number | null;
  cooling: number | null;
  removed: number | null;
  candidates: number | null;
}

export interface TelemetryManagerPoolRow {
  category: string;
  kind: string | null;
  name: string;
  provider: string | null;
  model: string | null;
  keyEnv: string | null;
  state: string | null;
  cooling: boolean | null;
  cooldownUntil: string | null;
  date: string | null;
  limitsLine: string | null;
}

export interface TelemetryManagerPoolScan {
  at: string | null;
  added: string[] | null;
  removed: string[] | null;
}

/** #1965: model pool live/cooling/removed/candidates with the last scan date and a limits line per row. */
export interface TelemetryManagerPool {
  at: string | null;
  counts: TelemetryManagerPoolCounts | null;
  rows: TelemetryManagerPoolRow[] | null;
  scan: TelemetryManagerPoolScan | null;
}

/** The live routing model (2026-12-19): what each role chooses now, plus the endpoints and the free pool. */
export interface TelemetryManagerRouterModel {
  at: string | null;
  error: string | null;
  chosen: TelemetryManagerRouteChoice[] | null;
  accounts: TelemetryManagerRouterEndpoint[] | null;
  freePool: TelemetryManagerRouterEndpoint[] | null;
  pool: TelemetryManagerPool | null;
}

export interface TelemetryManagerEndpointProbe {
  at: string | null;
  account: string | null;
  provider: string | null;
  model: string | null;
  status: number | null;
  ms: number | null;
  billingReason: string | null;
}

/** The latest live endpoint probe (Section B, 2026-12-19): one cheap call per configured (provider, model). */
export interface TelemetryManagerModelEndpoints {
  at: string | null;
  targets: number | null;
  results: TelemetryManagerEndpointProbe[] | null;
}

export interface TelemetryManagerLoopMirror {
  at: string | null;
  source: string | null;
  rows: number | null;
  states: Record<string, number> | null;
}

/**
 * One Telemetry Manager source's freshness (`latest.json.sources.<name>` from `bin/lib/telemetry.mjs`
 * freshness()): its last timestamp and whether it answered fresh, is stale or was missing entirely.
 * Every field is `null` when the source entry did not record it — a missing source has `at: null`, and an
 * unparseable age is null, never 0.
 */
export interface TelemetryManagerSourceFreshness {
  name: string;
  at: string | null;
  ageHours: number | null;
  fresh: boolean | null;
  stale: boolean | null;
  missing: boolean | null;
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
  /** Per-source freshness; null when the sources block was not recorded, `[]` when it was recorded empty. */
  sources: TelemetryManagerSourceFreshness[] | null;
  /** The loop mirror (loop.items grouped by state) the host TM reads when the Worker cannot reach the loop API. */
  loop: TelemetryManagerLoopMirror | null;
  /** Model Router v2 / TM v2 scorecard / endpoint probe (Section B, 2026-12-19); null when not recorded. */
  routerModel: TelemetryManagerRouterModel | null;
  modelRouting: TelemetryManagerModelRouting | null;
  modelScorecard: TelemetryManagerModelScorecard | null;
  /** One scorecard per window key (`24h`/`7d`/`30d`); null when the snapshot predates #1718. */
  modelScorecards: Record<string, TelemetryManagerModelScorecard | null> | null;
  modelEndpoints: TelemetryManagerModelEndpoints | null;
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

function parsePool(value: unknown): TelemetryManagerPool | null {
  const src = asRecord(value);
  if (!src) return null;
  const rawCounts = asRecord(src.counts);
  const counts: TelemetryManagerPoolCounts | null = rawCounts
    ? {
        live: numberOrNull(rawCounts.live),
        cooling: numberOrNull(rawCounts.cooling),
        removed: numberOrNull(rawCounts.removed),
        candidates: numberOrNull(rawCounts.candidates),
      }
    : null;
  let rows: TelemetryManagerPoolRow[] | null = null;
  if (Array.isArray(src.rows)) {
    rows = [];
    for (const entry of src.rows) {
      const row = asRecord(entry);
      if (!row) continue;
      const name = textOrNull(row.name) ?? "not recorded";
      rows.push({
        category: textOrNull(row.category) ?? "unknown",
        kind: textOrNull(row.kind),
        name,
        provider: textOrNull(row.provider),
        model: textOrNull(row.model),
        keyEnv: textOrNull(row.keyEnv),
        state: textOrNull(row.state),
        cooling: booleanOrNull(row.cooling),
        cooldownUntil: isoOrNull(row.cooldownUntil),
        date: isoOrNull(row.date),
        limitsLine: textOrNull(row.limitsLine),
      });
    }
  }
  const rawScan = asRecord(src.scan);
  const scan: TelemetryManagerPoolScan | null = rawScan
    ? {
        at: isoOrNull(rawScan.at),
        added: Array.isArray(rawScan.added) ? rawScan.added.filter((x): x is string => typeof x === "string") : null,
        removed: Array.isArray(rawScan.removed) ? rawScan.removed.filter((x): x is string => typeof x === "string") : null,
      }
    : null;
  return { at: isoOrNull(src.at), counts, rows, scan };
}

function parseRouterModel(value: unknown): TelemetryManagerRouterModel | null {
  const src = asRecord(value);
  if (!src) return null;
  let chosen: TelemetryManagerRouteChoice[] | null = null;
  const rawChosen = asRecord(src.chosen);
  if (rawChosen) {
    chosen = [];
    for (const [role, entry] of Object.entries(rawChosen)) {
      const row = asRecord(entry);
      if (!row) {
        chosen.push({ role, hold: true, reason: "not recorded", account: null, free: null, provider: null, model: null, modelRoute: null, keyEnv: null });
        continue;
      }
      chosen.push({
        role,
        hold: row.hold === true,
        reason: textOrNull(row.reason),
        account: textOrNull(row.account),
        free: booleanOrNull(row.free),
        provider: textOrNull(row.provider),
        model: textOrNull(row.model),
        modelRoute: textOrNull(row.modelRoute),
        keyEnv: textOrNull(row.keyEnv),
      });
    }
  }
  const parseEndpoints = (value: unknown, free: boolean): TelemetryManagerRouterEndpoint[] | null => {
    if (!Array.isArray(value)) return null;
    const rows: TelemetryManagerRouterEndpoint[] = [];
    for (const entry of value) {
      const row = asRecord(entry);
      if (!row) continue;
      const name = textOrNull(row.name);
      if (!name) continue;
      rows.push({
        name,
        provider: textOrNull(row.provider),
        model: textOrNull(row.model),
        keyEnv: textOrNull(row.keyEnv),
        state: textOrNull(row.state),
        cooling: booleanOrNull(row.cooling),
        cooldownUntil: isoOrNull(row.cooldownUntil),
        usable: free ? booleanOrNull(row.usable) : null,
        lastProbeAt: isoOrNull(row.lastProbeAt),
        latencyMs: numberOrNull(row.latencyMs),
        lastError: textOrNull(row.lastError),
        laneOnly: booleanOrNull(row.laneOnly),
      });
    }
    return rows;
  };
  return {
    at: isoOrNull(src.at),
    error: textOrNull(src.error),
    chosen,
    accounts: parseEndpoints(src.accounts, false),
    freePool: parseEndpoints(src.freePool, true),
    pool: parsePool(src.pool),
  };
}

function parseModelRouting(value: unknown): TelemetryManagerModelRouting | null {
  const src = asRecord(value);
  if (!src) return null;
  const rawRoles = asRecord(src.roles);
  const roles: TelemetryManagerRoutingRole[] = [];
  if (rawRoles) {
    for (const [role, models] of Object.entries(rawRoles)) {
      if (!Array.isArray(models)) continue;
      const list: TelemetryManagerRouteModel[] = [];
      for (const entry of models) {
        const row = asRecord(entry);
        if (!row) continue;
        const provider = textOrNull(row.provider);
        const model = textOrNull(row.model);
        if (!provider && !model) continue;
        list.push({ provider, model, keyEnv: textOrNull(row.key_env ?? row.keyEnv) });
      }
      roles.push({ role, models: list });
    }
  }
  roles.sort((a, b) => a.role.localeCompare(b.role));
  return { syncedAt: isoOrNull(src.synced_at ?? src.syncedAt), roles: rawRoles ? roles : null };
}

function parseModelScorecard(value: unknown): TelemetryManagerModelScorecard | null {
  const src = asRecord(value);
  if (!src) return null;
  let lanes: TelemetryManagerScorecardLane[] | null = null;
  if (Array.isArray(src.lanes)) {
    lanes = [];
    for (const entry of src.lanes) {
      const row = asRecord(entry);
      if (!row) continue;
      const provider = textOrNull(row.provider);
      const model = textOrNull(row.model);
      if (!provider || !model) continue;
      const failures = asRecord(row.failures);
      lanes.push({
        role: textOrNull(row.role) ?? "lane",
        provider,
        model,
        started: numberOrNull(row.started),
        merged: numberOrNull(row.merged),
        firstPassMerged: numberOrNull(row.first_pass_merged ?? row.firstPassMerged),
        ciBounced: numberOrNull(row.ci_bounced ?? row.ciBounced),
        parked: numberOrNull(row.parked),
        avgSteps: numberOrNull(row.avg_steps ?? row.avgSteps),
        avgWallMin: numberOrNull(row.avg_wall_min ?? row.avgWallMin),
        failuresInfra: numberOrNull(failures?.infra),
        failuresCapability: numberOrNull(failures?.capability),
        failuresUnknown: numberOrNull(failures?.unknown),
        stepLatencyMsMedian: numberOrNull(row.step_latency_ms_median ?? row.stepLatencyMsMedian),
        stallRate: numberOrNull(row.stall_rate ?? row.stallRate),
        tokensUncachedIn: numberOrNull(row.tokens_uncached_in ?? row.tokensUncachedIn),
        tokensCachedIn: numberOrNull(row.tokens_cached_in ?? row.tokensCachedIn),
        tokensOut: numberOrNull(row.tokens_out ?? row.tokensOut),
        costUsd: numberOrNull(row.cost_usd ?? row.costUsd),
        costPricedLanes: numberOrNull(row.cost_priced_lanes ?? row.costPricedLanes),
        costUnpricedLanes: numberOrNull(row.cost_unpriced_lanes ?? row.costUnpricedLanes),
        costPricedMerged: numberOrNull(row.cost_priced_merged ?? row.costPricedMerged),
        costPerMergedLaneUsd: numberOrNull(row.cost_per_merged_lane_usd ?? row.costPerMergedLaneUsd),
      });
    }
  }
  let keys: TelemetryManagerScorecardKey[] | null = null;
  if (Array.isArray(src.keys)) {
    keys = [];
    for (const entry of src.keys) {
      const row = asRecord(entry);
      if (!row) continue;
      const keyEnv = textOrNull(row.key_env ?? row.keyEnv);
      if (!keyEnv) continue;
      keys.push({
        keyEnv,
        account: textOrNull(row.account),
        provider: textOrNull(row.provider),
        model: textOrNull(row.model),
        probes: numberOrNull(row.probes),
        healthy: numberOrNull(row.healthy),
        healthyPct24h: numberOrNull(row.healthy_pct_24h ?? row.healthyPct24h),
        cooldowns24h: numberOrNull(row.cooldowns_24h ?? row.cooldowns24h),
        mergedRowsPerKey24h: numberOrNull(row.merged_rows_per_key_24h ?? row.mergedRowsPerKey24h),
      });
    }
  }
  return { at: isoOrNull(src.at), windowHours: numberOrNull(src.window_hours ?? src.windowHours), lanes, keys };
}

function parseModelScorecards(value: unknown): Record<string, TelemetryManagerModelScorecard | null> | null {
  const src = asRecord(value);
  if (!src) return null;
  const out: Record<string, TelemetryManagerModelScorecard | null> = {};
  for (const key of ["24h", "7d", "30d"]) out[key] = parseModelScorecard(src[key]);
  return out;
}

function parseModelEndpoints(value: unknown): TelemetryManagerModelEndpoints | null {
  const src = asRecord(value);
  if (!src) return null;
  let results: TelemetryManagerEndpointProbe[] | null = null;
  if (Array.isArray(src.results)) {
    results = [];
    for (const entry of src.results) {
      const row = asRecord(entry);
      if (!row) continue;
      results.push({
        at: isoOrNull(row.at),
        account: textOrNull(row.account),
        provider: textOrNull(row.provider),
        model: textOrNull(row.model),
        status: numberOrNull(row.status),
        ms: numberOrNull(row.ms),
        billingReason: textOrNull(row.billing_reason ?? row.billingReason),
      });
    }
  }
  return { at: isoOrNull(src.at), targets: numberOrNull(src.targets), results };
}

/**
 * Normalise either the #1647 snapshot or a raw `latest.json` payload. Absent fields become `null`; an absent
 * snapshot object itself returns `null` (the caller names the absence, it does not invent an empty snapshot).
 */
function parseLoopMirror(value: unknown): TelemetryManagerLoopMirror | null {
  const src = asRecord(value);
  if (!src) return null;
  const rawStates = asRecord(src.states);
  let states: Record<string, number> | null = null;
  if (rawStates) {
    states = {};
    for (const [key, count] of Object.entries(rawStates)) {
      const n = numberOrNull(count);
      if (n !== null) states[key] = Math.trunc(n);
    }
  }
  return { at: isoOrNull(src.at), source: textOrNull(src.source), rows: numberOrNull(src.rows), states };
}

/**
 * Per-source freshness. A source the block does not name is not invented; a named source keeps every
 * absent field null (a missing source's `at` stays null, its `missing` flag is what says why).
 */
function parseSources(value: unknown): TelemetryManagerSourceFreshness[] | null {
  const src = asRecord(value);
  if (!src) return null;
  const rows: TelemetryManagerSourceFreshness[] = [];
  for (const [name, entry] of Object.entries(src)) {
    const row = asRecord(entry);
    rows.push({
      name,
      at: isoOrNull(row?.at),
      ageHours: numberOrNull(row?.ageHours),
      fresh: booleanOrNull(row?.fresh),
      stale: booleanOrNull(row?.stale),
      missing: booleanOrNull(row?.missing),
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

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
  const modelScorecards = parseModelScorecards(record.modelScorecards ?? metrics?.modelScorecards);
  const modelScorecard =
    parseModelScorecard(record.modelScorecard ?? metrics?.modelScorecard)
    ?? modelScorecards?.["24h"]
    ?? null;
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
    sources: parseSources(record.sources),
    loop: parseLoopMirror(record.loop ?? metrics?.loop),
    routerModel: parseRouterModel(record.routerModel ?? metrics?.routerModel),
    modelRouting: parseModelRouting(record.modelRouting ?? metrics?.modelRouting),
    modelScorecard,
    modelScorecards,
    modelEndpoints: parseModelEndpoints(record.modelEndpoints ?? metrics?.modelEndpoints),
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

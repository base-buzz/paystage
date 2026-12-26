import { Fragment } from "react";

import { AdminTable, EnumChip, Figure, FigureGrid, Panel, TextCell } from "@/components/admin/tabs/parts";
import { formatInteger, formatNzt } from "@/lib/admin-format";
import type { OverviewWindow } from "@/lib/admin-overview";
import {
  TM_VITALS_FIELDS,
  type TelemetryManagerRead,
  type TelemetryManagerScheduleSource,
  type TelemetryManagerSourceFreshness,
} from "@/lib/admin-telemetry-manager";

/**
 * Telemetry Manager panels on the Machine tab (#1614): host vitals, the current alert set, per-zone 24h
 * traffic, waiting-on-Dave / stalled approvals, and schedule health. The snapshot is read live by
 * `readTelemetryManager()` (Supabase singleton or loop API `/telemetry-manager`).
 *
 * Missing is rendered as **"not recorded"**, never `0`; a measured zero stays `0` and is marked
 * `data-count-state="zero"`. Alerts distinguish an absent set (`null` → "not recorded") from a measured empty
 * set (`[]` → "no current alerts").
 */

type FigureState = "positive" | "zero" | "unknown";

function numericValue(value: number | null, format: (n: number) => string): { value: string; state: FigureState } {
  if (value === null) return { value: "not recorded", state: "unknown" };
  return { value: format(value), state: value === 0 ? "zero" : "positive" };
}

function formatMb(value: number): string {
  return `${formatInteger(value)} MB`;
}

function formatGb(value: number): string {
  return `${Number.isInteger(value) ? formatInteger(value) : value.toFixed(1)} GB`;
}

function formatLoad(value: number): string {
  return value.toFixed(2);
}

function healthLabel(source: TelemetryManagerScheduleSource): "healthy" | "unhealthy" | null {
  if (source.healthy === null) return null;
  return source.healthy ? "healthy" : "unhealthy";
}

/**
 * One source's state, from what the snapshot recorded: a missing source is `missing` even when its
 * freshness flags were not written; an existing source is `stale` or `fresh` only when the flag says so.
 * Null when the source's entry recorded neither a timestamp nor a flag.
 */
function sourceState(source: TelemetryManagerSourceFreshness): "fresh" | "stale" | "missing" | null {
  if (source.missing === true) return "missing";
  if (source.stale === true) return "stale";
  if (source.fresh === true) return "fresh";
  if (source.at === null) return "missing";
  return null;
}

function ageLabel(source: TelemetryManagerSourceFreshness): string {
  if (source.ageHours === null) return "not recorded";
  return `${source.ageHours.toFixed(1)}h`;
}

function countLabel(value: number | null): string {
  return value === null ? "not recorded" : formatInteger(value);
}

function numericLabel(value: number | null, suffix = ""): string {
  return value === null ? "not recorded" : `${formatInteger(value)}${suffix}`;
}

function decimalLabel(value: number | null, digits = 1): string {
  return value === null ? "not recorded" : `${value.toFixed(digits)}`;
}

function percentLabel(value: number | null): string {
  return value === null ? "not recorded" : `${value.toFixed(1)}%`;
}

function costLabel(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "not recorded";
  if (value === 0) return "$0";
  if (value < 0.01) return `$${value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
  return value < 1 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

function compactTokens(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(1).replace(/\.0$/, "")}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return String(value);
}

function tokenTripletLabel(uncached: number | null, cached: number | null, out: number | null): string {
  if (uncached === null || cached === null || out === null) return "not recorded";
  return `${compactTokens(uncached)} / ${compactTokens(cached)} / ${compactTokens(out)}`;
}

function tokenTripletTitle(uncached: number | null, cached: number | null, out: number | null): string | undefined {
  if (uncached === null || cached === null || out === null) return undefined;
  return `${formatInteger(uncached)} uncached in / ${formatInteger(cached)} cached in / ${formatInteger(out)} out`;
}

function tripletLabel(a: number | null, b: number | null, c: number | null): string {
  return `${countLabel(a)} / ${countLabel(b)} / ${countLabel(c)}`;
}

export function TelemetryManagerPanels({ telemetry, window = "24h" }: { telemetry: TelemetryManagerRead; window?: OverviewWindow }) {
  if (telemetry.state !== "ok") return null;
  const { snapshot: snap, source } = telemetry;
  const pathLabel = source === "supabase" ? "Supabase admin_telemetry_snapshot" : "loop API /telemetry-manager";

  const vitals = snap.vitals;
  const measuredVitals = TM_VITALS_FIELDS.filter((field) => vitals[field] !== null).length;
  const vitalsAsOf = vitals.at ?? snap.at;

  const memUsed = numericValue(vitals.memUsedMb, formatMb);
  const memAvail = numericValue(vitals.memAvailMb, formatMb);
  const memTotal = numericValue(vitals.memTotalMb, formatMb);
  const diskFree = numericValue(vitals.diskFreeGb, formatGb);
  const load = numericValue(vitals.load1, formatLoad);
  const oom = numericValue(vitals.oomKills, formatInteger);

  const zones = snap.zones;
  const measuredZones = zones ? zones.filter((zone) => zone.requests !== null).length : null;
  const trafficAsOf = snap.traffic?.at ?? snap.at;

  const alerts = snap.alerts;
  const sources = snap.sources;
  const daveValue = numericValue(snap.waitingOnDave, formatInteger);
  const approvalsValue = numericValue(snap.sessions_waiting_approval, formatInteger);

  const schedule = snap.scheduleHealth;
  const routerModel = snap.routerModel;
  const modelPool = routerModel?.pool ?? null;
  const routing = snap.modelRouting;
  const scorecard = snap.modelScorecards?.[window] ?? (window === "24h" ? snap.modelScorecard : null);
  const endpoints = snap.modelEndpoints;

  return (
    <>
      <Panel
        id="machine-tm-vitals"
        title="Host vitals"
        meaning="The Z440 host's current memory, free disk, load average and cumulative OOM kills."
        source={`Telemetry Manager · docs/state/telemetry/latest.json · ${pathLabel}`}
        meta={{
          asOf: vitalsAsOf,
          window: "current host vitals",
          n: measuredVitals > 0 ? measuredVitals : null,
          nLabel: "vitals fields measured",
        }}
        note="An absent vitals field is shown as not recorded, never 0; a measured zero (for example zero OOM kills) stays 0."
      >
        <FigureGrid>
          <Figure id="tm-mem-used" value={memUsed.value} state={memUsed.state} label="memory used" />
          <Figure id="tm-mem-avail" value={memAvail.value} state={memAvail.state} label="memory available" />
          <Figure id="tm-mem-total" value={memTotal.value} state={memTotal.state} label="memory total" />
          <Figure id="tm-disk-free" value={diskFree.value} state={diskFree.state} label="disk free" />
          <Figure id="tm-load" value={load.value} state={load.state} label="load average (1m)" />
          <Figure id="tm-oom" value={oom.value} state={oom.state} label="cumulative OOM kills" />
        </FigureGrid>
      </Panel>

      <Panel
        id="machine-tm-alerts"
        title="Current alerts"
        meaning="The alert set Telemetry Manager computed for main broken, the Dave queue, and stale or missing sources."
        source={`Telemetry Manager · docs/state/telemetry/latest.json · alerts + sources · ${pathLabel}`}
        meta={{
          asOf: snap.at,
          window: "current alert set",
          n: alerts === null ? null : alerts.length,
          nLabel: "alerts",
        }}
        note="An unrecorded alert set is not recorded; a recorded empty set is no current alerts (a measured zero). Each source below says whether it answered fresh, is stale or is missing; a missing source's age is not recorded."
      >
        {alerts === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            The current alert set was not recorded in this snapshot.
          </p>
        ) : alerts.length === 0 ? (
          <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
            No current alerts (measured zero).
          </p>
        ) : (
          <dl className="admin-dl admin-tm-dl" data-tm-alerts>
            {alerts.map((alert, index) => (
              <Fragment key={`${alert.key ?? "alert"}-${index}`}>
                <dt data-tm-alert={alert.key ?? ""}>
                  <span className="admin-chip" style={{ textTransform: "none" }}>
                    {alert.key ?? "not recorded"}
                  </span>
                </dt>
                <dd>{alert.message ?? "not recorded"}</dd>
              </Fragment>
            ))}
          </dl>
        )}
        {sources === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            Source freshness was not recorded in this snapshot.
          </p>
        ) : sources.length === 0 ? (
          <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
            No sources were recorded (measured zero).
          </p>
        ) : (
          <>
            <h3 className="admin-meta" style={{ margin: "12px 0 0", fontWeight: 600 }}>
              Sources
            </h3>
            <AdminTable head={["Source", "State", "As of", "Age"]} numeric={["Age"]}>
              {sources.map((source) => (
                <tr key={source.name} data-tm-source={source.name} data-source-state={sourceState(source) ?? "unknown"}>
                  <TextCell label="Source" value={source.name} mono />
                  <TextCell label="State" value={sourceState(source) ?? "not recorded"} />
                  <TextCell
                    label="As of"
                    value={source.at === null ? "not recorded" : formatNzt(source.at)}
                    title={source.at ?? undefined}
                  />
                  <TextCell label="Age" value={ageLabel(source)} num />
                </tr>
              ))}
            </AdminTable>
          </>
        )}
      </Panel>

      <Panel
        id="machine-tm-traffic"
        title="Per-zone 24h traffic"
        meaning="Requests and bytes over the last 24 hours for each of the seven Cloudflare zones."
        source={`Telemetry Manager · docs/state/telemetry/latest.json · metrics.traffic.zones · ${pathLabel}`}
        meta={{
          asOf: trafficAsOf,
          window: "24h",
          n: zones === null ? null : zones.length,
          nLabel: "zones listed",
        }}
        note={
          measuredZones !== null && zones !== null && measuredZones < zones.length
            ? `${zones.length - measuredZones} zone fetch(es) did not answer and are shown as not recorded, not as zero traffic.`
            : "A failed Cloudflare zone fetch is shown as not recorded, never as zero traffic."
        }
      >
        {zones === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            Per-zone traffic was not recorded in this snapshot.
          </p>
        ) : zones.length === 0 ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            No Cloudflare zones were recorded for this snapshot.
          </p>
        ) : (
          <AdminTable head={["Zone", "24h requests", "24h bytes"]} numeric={["24h requests", "24h bytes"]}>
            {zones.map((zone) => (
              <tr key={zone.name} data-tm-zone={zone.name}>
                <TextCell label="Zone" value={zone.name} mono />
                <TextCell
                  label="24h requests"
                  value={zone.requests === null ? "not recorded" : formatInteger(zone.requests)}
                  num
                />
                <TextCell
                  label="24h bytes"
                  value={zone.bytes === null ? "not recorded" : formatInteger(zone.bytes)}
                  num
                />
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="machine-tm-dave"
        title="Waiting on Dave"
        meaning="Rows in the human queue waiting on an operator gate, and sessions stalled waiting for an approval."
        source={`Telemetry Manager · docs/state/telemetry/latest.json · metrics.humanQueue.waitingOnDave · ${pathLabel}`}
        meta={{
          asOf: snap.at,
          window: "current queue",
          n: snap.waitingOnDave === null && snap.sessions_waiting_approval === null ? null : 1,
          nLabel: "human queue",
        }}
        note="A dave-queue alert fires above 15 rows waiting on Dave. Absent counts are not recorded, never 0."
      >
        <FigureGrid>
          <Figure id="tm-waiting-on-dave" value={daveValue.value} state={daveValue.state} label="rows waiting on Dave" />
          <Figure
            id="tm-approvals"
            value={approvalsValue.value}
            state={approvalsValue.state}
            label="sessions waiting for an approval"
          />
        </FigureGrid>
      </Panel>

      <Panel
        id="machine-tm-schedule"
        wide
        title="Schedule health"
        meaning="Scheduled session targets and whether each one's last turn was healthy (for example a dark session on a 402)."
        source={`Telemetry Manager · docs/state/schedule-health.json · ${pathLabel}`}
        meta={{
          asOf: schedule?.at ?? snap.at,
          window: "current schedule targets",
          n: schedule?.targets ?? null,
          nLabel: "targets",
        }}
        note="An absent schedule-health file is not recorded, not zero unhealthy targets; a target with no recorded health shows unknown."
      >
        {schedule === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            Schedule health was not recorded in this snapshot.
          </p>
        ) : (
          <>
            <FigureGrid>
              <Figure
                id="tm-schedule-unhealthy"
                value={
                  schedule.unhealthy === null ? "not recorded" : formatInteger(schedule.unhealthy)
                }
                state={schedule.unhealthy === null ? "unknown" : schedule.unhealthy === 0 ? "zero" : "positive"}
                label="unhealthy targets"
              />
              <Figure
                id="tm-schedule-targets"
                value={schedule.targets === null ? "not recorded" : formatInteger(schedule.targets)}
                state={schedule.targets === null ? "unknown" : schedule.targets === 0 ? "zero" : "positive"}
                label="total targets"
              />
            </FigureGrid>
            {schedule.sources === null ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                Schedule source rows were not recorded in this snapshot.
              </p>
            ) : schedule.sources.length === 0 ? (
              <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
                No schedule sources were recorded (measured zero).
              </p>
            ) : (
              <div className="admin-tm-sources" data-tm-schedule-sources>
                {schedule.sources.map((row, index) => (
                  <dl
                    key={`${row.sessionId ?? row.title ?? "schedule"}-${index}`}
                    className="admin-dl admin-tm-dl"
                    data-tm-schedule-source={row.sessionId ?? ""}
                  >
                    <dt>Target</dt>
                    <dd>{row.title ?? row.sessionId ?? "not recorded"}</dd>
                    <dt>Schedules</dt>
                    <dd>{row.schedules === null ? "not recorded" : formatInteger(row.schedules)}</dd>
                    <dt>Health</dt>
                    <dd>
                      <EnumChip kind="status" value={healthLabel(row)} />
                    </dd>
                    <dt>Kind</dt>
                    <dd>{row.kind ?? "not recorded"}</dd>
                    <dt>Provider</dt>
                    <dd>{row.provider ?? "not recorded"}</dd>
                    <dt>Detail</dt>
                    <dd>{row.detail ?? "not recorded"}</dd>
                  </dl>
                ))}
              </div>
            )}
          </>
        )}
      </Panel>

      <Panel
        id="machine-tm-model-router"
        title="Model router"
        meaning="What each role chooses now (from the Model Router's live state and the free pool), the endpoints behind it, and the per-role preference order."
        source={`Telemetry Manager · docs/state/model-routing-config.json · modelRouting · ${pathLabel}`}
        meta={{
          asOf: routing?.syncedAt ?? snap.at,
          window: "current routing preferences",
          n: routing?.roles?.length ?? null,
          nLabel: "roles",
        }}
        note="Only environment-variable names are stored, never a key value. CoS and review ignore preferences and stay on account-1. A free-pool endpoint (RunComputer) is used before any preference or account."
      >
        {routerModel === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            The live routing choice was not recorded in this snapshot.
          </p>
        ) : routerModel.error ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            The live routing choice could not be computed: {routerModel.error}
          </p>
        ) : (
          <>
            {routerModel.chosen === null ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                The per-role choice was not recorded.
              </p>
            ) : (
              <div className="admin-tm-sources" data-tm-router-chosen>
                {routerModel.chosen.map((choice) => (
                  <dl key={choice.role} className="admin-dl admin-tm-dl" data-tm-router-role={choice.role}>
                    <dt>Role</dt>
                    <dd>{choice.role}</dd>
                    <dt>Chosen now</dt>
                    <dd>
                      {choice.hold
                        ? `hold — ${choice.reason ?? "no usable route"}`
                        : `${choice.modelRoute ?? `${choice.provider ?? "?"}/${choice.model ?? "?"}`}${choice.account ? ` (${choice.account})` : ""}`}
                    </dd>
                  </dl>
                ))}
              </div>
            )}
            <AdminTable head={["Endpoint", "Model", "State", "Free pool", "Cooldown until"]}>
              {(routerModel.freePool ?? []).map((endpoint) => (
                <tr key={`free-${endpoint.name}`} data-tm-router-endpoint={`free:${endpoint.name}`}>
                  <TextCell label="Endpoint" value={endpoint.name} mono />
                  <TextCell label="Model" value={endpoint.model ?? "not recorded"} mono />
                  <TextCell label="State" value={endpoint.usable === true ? "usable" : endpoint.cooling ? "cooling" : endpoint.state ?? "not recorded"} />
                  <TextCell label="Free pool" value="yes" />
                  <TextCell label="Cooldown until" value={endpoint.cooldownUntil ?? "—"} />
                </tr>
              ))}
              {(routerModel.accounts ?? []).map((account) => (
                <tr key={`acct-${account.name}`} data-tm-router-endpoint={account.name}>
                  <TextCell label="Endpoint" value={account.name} mono />
                  <TextCell label="Model" value={account.model ?? "not recorded"} mono />
                  <TextCell label="State" value={account.cooling ? "cooling" : "usable"} />
                  <TextCell label="Free pool" value="no" />
                  <TextCell label="Cooldown until" value={account.cooldownUntil ?? "—"} />
                </tr>
              ))}
            </AdminTable>
          </>
        )}
        {routing === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            The routing preferences were not recorded in this snapshot.
          </p>
        ) : routing.roles === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            Role preferences were not recorded in this snapshot.
          </p>
        ) : routing.roles.length === 0 ? (
          <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
            No role preferences were recorded (measured zero); the Model Router falls back to roles in docs/state/model-router.json.
          </p>
        ) : (
          <div className="admin-tm-sources" data-tm-model-routing>
            {routing.roles.map((roleRow) => (
              <dl key={roleRow.role} className="admin-dl admin-tm-dl" data-tm-routing-role={roleRow.role}>
                <dt>Role</dt>
                <dd>{roleRow.role}</dd>
                <dt>Order</dt>
                <dd>
                  {roleRow.models.length === 0
                    ? "not recorded"
                    : roleRow.models
                        .map((m) => `${m.provider ?? "?"}/${m.model ?? "?"} (${m.keyEnv ?? "?"})`)
                        .join(" → ")}
                </dd>
              </dl>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        id="machine-tm-model-pool"
        wide
        title="Model pool status"
        meaning="The live model pool and discovered candidates: live, cooling, removed and candidate rows, each with its last probe/scan date and measured limits line."
        source={`Telemetry Manager · docs/state/model-pool.json + docs/state/free-pool.json · routerModel.pool · ${pathLabel}`}
        meta={{
          asOf: modelPool?.at ?? snap.at,
          window: "latest /v1/models scan",
          n: modelPool?.rows?.length ?? null,
          nLabel: "pool rows",
        }}
        note="A candidate is admitted only with measured limits (tools, context ladder, 429 shape). An absent limits line is not recorded, never 0; only key env names are stored, never a key value."
      >
        {modelPool === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            Model pool status was not recorded in this snapshot.
          </p>
        ) : modelPool.rows === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            Model pool rows were not recorded in this snapshot.
          </p>
        ) : modelPool.rows.length === 0 ? (
          <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
            No model pool rows were recorded (measured zero).
          </p>
        ) : (
          <AdminTable head={["Status", "Endpoint", "Model", "Kind", "As of", "Limits"]}>
            {modelPool.rows.map((row, index) => (
              <tr key={`${row.kind ?? "pool"}-${row.name}-${index}`} data-tm-pool-row={row.category} data-tm-pool-name={row.name}>
                <TextCell label="Status" value={row.category} />
                <TextCell label="Endpoint" value={row.name} mono />
                <TextCell label="Model" value={row.model ?? "not recorded"} mono />
                <TextCell label="Kind" value={row.kind ?? "not recorded"} />
                <TextCell label="As of" value={row.date === null ? "not recorded" : formatNzt(row.date)} title={row.date ?? undefined} />
                <TextCell label="Limits" value={row.limitsLine ?? "not recorded"} />
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="machine-tm-model-scorecard"
        wide
        title={`Model scorecard (${window})`}
        meaning={`Per (provider, model, role) lane performance for the selected ${window} window: started, merged, first-pass merges, bounces, parked, wall time, steps, failure split, stall rate, recorded usage tokens and cost per merged lane priced from the dated price book.`}
        source={`Telemetry Manager · docs/state/telemetry/model-scorecard-${window}.json · modelScorecards.${window} · ${pathLabel}`}
        meta={{
          asOf: scorecard?.at ?? snap.at,
          window: `${scorecard?.windowHours ?? "not recorded"}h`,
          n: scorecard?.lanes?.length ?? null,
          nLabel: "routes",
        }}
        note="The page window picker chooses 24h, 7d or 30d. An absent field is not recorded, never 0. Cost per merged lane is priced from recorded usage tokens × the dated price book over priced lanes; unpriced lanes are counted beside it."
      >
        {scorecard === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            The model scorecard was not recorded in this snapshot.
          </p>
        ) : (
          <>
            {scorecard.lanes === null ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                Route rows were not recorded in this snapshot.
              </p>
            ) : scorecard.lanes.length === 0 ? (
              <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
                No routes were scored in this window (measured zero).
              </p>
            ) : (
              <div data-tm-scorecard-table>
                <AdminTable
                  head={[
                    "Route",
                    "Started",
                    "Merged",
                    "Pass / bounce / park",
                    "Avg wall (min)",
                    "Avg steps",
                    "Failures infra / cap / unk",
                    "Step latency (ms)",
                    "Stall rate",
                    "Tokens in / cache / out",
                    "Cost (USD)",
                    "Cost / merged",
                    "Unpriced lanes",
                  ]}
                  numeric={["Started", "Merged", "Pass / bounce / park", "Avg wall (min)", "Avg steps", "Failures infra / cap / unk", "Step latency (ms)", "Stall rate", "Tokens in / cache / out", "Cost (USD)", "Cost / merged", "Unpriced lanes"]}
                >
                  {scorecard.lanes.map((lane, index) => (
                    <tr key={`${lane.role}-${lane.provider}-${lane.model}-${index}`} data-tm-scorecard-route={`${lane.provider}/${lane.model}`}>
                      <TextCell label="Route" value={`${lane.provider}/${lane.model}`} mono />
                      <TextCell label="Started" value={countLabel(lane.started)} num />
                      <TextCell label="Merged" value={countLabel(lane.merged)} num />
                      <TextCell label="Pass / bounce / park" value={tripletLabel(lane.firstPassMerged, lane.ciBounced, lane.parked)} num />
                      <TextCell label="Avg wall (min)" value={decimalLabel(lane.avgWallMin, 2)} num />
                      <TextCell label="Avg steps" value={decimalLabel(lane.avgSteps, 1)} num />
                      <TextCell label="Failures infra / cap / unk" value={tripletLabel(lane.failuresInfra, lane.failuresCapability, lane.failuresUnknown)} num />
                      <TextCell label="Step latency (ms)" value={countLabel(lane.stepLatencyMsMedian)} num />
                      <TextCell label="Stall rate" value={lane.stallRate === null ? "not recorded" : `${(lane.stallRate * 100).toFixed(1)}%`} num />
                      <TextCell label="Tokens in / cache / out" value={tokenTripletLabel(lane.tokensUncachedIn, lane.tokensCachedIn, lane.tokensOut)} title={tokenTripletTitle(lane.tokensUncachedIn, lane.tokensCachedIn, lane.tokensOut)} num />
                      <TextCell label="Cost (USD)" value={costLabel(lane.costUsd)} num />
                      <TextCell
                        label="Cost / merged"
                        value={costLabel(lane.costPerMergedLaneUsd)}
                        title={lane.costPerMergedLaneUsd === null ? undefined : `$${lane.costUsd ?? 0} priced spend ÷ ${lane.costPricedMerged ?? 0} priced merged lane(s)`}
                        num
                      />
                      <TextCell label="Unpriced lanes" value={countLabel(lane.costUnpricedLanes)} num />
                    </tr>
                  ))}
                </AdminTable>
              </div>
            )}
            {scorecard.keys === null ? null : scorecard.keys.length === 0 ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                No endpoint probes were recorded for the keys (measured zero).
              </p>
            ) : (
              <AdminTable
                head={["Key", "Account", `${window} healthy`, `Cooldowns ${window}`, `Merged rows ${window}`]}
                numeric={[`Cooldowns ${window}`, `Merged rows ${window}`]}
              >
                {scorecard.keys.map((key) => (
                  <tr key={key.keyEnv} data-tm-scorecard-key={key.keyEnv}>
                    <TextCell label="Key" value={key.keyEnv} mono />
                    <TextCell label="Account" value={key.account ?? "not recorded"} />
                    <TextCell label={`${window} healthy`} value={percentLabel(key.healthyPct24h)} num />
                    <TextCell label={`Cooldowns ${window}`} value={countLabel(key.cooldowns24h)} num />
                    <TextCell label={`Merged rows ${window}`} value={countLabel(key.mergedRowsPerKey24h)} num />
                  </tr>
                ))}
              </AdminTable>
            )}
          </>
        )}
      </Panel>

      <Panel
        id="machine-tm-model-endpoints"
        wide
        title="Endpoint probes"
        meaning="The latest live probe of each configured (provider, model): one cheap call, with HTTP status, latency and the provider's billing reason."
        source={`Telemetry Manager · docs/state/telemetry/model-endpoints.json · modelEndpoints · ${pathLabel}`}
        meta={{
          asOf: endpoints?.at ?? snap.at,
          window: "latest probe",
          n: endpoints?.targets ?? endpoints?.results?.length ?? null,
          nLabel: "targets",
        }}
        note="A 402/429 here is the account being at its limit or out of balance; 200 is the endpoint answering."
      >
        {endpoints === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            The endpoint probes were not recorded in this snapshot.
          </p>
        ) : endpoints.results === null ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            Endpoint probe results were not recorded in this snapshot.
          </p>
        ) : endpoints.results.length === 0 ? (
          <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
            No endpoint was probed yet (measured zero).
          </p>
        ) : (
          <AdminTable head={["Account", "Model", "HTTP", "Latency (ms)", "Billing reason", "Probed"]} numeric={["Latency (ms)"]}>
            {endpoints.results.map((probe, index) => (
              <tr key={`${probe.account ?? "probe"}-${probe.model ?? index}`} data-tm-endpoint={probe.account ?? ""}>
                <TextCell label="Account" value={probe.account ?? "not recorded"} mono />
                <TextCell label="Model" value={probe.model ?? "not recorded"} mono />
                <TextCell label="HTTP" value={probe.status === null ? "not recorded" : String(probe.status)} />
                <TextCell label="Latency (ms)" value={probe.ms === null ? "not recorded" : formatInteger(probe.ms)} num />
                <TextCell label="Billing reason" value={probe.billingReason ?? "—"} />
                <TextCell label="Probed" value={probe.at ?? "not recorded"} />
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>
    </>
  );
}


import { Fragment } from "react";

import { AdminTable, EnumChip, Figure, FigureGrid, Panel, TextCell } from "@/components/admin/tabs/parts";
import { formatInteger } from "@/lib/admin-format";
import {
  TM_VITALS_FIELDS,
  type TelemetryManagerRead,
  type TelemetryManagerScheduleSource,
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

export function TelemetryManagerPanels({ telemetry }: { telemetry: TelemetryManagerRead }) {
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
  const daveValue = numericValue(snap.waitingOnDave, formatInteger);
  const approvalsValue = numericValue(snap.sessions_waiting_approval, formatInteger);

  const schedule = snap.scheduleHealth;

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
        source={`Telemetry Manager · docs/state/telemetry/latest.json · alerts · ${pathLabel}`}
        meta={{
          asOf: snap.at,
          window: "current alert set",
          n: alerts === null ? null : alerts.length,
          nLabel: "alerts",
        }}
        note="An unrecorded alert set is not recorded; a recorded empty set is no current alerts (a measured zero)."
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
    </>
  );
}


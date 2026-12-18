import { AbsenceBanner, AdminTable, Cell, EnumChip, Figure, FigureGrid, Panel, PanelGrid, TextCell, clipCell } from "@/components/admin/tabs/parts";
import { formatInteger, formatNzt } from "@/lib/admin-format";
import { readMachine, type MachineData } from "@/lib/admin-machine";
import { adminFixtureMode, fixtureMachine } from "@/lib/admin-fixtures";
import { MergeHealthPanel } from "@/components/admin/tabs/MergeHealthPanel";
import {
  NOT_RECORDED,
  NOT_REPORTED,
  telemetryManagerAbsence,
  telemetryManagerSourceLine,
  type TelemetryManagerRead,
  type TelemetryManagerSnapshot,
} from "@/lib/admin-telemetry";

/**
 * `?tab=machine` — the build machine, not the product.
 *
 * No health score, no invented percentage. Each source is either the fact its probe returned or **one
 * banner naming the probe that is missing**; its cards are not drawn. A green CI conclusion is a run's
 * conclusion, not a deploy; the deploy panel says separately what sha this console build carries.
 */

const CI_WINDOW = "latest 10 workflow runs (not time-windowed)";

export interface MachineBanner {
  source: string;
  what: string;
}

export function machineBanners(data: MachineData): MachineBanner[] {
  const banners: MachineBanner[] = [];
  if (data.ci.state !== "ok") {
    banners.push({
      source: "GitHub Actions · workflow runs",
      what: `${data.ci.note}. Recent CI runs would be filled from it.`,
    });
  }
  if (data.canary.state === "unreachable") {
    banners.push({
      source: "npm registry · @paystage/mcp",
      what: "The npm registry did not answer, so no canary version was read. The canary version panel would be filled from it.",
    });
  }
  if (data.scheduler.state !== "ok") {
    banners.push({
      source: "Loop API · /telemetry",
      what:
        data.scheduler.state === "not_configured"
          ? "The loop API is not configured on this deployment (LOOP_API_URL / LOOP_API_TOKEN are unset). The newest hourly rollup and live-session count would be filled from it."
          : "The loop API did not answer. The newest hourly rollup and live-session count would be filled from it.",
    });
  }
  if (data.deploy.console === null) {
    banners.push({
      source: "Build stamp · build-info.generated.ts",
      what: `${data.deploy.absent ?? "This build carries no stamp"}. The deploy sha panel would be filled from it.`,
    });
  }
  if (data.telemetryManager.state !== "ok" || !data.telemetryManager.snapshot) {
    const absence = telemetryManagerAbsence(
      data.telemetryManager.state === "ok"
        ? { ...data.telemetryManager, state: "not_recorded" }
        : data.telemetryManager,
    );
    banners.push({ source: absence.source, what: absence.what });
  } else if (data.telemetryManager.snapshot.alerts === null) {
    banners.push({
      source: "Telemetry Manager · alerts",
      what: "The alerts block was not recorded in the snapshot — not recorded is not zero alerts. The current-alerts panel would be filled from it.",
    });
  }
  return banners;
}

function tmTime(iso: string | null): string {
  return iso ? formatNzt(iso) : NOT_RECORDED;
}

function tmCount(value: number | null): string {
  return value === null ? NOT_RECORDED : formatInteger(value);
}

function tmFigureState(value: number | null): "never" | "zero" | "positive" {
  if (value === null) return "never";
  return value === 0 ? "zero" : "positive";
}

function tmMb(value: number | null): string {
  return value === null ? NOT_RECORDED : `${formatInteger(value)} MB`;
}

function tmGb(value: number | null): string {
  return value === null ? NOT_RECORDED : `${value.toFixed(1)} GB`;
}

function tmLoad(value: number | null): string {
  if (value === null) return NOT_RECORDED;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function tmTrafficStatus(ok: boolean | null, status: number | null): string {
  if (ok === null && status === null) return NOT_RECORDED;
  if (ok === true) return status === null ? "ok" : `ok ${status}`;
  if (ok === false) return status === null ? "failed" : `failed ${status}`;
  return `status ${status}`;
}

function tmSourceState(entry: { fresh: boolean | null; stale: boolean | null; missing: boolean | null }): {
  key: string;
  label: string;
} {
  if (entry.missing === true) return { key: "missing", label: "missing" };
  if (entry.stale === true) return { key: "stale", label: "stale" };
  if (entry.fresh === true) return { key: "fresh", label: "fresh" };
  return { key: "not_recorded", label: NOT_RECORDED };
}

export function TelemetryManagerPanels({
  read,
}: {
  read: TelemetryManagerRead;
}) {
  const snapshot = read.snapshot;
  if (read.state !== "ok" || !snapshot) return null;
  return <TelemetryManagerSnapshotPanels snapshot={snapshot} source={telemetryManagerSourceLine(read)} />;
}

function TelemetryManagerSnapshotPanels({
  snapshot,
  source,
}: {
  snapshot: TelemetryManagerSnapshot;
  source: string;
}) {
  const vitals = snapshot.vitals;
  const traffic = snapshot.traffic;
  const schedule = snapshot.scheduleHealth;
  const alerts = snapshot.alerts;
  const sources = snapshot.sources;
  const sourceEntries = sources ? Object.entries(sources).sort(([a], [b]) => a.localeCompare(b)) : null;
  const scheduleSources = schedule?.sources ?? null;
  const alertsN = alerts === null ? null : alerts.length;
  const sourceN = sources === null ? null : Object.keys(sources).length;

  return (
    <>
      <Panel
        id="machine-tm-vitals"
        title="Host vitals"
        meaning="Memory, /work disk free, 1-minute load and OOM kills sampled on the host running the Telemetry Manager."
        source={source}
        meta={{ asOf: vitals.at, window: "latest sample", n: null }}
      >
        <div className="admin-figure-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
          <Figure
            id="tm-mem-used"
            value={tmMb(vitals.memUsedMb)}
            state={tmFigureState(vitals.memUsedMb)}
            label={`used · total ${tmMb(vitals.memTotalMb)} · available ${tmMb(vitals.memAvailMb)}`}
          />
          <Figure
            id="tm-disk-free"
            value={tmGb(vitals.diskFreeGb)}
            state={tmFigureState(vitals.diskFreeGb)}
            label="/work disk free"
          />
          <Figure
            id="tm-load1"
            value={tmLoad(vitals.load1)}
            state={tmFigureState(vitals.load1)}
            label="load average (1m)"
          />
          <Figure
            id="tm-oom-kills"
            value={tmCount(vitals.oomKills)}
            state={tmFigureState(vitals.oomKills)}
            label="OOM kills (cumulative)"
          />
        </div>
        <p className="admin-meta" data-tm-vitals-at style={{ margin: 0 }}>
          vitals sampled {tmTime(vitals.at)}
        </p>
      </Panel>

      <Panel
        id="machine-tm-traffic"
        title="Per-zone 24h traffic"
        meaning="Cloudflare requests and bytes for each property zone over the last 24 hours."
        source={`${source} · zones[]`}
        meta={{
          asOf: traffic?.at ?? snapshot.at,
          window: "24h",
          n: snapshot.zones === null ? null : snapshot.zones.length,
          nLabel: "zones",
        }}
        note={traffic?.error ? `traffic source error: ${traffic.error}` : undefined}
        wide
      >
        {snapshot.zones === null || snapshot.zones.length === 0 ? (
          <p className="admin-meta" data-tm-zones="not-recorded" style={{ margin: 0 }}>
            {NOT_RECORDED}
          </p>
        ) : (
          <AdminTable head={["Zone", "Requests 24h", "Bytes 24h", "Status", "Errors"]} numeric={["Requests 24h", "Bytes 24h"]}>
            {snapshot.zones.map((zone) => (
              <tr key={zone.name} data-zone={zone.name} data-zone-ok={zone.ok === null ? "unknown" : String(zone.ok)}>
                <TextCell label="Zone" value={zone.name} />
                <TextCell
                  label="Requests 24h"
                  value={zone.requests === null ? NOT_RECORDED : formatInteger(zone.requests)}
                  num
                />
                <TextCell label="Bytes 24h" value={zone.bytes === null ? NOT_RECORDED : formatInteger(zone.bytes)} num />
                <Cell label="Status">{tmTrafficStatus(zone.ok, zone.status)}</Cell>
                {zone.errors === null ? (
                  <Cell label="Errors">{NOT_REPORTED}</Cell>
                ) : (
                  <TextCell label="Errors" value={zone.errors} />
                )}
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="machine-tm-alerts"
        title="Current alerts"
        meaning="Alerts computed by the Telemetry Manager from the latest snapshot."
        source={`${source} · alerts[]`}
        meta={{ asOf: snapshot.at, window: "current", n: alertsN, nLabel: "alerts" }}
      >
        {alerts === null ? (
          <p className="admin-meta" data-tm-alerts="not-recorded" style={{ margin: 0 }}>
            {NOT_RECORDED}
          </p>
        ) : alerts.length === 0 ? (
          <p className="admin-meta" data-tm-alerts="empty" style={{ margin: 0 }}>
            no current alerts
          </p>
        ) : (
          <ul
            data-tm-alerts-list
            style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--admin-gap-2)" }}
          >
            {alerts.map((alert, index) => (
              <li
                key={`${alert.key ?? "unknown"}-${index}`}
                data-alert-key={alert.key ?? "unknown"}
                style={{ display: "grid", gap: 2, minWidth: 0 }}
              >
                <strong className="admin-label" style={{ margin: 0 }}>
                  {alert.key ?? NOT_RECORDED}
                </strong>
                <span className="admin-statement" style={{ margin: 0 }}>
                  {alert.message ?? NOT_RECORDED}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        id="machine-tm-waiting"
        title="Waiting on Dave"
        meaning="Rows waiting on an operator gate and sessions waiting for an unanswered approval."
        source={`${source} · waitingOnDave, sessions_waiting_approval`}
        meta={{ asOf: snapshot.at, window: "current", n: null }}
      >
        <div className="admin-figure-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          <Figure
            id="tm-waiting-on-dave"
            value={tmCount(snapshot.waitingOnDave)}
            state={tmFigureState(snapshot.waitingOnDave)}
            label="rows waiting on Dave"
          />
          <Figure
            id="tm-sessions-waiting-approval"
            value={tmCount(snapshot.sessions_waiting_approval)}
            state={tmFigureState(snapshot.sessions_waiting_approval)}
            label="sessions waiting for approval"
          />
        </div>
        <p className="admin-meta" data-tm-waiting-at style={{ margin: 0 }}>
          snapshot {tmTime(snapshot.at)}
        </p>
      </Panel>

      <Panel
        id="machine-tm-sources"
        title="Source freshness"
        meaning="Each Telemetry Manager source's last timestamp and whether it is fresh, stale or missing."
        source={`${source} · sources`}
        meta={{
          asOf: snapshot.at,
          window: "current",
          n: sourceN,
          nLabel: "sources",
        }}
        wide
      >
        {sourceEntries === null ? (
          <p className="admin-meta" data-tm-sources="not-recorded" style={{ margin: 0 }}>
            {NOT_RECORDED}
          </p>
        ) : sourceEntries.length === 0 ? (
          <p className="admin-meta" data-tm-sources="empty" style={{ margin: 0 }}>
            no sources recorded
          </p>
        ) : (
          <AdminTable head={["Source", "State", "As of", "Age"]} numeric={["Age"]}>
            {sourceEntries.map(([name, entry]) => {
              const state = tmSourceState(entry);
              return (
                <tr key={name} data-source={name} data-source-state={state.key}>
                  <TextCell label="Source" value={name} mono />
                  <Cell label="State">{state.label}</Cell>
                  <TextCell label="As of" value={tmTime(entry.at)} />
                  <TextCell
                    label="Age"
                    value={entry.ageHours === null ? NOT_RECORDED : `${entry.ageHours}h`}
                    num
                  />
                </tr>
              );
            })}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="machine-tm-schedule"
        title="Schedule health"
        meaning="Scheduled session targets, how many are unhealthy, and the last turn of each target."
        source={`${source} · scheduleHealth`}
        meta={{
          asOf: schedule?.at ?? null,
          window: "current",
          n: schedule?.targets ?? null,
          nLabel: "targets",
        }}
        wide
      >
        {schedule === null ? (
          <p className="admin-meta" data-tm-schedule="not-recorded" style={{ margin: 0 }}>
            {NOT_RECORDED}
          </p>
        ) : (
          <>
            <div className="admin-figure-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
              <Figure
                id="tm-schedule-unhealthy"
                value={tmCount(schedule.unhealthy)}
                state={tmFigureState(schedule.unhealthy)}
                label={`unhealthy targets of ${tmCount(schedule.targets)}`}
              />
              <Figure
                id="tm-schedule-targets"
                value={tmCount(schedule.targets)}
                state={tmFigureState(schedule.targets)}
                label="schedule targets"
              />
            </div>
            <p className="admin-meta" data-tm-schedule-summary style={{ margin: 0 }}>
              {tmCount(schedule.unhealthy)} of {tmCount(schedule.targets)} targets unhealthy · schedule health at{" "}
              {tmTime(schedule.at)}
            </p>
            {scheduleSources === null ? (
              <p className="admin-meta" data-tm-schedule-sources="not-recorded" style={{ margin: 0 }}>
                per-source schedule health: {NOT_RECORDED}
              </p>
            ) : scheduleSources.length === 0 ? (
              <p className="admin-meta" data-tm-schedule-sources="empty" style={{ margin: 0 }}>
                no schedule sources recorded
              </p>
            ) : (
              <>
                <AdminTable head={["Schedule", "Schedules", "Healthy", "Last turn"]} numeric={["Schedules"]}>
                  {scheduleSources.map((entry, index) => (
                    <tr
                      key={`${entry.sessionId ?? entry.title ?? "source"}-${index}`}
                      data-schedule-title={entry.title ?? "unknown"}
                    >
                      <TextCell label="Schedule" value={entry.title ?? NOT_RECORDED} />
                      <TextCell
                        label="Schedules"
                        value={entry.schedules === null ? NOT_RECORDED : formatInteger(entry.schedules)}
                        num
                      />
                      <Cell label="Healthy">
                        {entry.healthy === null ? NOT_RECORDED : entry.healthy ? "healthy" : "unhealthy"}
                      </Cell>
                      <TextCell label="Last turn" value={entry.lastTurn?.kind ?? NOT_RECORDED} />
                    </tr>
                  ))}
                </AdminTable>
                {scheduleSources.some((entry) => entry.lastTurn?.error) && (
                  <div data-tm-schedule-errors style={{ display: "grid", gap: "var(--admin-gap-2)" }}>
                    {scheduleSources
                      .filter((entry) => entry.lastTurn?.error)
                      .map((entry, index) => {
                        const clipped = clipCell(entry.lastTurn!.error!, 200);
                        return (
                          <p
                            key={`${entry.sessionId ?? entry.title ?? "error"}-${index}`}
                            className="admin-statement"
                            data-schedule-error={entry.title ?? "unknown"}
                            title={clipped.full}
                            style={{ margin: 0, color: "var(--muted)", overflowWrap: "anywhere" }}
                          >
                            <strong>{entry.title ?? "schedule"}</strong> last error
                            <br />
                            {clipped.text}
                          </p>
                        );
                      })}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </Panel>
    </>
  );
}

export function MachineView({ data }: { data: MachineData }) {
  const { ci, deploy, canary, scheduler, mergeHealth, oldestClaim } = data;
  const banners = machineBanners(data);

  return (
    <>
      {banners.map((banner) => (
        <AbsenceBanner key={banner.source} source={banner.source} what={banner.what} />
      ))}

      <PanelGrid>
        <MergeHealthPanel merge={mergeHealth} oldestClaim={oldestClaim} />

        {ci.state === "ok" && (
          <Panel
            id="machine-ci"
            title="Recent CI runs"
            meaning="The last workflow runs, and whether each one passed."
            source={`GitHub Actions · ${ci.token ? "authenticated (GITHUB_TOKEN)" : "unauthenticated (no GITHUB_TOKEN)"}`}
            meta={{ asOf: data.readAt, window: CI_WINDOW, n: ci.n, nLabel: "runs" }}
            note={ci.token ? undefined : "no GITHUB_TOKEN is configured; this read shares the Worker egress IP's 60-requests/hour GitHub allowance."}
          >
            {ci.runs.length === 0 ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                GitHub returned no workflow runs for this repository
              </p>
            ) : (
              <AdminTable head={["Workflow", "Conclusion", "Started", "Commit"]}>
                {ci.runs.map((run) => (
                  <tr key={`${run.createdAt}-${run.sha ?? run.name}`}>
                    <TextCell
                      label="Workflow"
                      value={run.name}
                      title={run.url ? `${run.name} — ${run.url}` : run.name}
                    />
                    <Cell label="Conclusion">
                      <EnumChip kind="status" value={run.conclusion ?? run.status} />
                    </Cell>
                    <TextCell label="Started" value={formatNzt(run.createdAt)} />
                    <TextCell label="Commit" value={run.sha ? run.sha.slice(0, 7) : "—"} mono />
                  </tr>
                ))}
              </AdminTable>
            )}
          </Panel>
        )}

        {deploy.console && (
          <Panel
            id="machine-deploys"
            title="Deploy sha"
            meaning="The commit this console build was compiled from."
            source="build-info.generated.ts"
            meta={{ asOf: deploy.console.builtAt, window: "current deployment", n: 1, nLabel: "build stamp" }}
            note={deploy.absent ?? undefined}
          >
            <Figure value={deploy.console.sha.slice(0, 12)} label={`this console build, compiled ${formatNzt(deploy.console.builtAt)}`} />
          </Panel>
        )}

        {canary.state !== "unreachable" && (
          <Panel
            id="machine-canary"
            title="Canary version"
            meaning="The version behind npm's canary dist-tag, and when it was published."
            source="@paystage/mcp · npm dist-tags.canary"
            meta={{ asOf: canary.publishedAt ?? data.readAt, window: "latest canary tag", n: canary.version ? 1 : null, nLabel: "tag" }}
          >
            {canary.version ? (
              <Figure value={canary.version} label={`published ${formatNzt(canary.publishedAt)}`} />
            ) : (
              <p className="admin-meta" style={{ margin: 0 }}>
                npm has no <code>canary</code> dist-tag for @paystage/mcp, so no canary version was read (an absence, not a failed
                publish)
              </p>
            )}
          </Panel>
        )}

        {scheduler.state === "ok" && (
          <Panel
            id="machine-scheduler"
            title="Loop scheduler"
            meaning="The newest hourly rollup and how many operator sessions are live."
            source="loop API /telemetry · hours[0], sessions"
            meta={{ asOf: scheduler.generatedAt, window: "newest hourly rollup", n: scheduler.sessionCount, nLabel: "live sessions" }}
            note="There is no scheduler-tick probe: the loop API exposes hourly rollups and live sessions, not a tick timestamp. The newest hourly row is the closest fact, and it is not the same as 'the scheduler ran at…'."
          >
            <FigureGrid>
              <Figure
                value={scheduler.newestHour ? formatNzt(scheduler.newestHour) : "not reported"}
                label="newest hourly rollup the loop API reported"
              />
              <Figure value={scheduler.sessionCount === null ? "not reported" : formatInteger(scheduler.sessionCount)} label="live sessions" />
            </FigureGrid>
          </Panel>
        )}

        <TelemetryManagerPanels read={data.telemetryManager} />
      </PanelGrid>
    </>
  );
}

export async function MachineTab() {
  if (adminFixtureMode()) return <MachineView data={fixtureMachine()} />;
  const data = await readMachine();
  return <MachineView data={data} />;
}

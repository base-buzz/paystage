import { AbsenceBanner, AdminTable, Cell, EnumChip, Figure, FigureGrid, Panel, PanelGrid, TextCell } from "@/components/admin/tabs/parts";
import { formatInteger, formatNzt } from "@/lib/admin-format";
import { readMachine, type MachineData } from "@/lib/admin-machine";
import { telemetryManagerFailureSentence } from "@/lib/admin-telemetry-manager";
import { adminFixtureMode, fixtureMachine } from "@/lib/admin-fixtures";
import type { OverviewWindow } from "@/lib/admin-overview";
import { MergeHealthPanel } from "@/components/admin/tabs/MergeHealthPanel";
import { TelemetryManagerPanels } from "@/components/admin/tabs/TelemetryManagerPanel";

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
          ? "The loop API is not configured on this deployment (LOOP_API_URL / LOOP_API_TOKEN are unset). The last scheduler tick, newest hourly rollup and live-session count would be filled from it."
          : "The loop API did not answer. The last scheduler tick, newest hourly rollup and live-session count would be filled from it.",
    });
  }
  if (data.deploy.console === null) {
    banners.push({
      source: "Build stamp · build-info.generated.ts",
      what: `${data.deploy.absent ?? "This build carries no stamp"}. The deploy sha panel would be filled from it.`,
    });
  }
  if (data.telemetryManager.state !== "ok") {
    banners.push({
      source: "Telemetry Manager · telemetry/latest.json + schedule-health.json",
      what: telemetryManagerFailureSentence(data.telemetryManager.state),
    });
  }
  return banners;
}

export function MachineView({ data, window = "24h" }: { data: MachineData; window?: OverviewWindow }) {
  const { ci, deploy, canary, scheduler, mergeHealth, oldestClaim, telemetryManager } = data;
  const banners = machineBanners(data);
  const lastTickText = scheduler.lastTick ? formatNzt(scheduler.lastTick) : "not recorded";
  const newestHourText = scheduler.newestHour ? formatNzt(scheduler.newestHour) : "not reported";
  // Reserve two lines in each scheduler figure so a one-line value ("3") sits centered beside the wrapped dates and its label aligns.
  const schedulerValue = (text: string) => (
    <span style={{ display: "flex", alignItems: "center", minHeight: "2.2em" }}>{text}</span>
  );

  return (
    <>
      {banners.map((banner) => (
        <AbsenceBanner key={banner.source} source={banner.source} what={banner.what} />
      ))}

      <PanelGrid>
        <MergeHealthPanel merge={mergeHealth} oldestClaim={oldestClaim} />

        <TelemetryManagerPanels telemetry={telemetryManager} window={window} />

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
            meaning="The scheduler's last tick, the newest hourly rollup, and how many operator sessions are live."
            source={scheduler.mirror ? "Telemetry Manager snapshot · loop mirror (loop.items by state)" : "loop API /telemetry · last_tick, hours[0], sessions"}
            meta={{
              asOf: scheduler.generatedAt,
              window: scheduler.mirror ? "latest loop mirror" : "last tick + newest hourly rollup",
              n: scheduler.mirror ? scheduler.mirror.rows : scheduler.sessionCount,
              nLabel: scheduler.mirror ? "rows" : "live sessions",
            }}
            note={scheduler.mirror
              ? "The loop API tunnel was retired, so this is the TM snapshot's loop mirror: the newest snapshot time and the row count, with the state split below. The snapshot carries no scheduler tick, so it reads not recorded."
              : "last_tick is max(loop.events.at) where kind='tick'; with no tick recorded it prints 'not recorded', never a zero or the epoch. The newest hourly rollup is an aggregate, not a tick."
            }
          >
            <FigureGrid>
              <Figure value={lastTickText} label="last scheduler tick (loop.events kind=tick)" style={{ alignContent: "start" }}>
                {schedulerValue(lastTickText)}
              </Figure>
              <Figure
                value={newestHourText}
                label={scheduler.mirror ? "newest loop mirror (TM snapshot)" : "newest hourly rollup the loop API reported"}
                style={{ alignContent: "start" }}
              >
                {schedulerValue(newestHourText)}
              </Figure>
              {scheduler.mirror ? (
                <Figure
                  value={scheduler.mirror.rows === null ? "not reported" : formatInteger(scheduler.mirror.rows)}
                  label={`rows · ${Object.entries(scheduler.mirror.states ?? {})
                    .sort((a, b) => b[1] - a[1])
                    .map(([state, n]) => `${state} ${formatInteger(n)}`)
                    .join(" · ") || "no states recorded"}`}
                  style={{ alignContent: "start" }}
                >
                  {schedulerValue(scheduler.mirror.rows === null ? "not reported" : formatInteger(scheduler.mirror.rows))}
                </Figure>
              ) : (
                <Figure
                  value={scheduler.sessionCount === null ? "not reported" : formatInteger(scheduler.sessionCount)}
                  label="live sessions"
                  style={{ alignContent: "start" }}
                >
                  {schedulerValue(scheduler.sessionCount === null ? "not reported" : formatInteger(scheduler.sessionCount))}
                </Figure>
              )}
            </FigureGrid>
          </Panel>
        )}
      </PanelGrid>
    </>
  );
}

export async function MachineTab({ window = "24h" }: { window?: OverviewWindow } = {}) {
  if (adminFixtureMode()) return <MachineView data={fixtureMachine()} window={window} />;
  const data = await readMachine();
  return <MachineView data={data} window={window} />;
}

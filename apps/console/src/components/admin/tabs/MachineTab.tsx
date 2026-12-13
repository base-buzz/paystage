import { AdminTable, Figure, FigureGrid, Panel } from "@/components/admin/tabs/parts";
import { formatInteger, formatNzt } from "@/lib/admin-format";
import { readMachine, type MachineData } from "@/lib/admin-machine";

/**
 * `?tab=machine` — the build machine, not the product.
 *
 * No health score, no invented percentage. Four panels, each either the fact its probe returned or the
 * name of the probe that is missing. A green CI conclusion is a run's conclusion, not a deploy; the
 * deploy panel says separately what sha this console build carries.
 */

const CI_WINDOW = "latest 10 workflow runs (not time-windowed)";

export function MachineView({ data }: { data: MachineData }) {
  const { ci, deploy, canary, scheduler } = data;
  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
      <Panel
        id="machine-ci"
        title="Recent CI runs"
        source={`GitHub Actions · ${ci.token ? "authenticated (GITHUB_TOKEN)" : "unauthenticated (no GITHUB_TOKEN)"}`}
        meta={{ asOf: data.readAt, window: CI_WINDOW, n: ci.state === "ok" ? ci.n : null, nLabel: "runs" }}
        note={ci.token ? undefined : "no GITHUB_TOKEN is configured; this read shares the Worker egress IP's 60-requests/hour GitHub allowance."}
        absence={ci.state === "ok" ? null : ci.note}
      >
        {ci.state === "ok" && ci.runs.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            GitHub returned no workflow runs for this repository
          </p>
        ) : ci.state === "ok" ? (
          <AdminTable head={["Workflow", "Conclusion", "Started", "Commit"]}>
            {ci.runs.map((run) => (
              <tr key={`${run.createdAt}-${run.sha ?? run.name}`}>
                <td>
                  {run.url ? (
                    <a href={run.url} rel="noreferrer noopener">
                      {run.name}
                    </a>
                  ) : (
                    run.name
                  )}
                </td>
                <td>{run.conclusion ?? run.status}</td>
                <td>{formatNzt(run.createdAt)}</td>
                <td>{run.sha ? run.sha.slice(0, 7) : "—"}</td>
              </tr>
            ))}
          </AdminTable>
        ) : null}
      </Panel>

      <Panel
        id="machine-deploys"
        title="Deploy sha"
        source="build-info.generated.ts (this build) + docs/state/deploys.jsonl (not reachable)"
        meta={{ asOf: deploy.console?.builtAt ?? null, window: "current deployment", n: deploy.console ? 1 : null, nLabel: "build stamp" }}
        absence={deploy.console === null ? deploy.absent : null}
      >
        {deploy.console && (
          <>
            <Figure value={deploy.console.sha.slice(0, 12)} label={`this console build, compiled ${formatNzt(deploy.console.builtAt)}`} />
            {deploy.absent && (
              <p className="admin-meta" data-absence style={{ margin: 0 }}>
                {deploy.absent}
              </p>
            )}
          </>
        )}
      </Panel>

      <Panel
        id="machine-canary"
        title="Canary version"
        source="@paystage/mcp · npm dist-tags.canary"
        meta={{
          asOf: canary.publishedAt ?? data.readAt,
          window: "latest canary tag",
          n: canary.version ? 1 : null,
          nLabel: "tag",
        }}
        absence={
          canary.state === "ok"
            ? null
            : canary.state === "no_canary_tag"
              ? "npm has no `canary` dist-tag for @paystage/mcp, so no canary version was read (this is an absence, not a failed publish)"
              : "the npm registry did not answer, so no canary version was read"
        }
      >
        {canary.version && (
          <Figure value={canary.version} label={`published ${formatNzt(canary.publishedAt)}`} />
        )}
      </Panel>

      <Panel
        id="machine-scheduler"
        title="Loop scheduler"
        source="loop API /telemetry · hours[0], sessions"
        meta={{
          asOf: scheduler.generatedAt,
          window: "newest hourly rollup",
          n: scheduler.sessionCount,
          nLabel: "live sessions",
        }}
        note="There is no scheduler-tick probe: the loop API exposes hourly rollups and live sessions, not a tick timestamp. The newest hourly row is the closest fact, and it is not the same as 'the scheduler ran at…'."
        absence={
          scheduler.state === "ok"
            ? null
            : scheduler.state === "not_configured"
              ? "the loop API is not configured on this deployment (LOOP_API_URL / LOOP_API_TOKEN are unset), so the last scheduler tick cannot be read"
              : "the loop API did not answer, so the last scheduler tick cannot be read"
        }
      >
        {scheduler.state === "ok" && (
          <FigureGrid>
            <Figure
              value={scheduler.newestHour ? formatNzt(scheduler.newestHour) : "not reported"}
              label="newest hourly rollup the loop API reported"
            />
            <Figure value={scheduler.sessionCount === null ? "not reported" : formatInteger(scheduler.sessionCount)} label="live sessions" />
          </FigureGrid>
        )}
      </Panel>
    </div>
  );
}

export async function MachineTab() {
  const data = await readMachine();
  return <MachineView data={data} />;
}

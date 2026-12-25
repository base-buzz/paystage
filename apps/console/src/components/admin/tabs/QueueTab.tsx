import { BarChart } from "@/components/admin/BarChart";
import { AbsenceBanner, AdminTable, Cell, EnumChip, Figure, FigureGrid, Panel, PanelGrid, TextCell } from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatNzt } from "@/lib/admin-format";
import { loopFailureSentence, readQueue, type QueueData } from "@/lib/admin-queue";
import { formatLaneAge, lanesFailureSentence, lanesSummaryLine } from "@/lib/admin-lanes";
import { adminFixtureMode, fixtureQueue } from "@/lib/admin-fixtures";

/**
 * `?tab=queue` — what is open, what is blocked, what closed.
 *
 * Two live reads, each named on its panel: the loop API's `/telemetry` (queue states, daily closures,
 * the hourly merge median) and `backlog_rows` (gate counts, the oldest row per gate, the five oldest
 * claimable rows). **A source that cannot be read becomes one banner at the top of the tab and its
 * panels are not rendered** — the loop sentence used to appear in three separate cards, which is the
 * rendering bug #1222 is about.
 *
 * The source is the loop API, not `loop.items`: the loop schema is deliberately unexposed, so item
 * rows cannot be read from the Worker. `blocked by gate` therefore has counts and the oldest **id**.
 * Both "oldest" columns order on `backlog_rows.filed_at` — the row's filing time, backfilled from the
 * earliest import that carried it (#1167), not the row's import/insert timestamp.
 */

const BACKLOG_FAILURE: Record<string, string> = {
  not_configured: "The backlog index is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "The backlog index needs a service key the Worker does not have",
  forbidden: "The backlog index refused the read (401/403)",
  unreachable: "The backlog index did not answer",
};

export interface TabBanner {
  source: string;
  what: string;
}

export function queueBanners(data: QueueData): TabBanner[] {
  const banners: TabBanner[] = [];
  if (data.telemetry.state !== "ok") {
    banners.push({
      source: "Loop API · /telemetry",
      what: `${loopFailureSentence(data.telemetry.state)}. Open items by state, closures per day and time-to-merge p50 would be filled from it.`,
    });
  }
  if (data.backlog.state !== "ok") {
    banners.push({
      source: "Backlog index · backlog_rows",
      what: `${BACKLOG_FAILURE[data.backlog.state] ?? BACKLOG_FAILURE.unreachable}. Blocked by gate and the five oldest claimable rows would be filled from it.`,
    });
  }
  if (data.lanes.state !== "ok") {
    banners.push({
      source: "Lanes · loop_lanes view over loop.items",
      what: `${lanesFailureSentence(data.lanes.state)}. The taken rows (id, title, repo, lane, age, lease) would be listed from it.`,
    });
  }
  return banners;
}

export function QueueView({ data }: { data: QueueData }) {
  const { telemetry, backlog, lanes, window } = data;
  const banners = queueBanners(data);
  const loopOk = telemetry.state === "ok";
  const backlogOk = backlog.state === "ok";
  const lanesOk = lanes.state === "ok" && lanes.summary !== null;
  const openTotal = loopOk ? telemetry.byState.reduce((sum, row) => sum + row.count, 0) : null;

  return (
    <>
      {banners.map((banner) => (
        <AbsenceBanner key={banner.source} source={banner.source} what={banner.what} />
      ))}

      {lanesOk && lanes.summary !== null && (
        <Panel
          id="queue-lanes"
          title="Lanes"
          meaning="Every loop row currently taken: which lane holds it, on which repo, for how long and whether its lease is still alive."
          source="loop_lanes · public view over loop.items · state=taken"
          meta={{ asOf: data.readAt, window, n: lanes.rows.length, nLabel: "taken rows" }}
          note="A lease is live while lease_expires_at is in the future and stale once it has passed; a row with no lease date is unknown. The view is applied by the Master (apps/console/sql/loop_lanes.sql)."
        >
          <p className="admin-meta" style={{ margin: "0 0 8px" }} data-lanes-summary>
            {lanesSummaryLine(lanes.summary)}
          </p>
          {lanes.rows.length === 0 ? (
            <p className="admin-meta" style={{ margin: 0 }}>
              no loop row is taken
            </p>
          ) : (
            <AdminTable head={["Row", "Lane", "Repo", "Taken", "Age", "Lease"]}>
              {lanes.rows.map((row) => (
                <tr key={row.id}>
                  <TextCell label="Row" value={`#${row.id}`} title={row.title} />
                  <TextCell label="Lane" value={row.lane} title={row.session ?? "no session recorded"} />
                  <TextCell label="Repo" value={row.repo ?? "—"} />
                  <TextCell label="Taken" value={formatNzt(row.takenAt)} />
                  <TextCell label="Age" value={formatLaneAge(row.ageMinutes)} />
                  <TextCell
                    label="Lease"
                    value={row.lease === "unknown" ? "unknown" : `${row.lease} (${row.lease === "live" ? "in" : "expired"} ${Math.abs(row.leaseMinutes ?? 0)}m)`}
                    title={row.leaseExpiresAt ? `expires ${row.leaseExpiresAt}` : "no lease date"}
                  />
                </tr>
              ))}
            </AdminTable>
          )}
        </Panel>
      )}

      <PanelGrid>
        {loopOk && (
          <Panel
            id="queue-open-by-state"
            title="Open items by state"
            meaning="How many loop items sit in each queue state right now."
            source="loop API /telemetry · loop.items aggregate"
            meta={{ asOf: telemetry.generatedAt, window, n: openTotal, nLabel: "items" }}
          >
            {telemetry.byState.length === 0 ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                the loop API reported no item states in this window
              </p>
            ) : (
              <FigureGrid>
                {telemetry.byState.map((row) => (
                  <div key={row.key} className="admin-figure">
                    <strong data-figure data-value={String(row.count)} className="admin-figure-value">
                      {row.count}
                    </strong>
                    <EnumChip kind="state" value={row.key} />
                  </div>
                ))}
              </FigureGrid>
            )}
          </Panel>
        )}

        {backlogOk && (
          <Panel
            id="queue-blocked-by-gate"
            title="Blocked by gate"
            meaning="Open rows per blocking gate and the earliest-filed row in each."
            source="backlog_rows · status=open · filed_at"
            meta={{ asOf: data.readAt, window, n: backlog.n, nLabel: "open rows" }}
            note="Oldest is earliest filed_at — filing time, not import time; undated rows fall back to id."
          >
            {backlog.openByGate.length === 0 ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                no open row is blocked by a gate in the backlog index
              </p>
            ) : (
              <AdminTable head={["Gate", "Open", "Oldest row"]}>
                {backlog.openByGate.map((row) => {
                  const oldest = backlog.oldestByGate.find((entry) => entry.gate === row.key);
                  return (
                    <tr key={row.key}>
                      <Cell label="Gate">
                        <EnumChip kind="gate" value={row.key} />
                      </Cell>
                      <TextCell label="Open" value={String(row.count)} />
                      <TextCell
                        label="Oldest row"
                        value={oldest ? `#${oldest.id}` : "—"}
                        title={oldest ? `#${oldest.id} ${oldest.title}` : "no row recorded for this gate"}
                      />
                    </tr>
                  );
                })}
              </AdminTable>
            )}
          </Panel>
        )}

        {loopOk && (
          <Panel
            id="queue-closures-per-day"
            title="Closures per day"
            meaning="Rows the loop closed on each day of the window."
            source="loop API /telemetry · hours[].closed_total"
            meta={{ asOf: telemetry.generatedAt, window, n: telemetry.hoursCovered, nLabel: "hourly rows reported" }}
            note={
              telemetry.hoursCovered !== null && telemetry.hoursCovered < (window === "24h" ? 24 : window === "7d" ? 168 : 720)
                ? `the loop API reported ${telemetry.hoursCovered}h of this ${window} window; the bars count only those hours`
                : undefined
            }
          >
            <BarChart
              title="Closures per day"
              bare
              data={telemetry.closures}
              emptyText="the loop API reported no closure hours in this window"
            />
          </Panel>
        )}

        {loopOk && telemetry.p50Merge && (
          <Panel
            id="queue-time-to-close"
            title="Time to merge p50"
            meaning="The newest hourly median minutes from claim to merge across merged rows."
            source="loop API /telemetry · hours[].median_minutes_to_merge"
            meta={{ asOf: telemetry.p50Merge.hour, window, n: telemetry.p50Sample, nLabel: "hourly medians" }}
            note="This is the loop's time to merge (the hourly rollup's own median), not an item's open→close duration; item-level close time is not exposed."
          >
            <Figure
              value={String(telemetry.p50Merge.minutes)}
              label={`median minutes, newest hourly row at ${formatNzt(telemetry.p50Merge.hour)}`}
            />
          </Panel>
        )}

        {backlogOk && (
          <Panel
            id="queue-oldest-claimable"
            title="Five oldest claimable rows"
            meaning="The five open rows nobody holds that were filed earliest."
            source="backlog_rows · status=open + claim lease · filed_at"
            meta={{ asOf: data.readAt, window, n: backlog.claimableN, nLabel: "claimable rows" }}
            note="Claimable means no claim or expired lease. Oldest is earliest filed_at — filing time, not import time; ties by id."
          >
            {backlog.claimable.length === 0 ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                no row is claimable in the backlog index
              </p>
            ) : (
              <AdminTable head={["Row", "Title", "Gate"]}>
                {backlog.claimable.map((row) => (
                  <tr key={row.id}>
                    <TextCell label="Row" value={`#${row.id}`} />
                    <TextCell label="Title" value={row.title} />
                    <Cell label="Gate">
                      <EnumChip kind="gate" value={row.gate} />
                    </Cell>
                  </tr>
                ))}
              </AdminTable>
            )}
          </Panel>
        )}
      </PanelGrid>
    </>
  );
}

export async function QueueTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) return <QueueView data={fixtureQueue(window)} />;
  const data = await readQueue(window);
  return <QueueView data={data} />;
}

import { BarChart } from "@/components/admin/BarChart";
import { AdminTable, Figure, FigureGrid, Panel } from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatNzt } from "@/lib/admin-format";
import { loopFailureSentence, readQueue, type QueueData } from "@/lib/admin-queue";

/**
 * `?tab=queue` — what is open, what is blocked, what closed.
 *
 * Two live reads, each named on its panel: the loop API's `/telemetry` (queue states, daily closures,
 * the hourly merge median) and `backlog_rows` (gate counts, the oldest row per gate, the five oldest
 * claimable rows). The tab **never prints a zero for an unread source**; each panel passes `absence`
 * words instead.
 *
 * The source is the loop API, not `loop.items`: the loop schema is deliberately unexposed, so item
 * rows cannot be read from the Worker. `blocked by gate` therefore has counts and the oldest **id**,
 * but no age — no reachable source records when a row was filed. The panel's note says so.
 */

const BACKLOG_FAILURE: Record<string, string> = {
  not_configured: "the backlog index is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "the backlog index needs a service key the Worker does not have",
  forbidden: "the backlog index refused the read (401/403)",
  unreachable: "the backlog index did not answer",
};

const BACKLOG_QUERY =
  "select=id,title,gate,claimed_by,lease_expires_at&status=eq.open&order=id.asc";

export function QueueView({ data }: { data: QueueData }) {
  const { telemetry, backlog, window } = data;
  const loopAbsence = telemetry.state === "ok" ? null : loopFailureSentence(telemetry.state);
  const backlogAbsence = backlog.state === "ok" ? null : (BACKLOG_FAILURE[backlog.state] ?? BACKLOG_FAILURE.unreachable);
  const openTotal = telemetry.state === "ok" ? telemetry.byState.reduce((sum, row) => sum + row.count, 0) : null;

  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
      <Panel
        id="queue-open-by-state"
        title="Open items by state"
        source="loop API /telemetry · loop.items aggregate"
        meta={{ asOf: telemetry.generatedAt, window, n: openTotal, nLabel: "items" }}
        absence={loopAbsence}
      >
        {telemetry.byState.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            the loop API reported no item states in this window
          </p>
        ) : (
          <FigureGrid>
            {telemetry.byState.map((row) => (
              <Figure key={row.key} value={String(row.count)} label={row.key} />
            ))}
          </FigureGrid>
        )}
      </Panel>

      <Panel
        id="queue-blocked-by-gate"
        title="Blocked by gate"
        source={`backlog_rows (${BACKLOG_QUERY})`}
        meta={{ asOf: data.readAt, window, n: backlog.n, nLabel: "open rows" }}
        note="Age is not instrumented: `backlog_rows` carries no filed/created timestamp, so the oldest row is named by row number, not by how long it has waited."
        absence={backlogAbsence}
      >
        {backlog.openByGate.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            no open row is blocked by a gate in the backlog index
          </p>
        ) : (
          <AdminTable head={["Gate", "Open", "Oldest row"]}>
            {backlog.openByGate.map((row) => {
              const oldest = backlog.oldestByGate.find((entry) => entry.gate === row.key);
              return (
                <tr key={row.key}>
                  <td>{row.key}</td>
                  <td>{row.count}</td>
                  <td>{oldest ? `#${oldest.id} ${oldest.title}` : "—"}</td>
                </tr>
              );
            })}
          </AdminTable>
        )}
      </Panel>

      <Panel
        id="queue-closures-per-day"
        title="Closures per day"
        source="loop API /telemetry · hours[].closed_total"
        meta={{
          asOf: telemetry.generatedAt,
          window,
          n: telemetry.hoursCovered,
          nLabel: "hourly rows reported",
        }}
        note={
          telemetry.state === "ok" && telemetry.hoursCovered !== null && telemetry.hoursCovered < (window === "24h" ? 24 : window === "7d" ? 168 : 720)
            ? `the loop API reported ${telemetry.hoursCovered}h of this ${window} window; the bars count only those hours`
            : undefined
        }
        absence={loopAbsence}
      >
        <BarChart
          title="Closures per day"
          bare
          data={telemetry.closures}
          emptyText="the loop API reported no closure hours in this window"
        />
      </Panel>

      <Panel
        id="queue-time-to-close"
        title="Time to merge p50"
        source="loop API /telemetry · hours[].median_minutes_to_merge"
        meta={{
          asOf: telemetry.p50Merge?.hour ?? telemetry.generatedAt,
          window,
          n: telemetry.p50Sample,
          nLabel: "hourly medians",
        }}
        note="This is the loop's time to **merge** (the hourly rollup's own median), not an item's open→close duration; item-level close time is not exposed."
        absence={telemetry.p50Merge === null ? loopAbsence ?? "the loop API reported no merge median for this window" : null}
      >
        {telemetry.p50Merge && (
          <Figure
            value={String(telemetry.p50Merge.minutes)}
            label={`median minutes, newest hourly row at ${formatNzt(telemetry.p50Merge.hour)}`}
          />
        )}
      </Panel>

      <Panel
        id="queue-oldest-claimable"
        title="Five oldest claimable rows"
        source={`backlog_rows (${BACKLOG_QUERY} + claim lease)`}
        meta={{ asOf: data.readAt, window, n: backlog.claimableN, nLabel: "claimable rows" }}
        note="Claimable means no claim, or a lease that has expired. Oldest is the lowest row number — the table has no filed timestamp."
        absence={backlogAbsence}
      >
        {backlog.claimable.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            no row is claimable in the backlog index
          </p>
        ) : (
          <AdminTable head={["Row", "Title", "Gate"]}>
            {backlog.claimable.map((row) => (
              <tr key={row.id}>
                <td>#{row.id}</td>
                <td>{row.title}</td>
                <td>{row.gate && row.gate.toLowerCase() !== "none" ? row.gate : "none"}</td>
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>
    </div>
  );
}

export async function QueueTab({ window }: { window: OverviewWindow }) {
  const data = await readQueue(window);
  return <QueueView data={data} />;
}

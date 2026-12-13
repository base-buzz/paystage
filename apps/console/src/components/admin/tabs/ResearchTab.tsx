import { BarChart } from "@/components/admin/BarChart";
import { Figure, FigureGrid, Panel } from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatNzt } from "@/lib/admin-format";
import { buildResearch, readResearch, type ResearchData } from "@/lib/admin-research";

/**
 * `?tab=research` — the subject queue and what a closed subject actually produced.
 *
 * Read from `research_seeds` (the live table `/manifest` already reads), not from a `docs/state`
 * JSONL: the console deploys without the repository, and only `artefact-ledger.jsonl` exists in it.
 * The source line on every panel says `research_seeds`, and the gap table names the JSONL that would
 * have to be exported into a table for the ops-side view.
 *
 * `closed` means a decision was recorded (`answered` / `rejected`); `promoted` is a hand-off to
 * backlog rows and is counted in the status mix, not folded into "closed".
 */

export const RESEARCH_FAILURE: Record<string, string> = {
  not_configured: "the research seed table is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "the research seed table needs a service key the Worker does not have",
  forbidden: "the research seed table refused the read (401/403)",
  unreachable: "the research seed table did not answer",
};

export function ResearchView({ data }: { data: ResearchData }) {
  const { window, read } = data;
  const absence = read.state === "ok" ? null : (RESEARCH_FAILURE[read.state] ?? RESEARCH_FAILURE.unreachable);
  const source = "research_seeds";
  const openedCount = data.openedPerWeek.reduce((sum, row) => sum + row.count, 0);

  return (
    <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
      <Panel
        id="research-by-status"
        title="Subjects by status"
        source={source}
        meta={{ asOf: data.asOf, window: "all subjects (not time-windowed)", n: data.n, nLabel: "subjects" }}
        absence={absence}
      >
        {data.statusMix.length === 0 ? (
          <p className="admin-meta" data-absence style={{ margin: 0 }}>
            no subjects in the research seed table
          </p>
        ) : (
          <FigureGrid>
            {data.statusMix.map((row) => (
              <Figure key={row.key} value={String(row.count)} label={row.key} />
            ))}
          </FigureGrid>
        )}
      </Panel>

      <Panel
        id="research-opened"
        title="Subjects opened per week"
        source={source}
        meta={{ asOf: data.asOf, window, n: data.read.state === "ok" ? openedCount : null, nLabel: "opened in window" }}
        absence={absence}
      >
        <BarChart
          title="Subjects opened per week"
          bare
          data={openedCount === 0 ? [] : data.openedPerWeek}
          emptyText="no subject was opened in this window"
        />
      </Panel>

      <Panel
        id="research-closed"
        title="Subjects closed per week"
        source={source}
        meta={{ asOf: data.asOf, window, n: data.closedInWindow, nLabel: "closed in window" }}
        absence={absence}
      >
        <BarChart
          title="Subjects closed per week"
          bare
          data={data.closedInWindow === 0 ? [] : data.closedPerWeek}
          emptyText="no subject was closed in this window"
        />
      </Panel>

      <Panel
        id="research-conversion"
        title="Findings with rows vs rows filed"
        source={source}
        meta={{ asOf: data.asOf, window, n: data.closedInWindow, nLabel: "closed subjects" }}
        note="A finding is a closed subject whose `produced_rows` is non-empty; rows filed is the length of those arrays. This is the table's own record of what a subject produced, not a count of backlog ids that still exist."
        absence={
          data.read.state !== "ok"
            ? absence
            : data.closedInWindow === 0
              ? "no subject was closed in this window, so the findings-to-rows conversion is not measured here"
              : null
        }
      >
        <FigureGrid>
          <Figure value={String(data.findingsWithRows)} label="findings with at least one row" />
          <Figure value={String(data.rowsFiled)} label="backlog rows filed by those findings" />
        </FigureGrid>
      </Panel>

      <Panel
        id="research-oldest-open"
        title="Oldest open subject"
        source={source}
        meta={{ asOf: data.readAt, window: "all time (not windowed)", n: data.oldestOpen ? 1 : null, nLabel: "subject" }}
        absence={data.read.state !== "ok" ? absence : data.oldestOpen === null ? "no subject is open in the research seed table" : null}
      >
        {data.oldestOpen && (
          <>
            <Figure value={String(data.oldestOpen.ageDays)} label={`days open · #${data.oldestOpen.id}`} />
            <p style={{ margin: 0 }}>{data.oldestOpen.question}</p>
            <p className="admin-meta" style={{ margin: 0 }}>
              opened {formatNzt(data.oldestOpen.createdAt)}
            </p>
          </>
        )}
      </Panel>
    </div>
  );
}

export async function ResearchTab({ window }: { window: OverviewWindow }) {
  const data = await readResearch(window);
  return <ResearchView data={data} />;
}

/** Exported for the fixture test: the same builder the reader uses, with no database. */
export { buildResearch };

import { BarChart } from "@/components/admin/BarChart";
import { AbsenceBanner, EmptyTab, EnumChip, Figure, FigureGrid, Panel, PanelGrid } from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatNzt } from "@/lib/admin-format";
import { buildResearch, readResearch, type ResearchData } from "@/lib/admin-research";
import { adminFixtureMode, fixtureResearch } from "@/lib/admin-fixtures";

/**
 * `?tab=research` — the subject queue and what a closed subject actually produced.
 *
 * Read from `research_seeds` (the live table `/manifest` already reads), not from a `docs/state`
 * JSONL: the console deploys without the repository, and only `artefact-ledger.jsonl` exists in it.
 *
 * **One source, one banner.** If `research_seeds` cannot be read, the tab renders one banner and no
 * panels. If it answers with no rows, the tab renders one sentence and no panels — five empty charts
 * with "no subjects" in each is the defect, not the report.
 *
 * `closed` means a decision was recorded (`answered` / `rejected`); `promoted` is a hand-off to
 * backlog rows and is counted in the status mix, not folded into "closed".
 */

export const RESEARCH_FAILURE: Record<string, string> = {
  not_configured: "The research seed table is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "The research seed table needs a service key the Worker does not have",
  forbidden: "The research seed table refused the read (401/403)",
  unreachable: "The research seed table did not answer",
};

export function ResearchView({ data }: { data: ResearchData }) {
  const { window, read } = data;
  const source = "research_seeds";
  const openedCount = data.openedPerWeek.reduce((sum, row) => sum + row.count, 0);
  const windowEmpty = openedCount === 0 && data.closedInWindow === 0;

  if (read.state !== "ok") {
    return (
      <AbsenceBanner
        source="Research seeds · research_seeds"
        what={`${RESEARCH_FAILURE[read.state] ?? RESEARCH_FAILURE.unreachable}. Subjects by status, subjects opened and closed per week, findings-to-rows conversion and the oldest open subject would be filled from it.`}
      />
    );
  }

  if (data.n === 0) {
    return (
      <EmptyTab
        id="research-empty"
        title="No research subjects"
        meaning="The research seed table answered with no rows, so there is no status mix, weekly subject count or conversion to show."
      />
    );
  }

  return (
    <PanelGrid>
      <Panel
        id="research-by-status"
        title="Subjects by status"
        meaning="Every research subject in the seed table, by where it stands."
        source={source}
        meta={{ asOf: data.asOf, window: "all subjects (not time-windowed)", n: data.n, nLabel: "subjects" }}
      >
        <FigureGrid>
          {data.statusMix.map((row) => (
            <div key={row.key} className="admin-figure">
              <strong data-figure data-value={String(row.count)} className="admin-figure-value">
                {row.count}
              </strong>
              <EnumChip kind="status" value={row.key} />
            </div>
          ))}
        </FigureGrid>
      </Panel>

      {windowEmpty ? (
        <Panel
          id="research-window-empty"
          title="No research activity in this window"
          meaning="No subject was opened or closed in this window, so the weekly opened/closed charts and findings-to-rows conversion are not drawn as three empty cards."
          source={source}
          meta={{ asOf: data.asOf, window, n: 0, nLabel: "subjects opened or closed" }}
        >
          <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
            a measured zero for this window — the seed table has {data.n} subjects in all; widen the window to see them.
          </p>
        </Panel>
      ) : (
        <>
          <Panel
            id="research-opened"
            title="Subjects opened per week"
            meaning="New research subjects per week, from each subject's creation date."
            source={source}
            meta={{ asOf: data.asOf, window, n: openedCount, nLabel: "opened in window" }}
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
            meaning="Subjects that reached a decision (answered or rejected) each week."
            source={source}
            meta={{ asOf: data.asOf, window, n: data.closedInWindow, nLabel: "closed in window" }}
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
            meaning="Closed findings that produced at least one backlog row, and how many rows in all."
            source={source}
            meta={{ asOf: data.asOf, window, n: data.closedInWindow, nLabel: "closed subjects" }}
            note="A finding is a closed subject whose produced_rows is non-empty; rows filed is the length of those arrays. This is the table's own record of what a subject produced, not a count of backlog ids that still exist."
          >
            {data.closedInWindow === 0 ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                no subject was closed in this window, so the findings-to-rows conversion is not measured here
              </p>
            ) : (
              <FigureGrid>
                <Figure value={String(data.findingsWithRows ?? 0)} label="findings with at least one row" />
                <Figure value={String(data.rowsFiled ?? 0)} label="backlog rows filed by those findings" />
              </FigureGrid>
            )}
          </Panel>
        </>
      )}

      <Panel
        id="research-oldest-open"
        title="Oldest open subject"
        meaning="The subject that has been open longest, with the question it asks."
        source={source}
        meta={{ asOf: data.readAt, window: "all time (not windowed)", n: data.oldestOpen ? 1 : null, nLabel: "subject" }}
      >
        {data.oldestOpen ? (
          <>
            <Figure value={String(data.oldestOpen.ageDays)} label={`days open · #${data.oldestOpen.id}`} />
            <p className="admin-quote" style={{ margin: 0 }}>
              {data.oldestOpen.question}
            </p>
            <p className="admin-meta" style={{ margin: 0 }}>
              opened {formatNzt(data.oldestOpen.createdAt)}
            </p>
          </>
        ) : (
          <p className="admin-meta" style={{ margin: 0 }}>
            no subject is open in the research seed table
          </p>
        )}
      </Panel>
    </PanelGrid>
  );
}

export async function ResearchTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) return <ResearchView data={{ ...fixtureResearch(), window }} />;
  const data = await readResearch(window);
  return <ResearchView data={data} />;
}

/** Exported for the fixture test: the same builder the reader uses, with no database. */
export { buildResearch };

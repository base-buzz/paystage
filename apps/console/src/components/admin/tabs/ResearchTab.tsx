import { AbsenceBanner, AdminTable, Cell, EnumChip, Figure, FigureGrid, Panel, PanelGrid, TextCell } from "@/components/admin/tabs/parts";
import type { OverviewWindow } from "@/lib/admin-overview";
import { formatInteger, formatNzt } from "@/lib/admin-format";
import { loopFailureSentence } from "@/lib/admin-loop";
import { buildResearch, readResearch, researchClaims, researchQueue, type ResearchData } from "@/lib/admin-research";
import { adminFixtureMode, fixtureResearch } from "@/lib/admin-fixtures";

/**
 * `?tab=research` — the R# queue and the claim ledger, from the loop API's `/research` (#1649).
 *
 * **The source is named on every panel** (`docs/research-backlog.md`, `loop.research_claims`) and is
 * the loop API, not `research_seeds`: the seed table is a manifest of questions, not the queue the
 * picker works from, and presenting it as one is the defect this tab fixes.
 *
 * **One missing source, one banner.** A source the API could not read is named in a banner with its
 * error and its panels are not drawn. Its counts are `null` in the reader, so no panel can print a
 * zero for absence; a source that answered with an empty queue is a measured zero and says so.
 */

export interface ResearchBanner {
  source: string;
  what: string;
}

export function researchBanners(data: ResearchData): ResearchBanner[] {
  if (!data.read.ok) {
    return [
      {
        source: "Loop API · /research",
        what: `${loopFailureSentence(data.read.reason)}. The queue status counts, the queued subjects with their levers and the claim-ledger totals would be filled from it.`,
      },
    ];
  }
  return data.read.errors.map((entry) => ({
    source: entry.source,
    what: `${entry.error}. The figures this source carries are not drawn rather than shown as zero.`,
  }));
}

function sourceLine(source: { name: string; ok: boolean; updatedAt: string | null }): string {
  return source.updatedAt ? `${source.name} · updated ${formatNzt(source.updatedAt)}` : source.name;
}

export function ResearchView({ data }: { data: ResearchData }) {
  const { window } = data;
  const banners = researchBanners(data);
  const queue = researchQueue(data);
  const claims = researchClaims(data);
  const counts = queue?.statusCounts ?? null;
  const totals = claims?.totals ?? null;
  const queued = queue?.queued ?? null;
  const pickable = queued ? queued.filter((row) => row.pickable).length : null;

  return (
    <>
      {banners.map((banner) => (
        <AbsenceBanner key={banner.source} source={banner.source} what={banner.what} />
      ))}

      <PanelGrid>
        {counts && queue && (
          <Panel
            id="research-by-status"
            title="Subjects by status"
            meaning="Every subject in the research backlog, by where it stands. The same parser the picker uses counts these."
            source={sourceLine(queue.source)}
            meta={{ asOf: queue.source.updatedAt ?? data.readAt, window: "all subjects (not time-windowed)", n: counts.total, nLabel: "subjects" }}
          >
            <FigureGrid>
              <Figure value={formatInteger(counts.answered)} label="answered" state="positive" />
              <Figure value={formatInteger(counts.queued)} label="queued" state={counts.queued > 0 ? "positive" : "zero"} />
              <Figure value={formatInteger(counts.unset)} label="unset" state={counts.unset > 0 ? "positive" : "zero"} />
              <Figure value={formatInteger(counts.blocked)} label="blocked" state={counts.blocked > 0 ? "positive" : "zero"} />
            </FigureGrid>
          </Panel>
        )}

        {claims && (
          <Panel
            id="research-claims"
            title="Claim ledger"
            meaning="Every research claim recorded in the loop, and when the ledger was last touched."
            source={sourceLine(claims.source)}
            meta={{
              asOf: claims.lastUpdate ?? claims.source.updatedAt ?? data.readAt,
              window: "all time (not windowed)",
              n: totals?.total ?? null,
              nLabel: "claims",
            }}
          >
            {totals === null ? (
              <p className="admin-meta" style={{ margin: 0 }}>
                the claim ledger answered without totals
              </p>
            ) : (
              <>
                <FigureGrid>
                  <Figure value={totals.answered === null ? "not reported" : formatInteger(totals.answered)} label="answered" state="positive" />
                  <Figure value={totals.open === null ? "not reported" : formatInteger(totals.open)} label="open" state={totals.open ? "positive" : "zero"} />
                  <Figure value={totals.running === null ? "not reported" : formatInteger(totals.running)} label="running" state={totals.running ? "positive" : "zero"} />
                  <Figure value={totals.reclaimed === null ? "not reported" : formatInteger(totals.reclaimed)} label="reclaimed" state={totals.reclaimed ? "positive" : "zero"} />
                </FigureGrid>
                <p className="admin-meta" style={{ margin: 0 }}>
                  {/* Each stamp is one unbreakable span: the line wraps between stamps, never inside a date. */}
                  <span style={{ whiteSpace: "nowrap" }}>last answered {claims.lastAnsweredAt ? formatNzt(claims.lastAnsweredAt) : "never"}</span>
                  {" · "}
                  <span style={{ whiteSpace: "nowrap" }}>last update {claims.lastUpdate ? formatNzt(claims.lastUpdate) : "never"}</span>
                  {" · "}
                  <span style={{ whiteSpace: "nowrap" }}>last claimed {claims.lastClaimedAt ? formatNzt(claims.lastClaimedAt) : "never"}</span>
                </p>
              </>
            )}
          </Panel>
        )}
        {queued && queue && (
          <Panel
            id="research-queued"
            title="Queued subjects"
            meaning="Each queued subject with the lever it pulls and the gate that would stop it being picked."
            source={sourceLine(queue.source)}
            meta={{ asOf: queue.source.updatedAt ?? data.readAt, window: "now (not time-windowed)", n: queued.length, nLabel: "queued" }}
            note={pickable === null ? undefined : `${formatInteger(pickable)} of ${formatInteger(queued.length)} are pickable now (a known lever and no gate).`}
            wide
          >
            {queued.length === 0 ? (
              <p className="admin-meta" data-count-state="zero" style={{ margin: 0 }}>
                the backlog answered with no queued subject — a measured zero, not a missing read
              </p>
            ) : (
              <AdminTable head={["Id", "Subject", "Lever", "Gate", "Pickable"]}>
                {queued.map((row) => (
                  <tr key={row.id}>
                    <TextCell label="Id" value={row.id} />
                    <TextCell label="Subject" value={row.subject} />
                    <TextCell label="Lever" value={row.lever ?? "unset"} />
                    <Cell label="Gate" title={row.gate_detail ?? undefined}>
                      <EnumChip kind="gate" value={row.gate} />
                    </Cell>
                    <TextCell label="Pickable" value={row.pickable ? "yes" : "no"} />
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

export async function ResearchTab({ window }: { window: OverviewWindow }) {
  if (adminFixtureMode()) return <ResearchView data={fixtureResearch(window)} />;
  const data = await readResearch(window);
  return <ResearchView data={data} />;
}

/** Exported for the fixture test: the same builder the reader uses, with no network. */
export { buildResearch };

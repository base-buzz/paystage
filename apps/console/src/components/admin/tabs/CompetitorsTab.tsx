import { AbsenceBanner, AdminTable, Cell, Figure, Panel, TextCell } from "@/components/admin/tabs/parts";
import { formatInteger, formatNzt } from "@/lib/admin-format";
import { adminFixtureMode, fixtureCompetitors } from "@/lib/admin-fixtures";
import {
  buildCoverage,
  buildFeed,
  loadRegistry,
  tierCounts,
  type CompetitorRegistry,
  type FeedRow,
} from "@/lib/competitors";
import { readCompetitors, type CompetitorsData, type ReadState } from "@/lib/competitors-read";

/**
 * `?tab=competitors` — the watchtower (#1182).
 *
 * The **lead panel is the last seven days of changes**, not a page of names: every row is an appended
 * `competitor_changes` event with a field, before/after, a classification, the evidence URL, its
 * as-of and the snapshot sha. The window is fixed at seven days because the row names "the last week"
 * — the page's `24h/7d/30d` control deliberately does not narrow it.
 *
 * **Rail pressure and safety coverage are two columns.** Coinbase presses on four of the seven
 * surfaces and on none as a safety layer, so a single "overlap" number would flatten the most
 * important difference into a tie.
 *
 * **A C-grade row is never stated as fact.** The renderer prints "third party reports … — unverified,
 * not asserted", marks the row `data-asserted="false"`, and labels the grade "C — third party,
 * unverified". The public-copy mistake the row warns about (a third party's claim presented as our
 * measurement) cannot be made from this component without deleting that branch.
 */

const READ_FAILURE: Record<string, string> = {
  not_configured: "competitor tables are not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL is unset)",
  no_service_key: "competitor tables need a service key the Worker does not have",
  forbidden: "the competitor tables refused the read (401/403)",
  unreachable: "the competitor tables did not answer",
};

function failureText(state: ReadState<unknown>): string | null {
  return state.state === "ok" ? null : (READ_FAILURE[state.state] ?? READ_FAILURE.unreachable);
}

function GradeCell({ row }: { row: FeedRow }) {
  if (row.asserted) return <span>{row.gradeLabel}</span>;
  return (
    <span
      data-unverified="true"
      style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap", whiteSpace: "nowrap" }}
    >
      <span className="admin-chip" style={{ margin: 0, padding: "0 6px", whiteSpace: "nowrap" }}>
        unverified
      </span>
      <span>{row.gradeLabel}</span>
    </span>
  );
}

function ChangeCell({ row }: { row: FeedRow }) {
  const style = { overflowWrap: "break-word" as const, wordBreak: "normal" as const };
  if (row.asserted) return <span style={style}>{row.statement}</span>;
  return (
    <span data-asserted="false" data-unverified="true" style={style}>
      {row.statement}
    </span>
  );
}

export function CompetitorsView({
  data,
  registry = loadRegistry(),
}: {
  data: CompetitorsData;
  registry?: CompetitorRegistry;
}) {
  const tiers = tierCounts(registry.competitors);
  const feedOk = data.feed.state === "ok";
  const feed = feedOk ? buildFeed(data.feed.value, registry.competitors, data.readAt, 7) : [];
  const coverage = buildCoverage(registry.competitors);
  const feedFailure = failureText(data.feed);
  const snapshotFailure = failureText(data.snapshots);
  const snapshots = data.snapshots.state === "ok" ? data.snapshots.value : null;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {feedFailure && (
        <AbsenceBanner
          source="Competitor change feed · competitor_changes"
          what={`${feedFailure}. The last seven days of changes would be listed here.`}
        />
      )}
      {snapshotFailure && (
        <AbsenceBanner
          source="Competitor snapshots · competitor_snapshots"
          what={`${snapshotFailure}. The immutable capture count would be shown here.`}
        />
      )}

      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-3)", flexWrap: "wrap" }}>
        <span className="admin-label">Watchtower</span>
        <span className="admin-meta" style={{ margin: 0 }} data-snapshot-count={snapshots?.count ?? "unknown"}>
          {snapshots === null ? "snapshot count unread" : `${formatInteger(snapshots.count)} snapshots stored`}
        </span>
        <span className="admin-meta" style={{ margin: 0 }} data-snapshot-as-of={snapshots?.asOf ?? "unknown"}>
          newest snapshot {formatNzt(snapshots?.asOf ?? null)}
        </span>
        <span className="admin-meta" style={{ margin: 0 }} data-registry-tier-counts={`${tiers[1]}/${tiers[2]}/${tiers[3]}`}>
          registry {formatInteger(registry.competitors.length)} across three tiers ({tiers[1]} / {tiers[2]} / {tiers[3]})
        </span>
      </div>

      {feedOk && (
        <Panel
          id="competitors-last-week"
          title="Last seven days of changes"
          meaning="Appended change events from the competitor watcher, one row per changed semantic fragment, ordered by consequence rather than only by clock."
          source="competitor_changes · appended events, not a page of names"
          meta={{ asOf: data.readAt, window: "last 7 days", n: feed.length, nLabel: "changes" }}
          note="Ordered by consequence: a fetched dependency/tag/changelog (A) ranks above their own notes (B), and a third-party row (C) is last and prints as unverified, never asserted."
          wide
        >
          {feed.length === 0 ? (
            <p className="admin-meta" data-absence style={{ margin: 0 }}>
              no competitor change was appended in the last seven days
            </p>
          ) : (
            <AdminTable head={["As of", "Competitor", "Change", "Grade", "Evidence", "Snapshot"]}>
              {feed.map((row) => (
                <tr key={String(row.id)} data-change-id={String(row.id)} data-asserted={String(row.asserted)}>
                  <TextCell label="As of" value={formatNzt(row.seen_at)} />
                  <Cell label="Competitor">
                    {row.competitorName}
                    {row.tier !== null ? <span className="admin-meta"> · tier {row.tier}</span> : null}
                  </Cell>
                  <Cell label="Change" title={row.statement}>
                    <ChangeCell row={row} />
                  </Cell>
                  <Cell label="Grade">
                    <GradeCell row={row} />
                  </Cell>
                  <Cell label="Evidence">
                    <a href={row.evidence_url} target="_blank" rel="noreferrer" title={row.evidence_url}>
                      {row.asserted ? "fetched page" : "third-party source"}
                    </a>
                  </Cell>
                  <Cell label="Snapshot">
                    <code title={row.snapshot_sha} data-snapshot-sha={row.snapshot_sha} style={{ whiteSpace: "nowrap" }}>
                      {row.shortSha}
                    </code>
                  </Cell>
                </tr>
              ))}
            </AdminTable>
          )}
        </Panel>
      )}

      {snapshots !== null && (
        <Panel
          id="competitors-snapshots"
          title="Snapshot store"
          meaning="Immutable captures stored so far; one row per new sha256 of the fetched bytes, never updated."
          source="competitor_snapshots · one row per new sha256, never updated"
          meta={{ asOf: snapshots.asOf, window: "all captures", n: snapshots.count, nLabel: "snapshots" }}
          note="A re-fetch with the same sha writes nothing; changed bytes write a new row. UPDATE and DELETE are revoked and trigger-blocked in the migration."
        >
          <Figure
            value={formatInteger(snapshots.count)}
            label={`immutable captures · newest ${formatNzt(snapshots.asOf)}`}
          />
        </Panel>
      )}

      <Panel
        id="competitors-coverage"
        title="Rail pressure and safety coverage"
        meaning="How many of the seven watched surfaces each registry competitor overlaps, with safety coverage shown separately."
        source="the hand-seeded registry · properties[] overlap per competitor"
        meta={{ asOf: null, window: "registry as seeded", n: coverage.length, nLabel: "competitors" }}
        note="Rail pressure counts overlapping surfaces except safety. Safety coverage is a separate column because a four-surface rail can offer no safety layer — Coinbase is the named case."
        wide
      >
        <AdminTable head={["Competitor", "Tier", "Rail pressure", "Rail surfaces", "Safety coverage"]}>
          {coverage.map((row) => (
            <tr key={row.id} data-competitor-id={row.id}>
              <TextCell label="Competitor" value={row.name} />
              <TextCell label="Tier" value={String(row.tier)} />
              <Cell label="Rail pressure">
                <span data-rail-pressure={String(row.railPressure)}>{row.railPressure}</span>
              </Cell>
              <TextCell label="Rail surfaces" value={row.railSurfaces.join(", ") || "none"} />
              <Cell label="Safety coverage">
                <span data-safety-coverage={row.safetyCoverage}>{row.safetyCoverage}</span>
              </Cell>
            </tr>
          ))}
        </AdminTable>
      </Panel>
    </div>
  );
}

export async function CompetitorsTab() {
  if (adminFixtureMode()) return <CompetitorsView data={fixtureCompetitors()} />;
  // The panel is the last week by definition, so the read asks for seven days and the page's window
  // control is not applied here.
  const data = await readCompetitors(new Date());
  return <CompetitorsView data={data} />;
}

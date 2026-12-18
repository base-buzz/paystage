import { AdminTable, FigureGrid, Panel } from "@/components/admin/tabs/parts";
import { formatInteger } from "@/lib/admin-format";
import type { OldestClaimRead } from "@/lib/admin-machine";
import {
  assertMergeFigureBaseRef,
  assertMergeHealthRecord,
  mergeDistribution,
  soleBlockerRows,
  type MergeHealthRecord,
} from "@/lib/merge-health";

/**
 * Merge health on the Machine tab (#1211): the lane population, the split and the sole-blocker table.
 *
 * Every figure is rendered through `MeasuredFigure`, which refuses a missing or local-`main` base ref
 * and stamps the ref on the row. The snapshot is measured by `scripts/gen-admin-merge-health.mjs`
 * against `origin/main`; the oldest claim is the live loop API's `merge_health.claim_age` block.
 */
export function MeasuredFigure({
  id,
  baseRef,
  value,
  label,
}: {
  id: string;
  baseRef: string;
  value: string;
  label: string;
}) {
  assertMergeFigureBaseRef(baseRef);
  return (
    <div className="admin-figure" data-merge-figure={id} data-base-ref={baseRef}>
      <strong data-figure data-value={value} className="admin-figure-value">
        {value}
      </strong>
      <span className="admin-meta" style={{ margin: 0 }}>
        {label}
      </span>
    </div>
  );
}

function claimLabel(claim: OldestClaimRead): string {
  const parts: string[] = [];
  if (claim.claimed !== null) parts.push(`${formatInteger(claim.claimed)} claimed`);
  if (claim.live !== null) parts.push(`${formatInteger(claim.live)} live`);
  if (claim.stale !== null && claim.stale > 0) parts.push(`${formatInteger(claim.stale)} stale`);
  if (claim.cap !== null) parts.push(`cap ${formatInteger(claim.cap)}`);
  return parts.join(", ");
}

export function MergeHealthPanel({
  merge,
  oldestClaim,
}: {
  merge: MergeHealthRecord;
  oldestClaim: OldestClaimRead;
}) {
  const record = assertMergeHealthRecord(merge);
  const baseRef = record.base.ref;
  assertMergeFigureBaseRef(baseRef);
  const baseLabel = `${record.base.ref}@${record.base.sha.slice(0, 12)}`;
  const buckets = record.buckets;
  const distribution = mergeDistribution(record);
  const blockers = soleBlockerRows(record);
  const zeroConflictFiles = record.files.length - blockers.length;
  const oldestValue = oldestClaim.oldestMinutes === null ? "not reported" : `${Math.round(oldestClaim.oldestMinutes)}m`;

  return (
    <>
      <Panel
        id="machine-merge-health"
        title="Merge health"
        meaning="The lane population, the conflict split, and how many lanes are stopped by one file."
        source={`merge-health · base ${baseLabel}`}
        meta={{
          asOf: record.measuredAt,
          window: "current lanes",
          n: record.laneCount,
          nLabel: "lanes",
        }}
        note={`Never measured against local main. A lane conflicted on more than ${record.abandonedAbove} files is labelled abandoned and kept out of merge work.`}
      >
        <FigureGrid>
          <MeasuredFigure id="merge-lanes-total" baseRef={baseRef} value={formatInteger(record.laneCount)} label="lanes total" />
          <MeasuredFigure id="merge-lanes-empty" baseRef={baseRef} value={formatInteger(buckets.empty)} label="empty (0 commits ahead)" />
          <MeasuredFigure
            id="merge-lanes-nonempty"
            baseRef={baseRef}
            value={formatInteger(buckets.populated)}
            label="non-empty"
          />
          <MeasuredFigure
            id="merge-lanes-conflicted"
            baseRef={baseRef}
            value={formatInteger(buckets.conflicted)}
            label="conflicted"
          />
        </FigureGrid>

        <div className="admin-chips" data-merge-distribution data-base-ref={baseRef} aria-label="Conflict split">
          {distribution.map((item) => (
            <span key={item.key} className="admin-chip" data-merge-bucket={item.key} data-base-ref={baseRef} title={item.note}>
              {item.label} <strong>{formatInteger(item.count)}</strong>
            </span>
          ))}
        </div>
        <p className="admin-meta" style={{ margin: 0 }} data-merge-distribution-note>
          {formatInteger(buckets.mergeWork)} lanes of merge work · {formatInteger(buckets.abandoned)} abandoned lanes counted separately
          (not merge work)
        </p>
      </Panel>

      {oldestClaim.state === "ok" ? (
        <Panel
          id="machine-oldest-claim"
          title="Oldest claim"
          meaning="The age of the longest-held claim in the loop store — the lane that may have died without a heartbeat."
          source="loop API /telemetry · merge_health.claim_age"
          meta={{
            asOf: oldestClaim.asOf,
            window: "current claims",
            n: oldestClaim.claimed,
            nLabel: "claimed",
          }}
          note="Live claim age, not a merge-tree measurement."
        >
          <FigureGrid>
            <MeasuredFigure
              id="merge-oldest-claim"
              baseRef={baseRef}
              value={oldestValue}
              label={`oldest claim${claimLabel(oldestClaim) ? ` (${claimLabel(oldestClaim)})` : ""}`}
            />
          </FigureGrid>
        </Panel>
      ) : oldestClaim.state === "not_reported" ? (
        <Panel
          id="machine-oldest-claim"
          title="Oldest claim"
          meaning="The age of the longest-held claim in the loop store — the lane that may have died without a heartbeat."
          source="loop API /telemetry · merge_health.claim_age"
          meta={{ asOf: oldestClaim.asOf, window: "current claims", n: null }}
          note="The loop API answered without merge_health.claim_age, so the oldest claim was not reported."
        >
          <p className="admin-meta" style={{ margin: 0 }}>
            The oldest claim was not reported by the loop API.
          </p>
        </Panel>
      ) : null}

      <Panel
        id="machine-sole-blockers"
        wide
        title="Sole blockers"
        meaning="Files that are the only conflict on at least one lane, sorted by lanes freed."
        source={`merge-health · base ${baseLabel}`}
        meta={{
          asOf: record.measuredAt,
          window: "current lanes",
          n: blockers.length,
          nLabel: "sole-blocker files",
        }}
        note={`Never measured against local main. Ranked by lanes freed (sole blockers); incidence is secondary. ${formatInteger(
          zeroConflictFiles,
        )} other conflicted file(s) have 0 sole blockers and are not ranked — this is not a per-file conflict histogram.`}
      >
        {blockers.length === 0 ? (
          <p className="admin-meta" style={{ margin: 0 }}>
            No conflicted file is the sole blocker of a lane.
          </p>
        ) : (
          <AdminTable head={["File", "Lanes freed", "Conflicted in"]} numeric={["Lanes freed", "Conflicted in"]}>
            {blockers.map((row) => (
              <tr key={row.file} data-base-ref={baseRef} data-sole-blocker-file={row.file}>
                <td data-label="File">
                  <span className="admin-cell-mono" style={{ overflowWrap: "anywhere" }}>
                    {row.file}
                  </span>
                </td>
                <td className="admin-num" data-label="Lanes freed" data-sole-blockers={row.soleBlockers}>
                  {formatInteger(row.soleBlockers)}
                </td>
                <td className="admin-num" data-label="Conflicted in" data-incidence={row.incidence}>
                  {formatInteger(row.incidence)}
                </td>
              </tr>
            ))}
          </AdminTable>
        )}
      </Panel>
    </>
  );
}

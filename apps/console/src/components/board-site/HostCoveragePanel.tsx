import { Fragment } from "react";
import {
  HOST_COVERAGE_SNAPSHOT,
  coverageCaveat,
  coverageDatesNote,
  coverageHeadline,
  coverageHeadlineSegments,
  formatHostCoverageCount,
  sourceSummary,
  type HostCoverageSnapshot,
} from "@/lib/host-coverage";

/**
 * The coverage line (#1299): how many hosts we know across the sources we fetch, beside the census.
 *
 * Each source is named with its host count, how many hosts it carries that the census does not,
 * the other unit it reports (resources, services, endpoints) and its own date, and links to the
 * source. The sentence under the line says the union of the sources we fetch — not a market total.
 * Every number comes from the committed snapshot; nothing here is typed.
 */
export function HostCoveragePanel({ snapshot = HOST_COVERAGE_SNAPSHOT }: { snapshot?: HostCoverageSnapshot }) {
  const headline = coverageHeadline(snapshot);
  const segments = coverageHeadlineSegments(snapshot);
  const datesNote = coverageDatesNote(snapshot);
  return (
    <section className="board-section board-host-coverage" aria-labelledby="host-coverage-heading" data-host-coverage>
      <div className="board-section-head">
        <h2 id="host-coverage-heading">How many hosts we know</h2>
        <span className="board-section-sub">the union of the sources we fetch · not a market total</span>
      </div>

      <p className="board-host-coverage-line" data-host-coverage-line aria-label={headline}>
        {segments.map((segment, index) => (
          <Fragment key={index}>
            {index > 0 ? (
              <>
                {" "}
                <span className="board-host-coverage-sep" aria-hidden="true">
                  {segment.separator}
                </span>{" "}
              </>
            ) : null}
            <span className={index === 0 ? "board-host-coverage-lead" : "board-host-coverage-seg"}>{segment.text}</span>
          </Fragment>
        ))}
      </p>
      {datesNote ? (
        <p className="board-note board-host-coverage-dates" data-host-coverage-dates>
          {datesNote}
        </p>
      ) : null}

      <p className="board-summary board-host-coverage-census" data-host-coverage-census>
        Census: <strong>{formatHostCoverageCount(snapshot.census.hosts)}</strong> hosts in the {snapshot.census.name} on{" "}
        <span className="nowrap">{snapshot.census.date}</span>
        {snapshot.census.payees !== undefined ? (
          <>
            {" "}· <strong>{formatHostCoverageCount(snapshot.census.payees)}</strong> payees in the{" "}
            <span className="nowrap">{snapshot.census.payeeDate ?? snapshot.census.date}</span> supply capture
          </>
        ) : null}{" "}
        ·{" "}
        <a href={snapshot.census.url} rel="nofollow noopener" target="_blank" title={snapshot.census.url}>
          source
        </a>
        {snapshot.census.note ? <span className="board-dim"> — {snapshot.census.note}</span> : null}
      </p>

      <ul className="board-host-coverage-sources" data-host-coverage-sources>
        {snapshot.sources.map((source) => (
          <li key={source.id} data-host-coverage-source={source.id}>
            <a href={source.url} rel="nofollow noopener" target="_blank" title={source.url}>
              {source.name}
            </a>
            <span className="board-host-coverage-meta" title={sourceSummary(source)}>
              <span>
                <strong>{formatHostCoverageCount(source.hosts)}</strong> hosts
              </span>
              <span>
                <strong>{formatHostCoverageCount(source.hostsOutsideCensus)}</strong> outside the census
              </span>
              {(source.counts ?? []).map((count) => (
                <span key={`${source.id}-${count.unit}`}>
                  <strong>{formatHostCoverageCount(count.value)}</strong> {count.unit}
                </span>
              ))}
              <span>dated {source.date}</span>
            </span>
            {source.counts?.some((count) => count.note) ? (
              <span className="board-host-coverage-note">
                {source.counts
                  .filter((count) => count.note)
                  .map((count) => count.note)
                  .join(" · ")}
              </span>
            ) : null}
            {source.attribution ? <span className="board-host-coverage-attribution">{source.attribution}</span> : null}
          </li>
        ))}
      </ul>

      <p className="board-note board-host-coverage-payees" data-host-coverage-payees>
        Payees are reported only where the source publishes a payTo: Coinbase CDP and Circle today. PayAI, x402-list.com
        and the tools atlas list hosts without addresses, so no payee count is printed for them.
      </p>

      <p className="board-note board-host-coverage-caveat" data-host-coverage-caveat>
        {coverageCaveat(snapshot)}
      </p>
      <p className="board-note" data-host-coverage-method>
        {snapshot.method}
      </p>
    </section>
  );
}

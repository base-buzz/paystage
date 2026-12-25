import {
  DISCOVERY_INDEX,
  discoveryIndexRows,
  discoveryOverlapSentence,
  formatDiscoveryCount,
} from "@/lib/discovery-index";

/** The link label is the host; the full endpoint URL stays in the href and title. */
function endpointHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * The two public discovery indexes (#1286).
 *
 * The board shows the three units separately — resources, distinct hosts, distinct payees — beside
 * the index's own reported total and beside our census count, with the fetch date on every row.
 * A resource is not a host and a host is not a payee; no figure here is a merged market size.
 */
export function DiscoveryIndexPanel() {
  const summary = DISCOVERY_INDEX;
  const rows = discoveryIndexRows(summary);
  return (
    <section className="board-section board-discovery" aria-labelledby="discovery-index-heading" data-discovery-index>
      <div className="board-section-head">
        <h2 id="discovery-index-heading">The discovery indexes</h2>
        <span className="board-section-sub">
          fetched {summary.at} · {formatDiscoveryCount(summary.census.hosts)} census hostnames ·{" "}
          {formatDiscoveryCount(summary.census.payees)} census payees
        </span>
      </div>

      <p className="board-summary" data-discovery-index-units>
        {summary.units}
      </p>

      <div className="board-discovery-compare" data-discovery-index-totals>
        <div data-source="observatory" data-captured-at={summary.census.hostAt ?? summary.census.at}>
          <span>Our census hosts</span>
          <strong>{formatDiscoveryCount(summary.census.hosts)}</strong>
          <small>
            <span className="board-discovery-nowrap">snapshot {summary.census.hostAt ?? summary.census.at}</span>
          </small>
        </div>
        <div data-source="observatory" data-captured-at={summary.census.payeeAt ?? summary.census.at}>
          <span>Our census payees</span>
          <strong>{formatDiscoveryCount(summary.census.payees)}</strong>
          <small>
            <span className="board-discovery-nowrap">capture {summary.census.payeeAt ?? summary.census.at}</span>
          </small>
        </div>
        {rows.map((row) => (
          <div key={row.url} data-source="observatory" data-captured-at={summary.at}>
            <span>{row.name} reports</span>
            <strong>{formatDiscoveryCount(row.reportedTotal)}</strong>
            <small>
              resources · <span className="board-discovery-nowrap">fetched {summary.at}</span>
            </small>
          </div>
        ))}
      </div>

      <div className="board-discovery-grid">
        {rows.map((row) => (
          <article className="board-card board-discovery-card" key={row.name} data-discovery-index={row.name}>
            <div className="board-card-head">
              <h3>{row.name}</h3>
              <span className="board-card-sub board-discovery-nowrap">fetched {summary.at}</span>
            </div>
            <dl className="board-facts board-discovery-facts">
              <div>
                <dt>Resources</dt>
                <dd data-source="observatory" data-captured-at={summary.at}>
                  <strong>{formatDiscoveryCount(row.resources)}</strong> distinct URLs ·{" "}
                  <span className="board-discovery-nowrap">index total {formatDiscoveryCount(row.reportedTotal)}</span>
                  {row.duplicatesDropped > 0
                    ? ` · ${formatDiscoveryCount(row.duplicatesDropped)} duplicate row${row.duplicatesDropped === 1 ? "" : "s"} dropped`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>Distinct hosts</dt>
                <dd data-source="observatory" data-captured-at={summary.at}>
                  <strong>{formatDiscoveryCount(row.hosts)}</strong> hostnames
                </dd>
              </div>
              <div>
                <dt>Distinct payees</dt>
                <dd data-source="observatory" data-captured-at={summary.at}>
                  <strong>{formatDiscoveryCount(row.payees)}</strong> lower-cased payTo addresses
                </dd>
              </div>
              <div>
                <dt>Overlap with our census</dt>
                <dd data-source="observatory" data-captured-at={summary.at} data-discovery-overlap>
                  {discoveryOverlapSentence(row)}
                </dd>
              </div>
            </dl>
            <p className="board-note board-discovery-source">
              <a href={row.url} rel="nofollow noopener" target="_blank" title={row.url}>
                {endpointHost(row.url)}
              </a>
            </p>
          </article>
        ))}
      </div>

      <p className="board-note" data-discovery-index-census>
        Our census: {formatDiscoveryCount(summary.census.hosts)} hostnames from the{" "}
        {summary.census.hostAt ?? summary.census.at} observatory capture and{" "}
        {formatDiscoveryCount(summary.census.payees)} payees from the {summary.census.payeeAt ?? summary.census.at}{" "}
        supply capture. In both indexes together, {formatDiscoveryCount(summary.between.resources)} resources,{" "}
        {formatDiscoveryCount(summary.between.hosts)} hosts and {formatDiscoveryCount(summary.between.payees)} payees
        appear in both — counted as an overlap, never added to either index total.
      </p>
    </section>
  );
}

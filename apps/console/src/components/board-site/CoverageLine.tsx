import Link from "next/link";
import { formatDiscoveryCount } from "@/lib/discovery-index";
import { coverageLineData, type CoverageSource } from "@/lib/coverage-line";

function endpointHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** One source row: name, host count, secondary unit, and a link to the source. */
function SourceRow(props: { source: CoverageSource; key?: unknown }) {
  const { source } = props;
  return (
    <div className="coverage-source">
      <div className="coverage-source-main">
        <span className="coverage-source-name">
          <Link href={source.url} rel="nofollow noopener" target="_blank" title={source.url}>
            {source.name}
          </Link>
        </span>
        <span className="coverage-source-count">{formatDiscoveryCount(source.hostCount)}</span>
        <span className="coverage-source-unit">hosts</span>
      </div>
      {source.secondaryCount !== null ? (
        <span className="coverage-source-secondary">
          {formatDiscoveryCount(source.secondaryCount)} {source.secondaryLabel}
        </span>
      ) : null}
      {source.outsideCensus !== null ? (
        <span className="coverage-source-outside">
          {formatDiscoveryCount(source.outsideCensus)} outside census
        </span>
      ) : null}
    </div>
  );
}

/**
 * The coverage line: the union of the sources we fetch, beside our census.
 *
 * It names each source with its host count and a link, states the union and the census,
 * and says explicitly that the union is not the market.
 */
export function CoverageLine() {
  const data = coverageLineData();
  return (
    <section className="board-section board-coverage-line" aria-labelledby="coverage-line-heading">
      <div className="board-section-head">
        <h2 id="coverage-line-heading">Coverage</h2>
        <span className="board-section-sub">the union of the sources we fetch, not the market</span>
      </div>

      <p className="board-coverage-sentence">{data.unionSentence}</p>

      <div className="coverage-numbers">
        <div className="coverage-number coverage-union">
          <span className="coverage-number-label">Union across 5 sources</span>
          <span className="coverage-number-value">{formatDiscoveryCount(data.unionHosts)}</span>
          <span className="coverage-number-date">hosts · {data.unionDate}</span>
        </div>
        <div className="coverage-number coverage-census">
          <span className="coverage-number-label">Our census</span>
          <span className="coverage-number-value">{formatDiscoveryCount(data.censusHosts)}</span>
          <span className="coverage-number-date">hosts · {data.censusDate}</span>
        </div>
        <div className="coverage-number coverage-outside">
          <span className="coverage-number-label">Outside our census</span>
          <span className="coverage-number-value">{formatDiscoveryCount(data.outsideCensus)}</span>
          <span className="coverage-number-date">hosts</span>
        </div>
      </div>

      <div className="coverage-sources">
        <p className="coverage-sources-label">Per-source counts — each links to its source:</p>
        <div className="coverage-sources-list">
          {data.sources.map((source) => (
            <SourceRow key={source.name} source={source} />
          ))}
        </div>
      </div>

      <p className="board-note">
        Each source's host count is the source's own distinct-host figure, fetched at the date
        beside it. The union is the distinct host count across all five sources as recorded on
        {data.unionDate}; when all five source host lists are available in committed artefacts the
        union re-derives, and until then it is quoted and dated. A host is one hostname; a resource
        is one advertised URL; they are not the same unit.
      </p>
    </section>
  );
}

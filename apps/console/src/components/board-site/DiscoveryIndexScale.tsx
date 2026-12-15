import {
  DISCOVERY_INDEXES,
  formatDiscoveryCount,
  hostUnitSentence,
  indexTotalLine,
  threeUnitsSentence,
  type DiscoveryIndexEntry,
  type HostCount,
  ourHostCount,
} from "@/lib/discovery-index";

/**
 * The host count beside the two public discovery indexes (#1284).
 *
 * The board states its unit (host listings / hostnames), prints our count from the committed
 * listings snapshot, and prints each index's resource total with the date it was fetched and the
 * public URL it came from. The sentence under the facts says the three figures are three units,
 * not a contradiction, and that our host count is not the population of x402. Nothing is summed
 * into a single "market size" figure.
 */
export function DiscoveryIndexScale({
  host = ourHostCount(),
  indexes = DISCOVERY_INDEXES,
}: {
  host?: HostCount;
  indexes?: readonly DiscoveryIndexEntry[];
}) {
  return (
    <section className="board-section" aria-labelledby="discovery-scale-heading" data-discovery-index-scale>
      <div className="board-section-head">
        <h2 id="discovery-scale-heading">The scale of x402: three counts, three units</h2>
        <span className="board-section-sub">our host listing count beside the two public discovery indexes</span>
      </div>

      <p className="board-summary" data-discovery-host-unit>
        <strong>What 402board counts:</strong> {hostUnitSentence(host)}
      </p>

      <dl className="board-facts" data-discovery-index-facts>
        <div data-discovery-host-count>
          <dt>
            Our host listings <span className="board-dim">· hostnames</span>
          </dt>
          <dd>
            <strong>{formatDiscoveryCount(host.count)}</strong> host listings · listings capture{" "}
            <span className="nowrap">{host.captureDate}</span> · snapshot generated{" "}
            <span className="nowrap">{host.generatedDate}</span>
          </dd>
        </div>
        {indexes.map((entry) => (
          <div key={entry.id} data-discovery-index={entry.id}>
            <dt>
              {entry.name} <span className="board-dim">· {entry.unit}</span>
            </dt>
            <dd>
              <strong>{formatDiscoveryCount(entry.total)}</strong> {entry.unit} · fetched{" "}
              <span className="nowrap">{entry.fetchedAt.slice(0, 10)}</span>
              {entry.earlierReads?.length ? (
                <span className="board-dim">
                  {" "}
                  (earlier on <span className="nowrap">{entry.earlierReads[0].fetchedAt.slice(0, 10)}</span>:{" "}
                  {formatDiscoveryCount(entry.earlierReads[0].total)} {entry.unit})
                </span>
              ) : null}
              <br />
              <a className="discovery-index-url" href={entry.url} rel="nofollow noopener" title={indexTotalLine(entry)}>
                {entry.url}
              </a>
              <span className="board-dim"> · reads {entry.quote}</span>
            </dd>
          </div>
        ))}
      </dl>

      <p className="board-note" data-discovery-index-sentence>
        {threeUnitsSentence(indexes, host)}
      </p>
      <p className="board-note" data-discovery-index-method>
        Each index total is the response&apos;s <code>pagination.total</code> from one unauthenticated GET of the URL
        beside it on the date shown — no pagination walk, no key, and no merged total across the indexes or our host
        count.
      </p>
    </section>
  );
}

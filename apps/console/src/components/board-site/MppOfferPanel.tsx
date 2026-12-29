import {
  MPP_OFFER,
  formatMppCount,
  mppBoundarySentence,
  mppCensusSentence,
  mppClassCounts,
  mppClassLabel,
  mppSplitSentence,
  type MppOfferRecord,
} from "@/lib/mpp-offer";

/**
 * #1623 — the MPP offer class per MPP service host.
 *
 * The split is the R601 probe's own class per service (2026-12-18), the census line names the
 * mpp-only hosts the x402 census does not hold, and the table makes a mixed host visible: a host
 * with 42 services shows its 42 classed services rather than one flattened label.
 */
export function MppOfferPanel({ record = MPP_OFFER }: { record?: MppOfferRecord }) {
  const counts = mppClassCounts(record);
  const rows = [...record.host_rows].sort(
    (a, b) => b.service_count - a.service_count || a.host.localeCompare(b.host),
  );
  const missed = new Set(record.census.missed);
  return (
    <section className="board-section board-mpp-offer" aria-labelledby="mpp-offer-heading" data-mpp-offer>
      <div className="board-section-head">
        <h2 id="mpp-offer-heading">The MPP services directory, classed by what each service offers</h2>
        <span className="board-section-sub">
          {formatMppCount(record.total)} services · {formatMppCount(record.hosts)} hosts · probe {record.at}
        </span>
      </div>

      <p className="board-summary" data-mpp-split>
        {mppSplitSentence(record)}
      </p>

      <dl className="board-facts board-mpp-facts" data-mpp-classes>
        {counts.map(({ name, count }) => (
          <div key={name} data-mpp-class={name}>
            <dt>{mppClassLabel(name)}</dt>
            <dd data-source="probe" data-captured-at={record.at}>
              <strong>{formatMppCount(count)}</strong> service{count === 1 ? "" : "s"}
            </dd>
          </div>
        ))}
      </dl>

      <p className="board-note" data-mpp-boundary>
        {mppBoundarySentence()}
      </p>
      <p className="board-note" data-mpp-census>
        {mppCensusSentence(record)}
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-mpp-host-table>
          <caption className="board-caption">
            MPP service hosts and the class each of their services answered, largest host first. A host&apos;s class is
            its strongest one; the per-class counts show a host whose services differ. &quot;census: absent&quot; means
            no host on that registrable domain is in the x402 census.
          </caption>
          <thead>
            <tr>
              <th scope="col">Host</th>
              <th scope="col">Services</th>
              <th scope="col">Class</th>
              <th scope="col">Per class</th>
              <th scope="col">x402 census</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.host}
                data-mpp-host={row.host}
                data-mpp-host-class={row.mpp}
                data-mpp-census={row.census_match}
                data-mpp-missed={missed.has(row.host) ? "true" : undefined}
              >
                <td data-label="Host" data-source="probe" data-captured-at={record.at}>
                  <span className="board-seller board-census-host" title={row.host}>
                    {row.host}
                  </span>
                </td>
                <td className="board-num" data-label="Services" data-source="probe" data-captured-at={record.at}>
                  <strong>{formatMppCount(row.service_count)}</strong>
                </td>
                <td data-label="Class" data-source="probe" data-captured-at={record.at}>
                  <span className={`board-mpp-chip board-mpp-chip-${row.mpp}`}>{mppClassLabel(row.mpp)}</span>
                </td>
                <td data-label="Per class" data-source="probe" data-captured-at={record.at}>
                  <span className="board-mpp-breakdown">
                    {counts
                      .filter(({ name }) => row.classes[name] > 0)
                      .map(({ name }) => `${formatMppCount(row.classes[name])} ${name}`)
                      .join(" · ")}
                  </span>
                </td>
                <td data-label="x402 census" data-source="probe" data-captured-at={record.at}>
                  <span className={row.census_match === "absent" ? "board-mpp-absent" : "board-dim"}>
                    {row.census_match === "absent" ? "absent" : row.census_match}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="board-note" data-mpp-missed>
        MPP-only hosts on domains the x402 census does not hold ({formatMppCount(record.census.missed.length)}):{" "}
        {record.census.missed.map((domain) => (
          <code key={domain} className="board-mpp-missed-host">
            {domain}
          </code>
        ))}
      </p>

      <p className="board-note" data-mpp-source>
        Source: <a href={record.directory} rel="nofollow noopener" target="_blank">{record.directory}</a>, probed
        unauthenticated on {record.at}
        {record.probedAt ? ` (${record.probedAt})` : ""}; census match over{" "}
        {formatMppCount(record.census.hosts)} x402 census hostnames. The directory publishes no x402 method field, so
        the class comes from the response, not from the listing.
      </p>
    </section>
  );
}

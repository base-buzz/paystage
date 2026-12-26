import {
  CENSUS_PRICE,
  censusPriceSentence,
  cheapestNetwork,
  formatCensusPriceCount,
  formatCensusUsd,
  pageHigherOutliers,
  widestGapSentence,
  type CensusPriceRecord,
} from "@/lib/census-price-accept";

/**
 * #1705 — the census price field: the seller's 402 accept beside the advertised page price.
 *
 * The 402 accept is the quote. The observatory's `pagePrice` is what a listing advertises, and it
 * is labelled that way in every cell — a reader must never see it presented as the price. The hosts
 * whose figures differ are listed rather than counted, with the page-higher outliers and the
 * page-zero hosts split out, and every host that quotes more than one price by network carries each
 * network's own price.
 */
export function CensusPriceAcceptPanel({ record = CENSUS_PRICE }: { record?: CensusPriceRecord }) {
  const p = record.population;
  const outliers = pageHigherOutliers(record);
  const zeros = record.hosts.filter((row) => row.advertisedUsd === 0 && row.verdict === "page-lower");
  const varying = record.networkVarying.slice(0, 6);
  return (
    <section
      className="board-section board-census-price"
      aria-labelledby="census-price-heading"
      data-census-price-accept
      data-census-price-hosts={p.hostsWithBoth}
      data-census-price-differs={p.differs}
      data-census-price-network-varying={p.networkVarying}
    >
      <div className="board-section-head">
        <h2 id="census-price-heading">The price is the 402 accept, not the advertised figure</h2>
        <span className="board-section-sub">
          {formatCensusPriceCount(p.hostsWithBoth)} hosts hold both figures · capture {record.at ?? "undated"}
        </span>
      </div>

      <p className="board-summary" data-census-price-sentence>
        {censusPriceSentence(record)}
      </p>
      <p className="board-note" data-census-price-unit>
        {record.unit}
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-census-price-table>
          <caption className="board-caption">
            {record.labels.quote} beside {record.labels.advertised} — the widest gaps first. A row here is a
            host whose advertised figure is not one of its 402 amounts.
          </caption>
          <thead>
            <tr>
              <th scope="col">Hostname</th>
              <th scope="col">402 accept (quote)</th>
              <th scope="col">Network</th>
              <th scope="col">Page says (advertised)</th>
              <th scope="col">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {record.hosts.slice(0, 40).map((row) => (
              <tr key={row.host} data-census-price-row={row.host} data-census-price-verdict={row.verdict}>
                <td data-label="Hostname">
                  <span className="board-seller board-census-host" title={row.host}>
                    {row.host}
                  </span>
                </td>
                <td className="board-num" data-label="402 accept (quote)" data-census-price-quote>
                  {formatCensusUsd(row.quoteUsd)}
                </td>
                <td data-label="Network">
                  <span className="board-dim">{row.quoteNetwork ?? "unrecorded"}</span>
                </td>
                <td className="board-num board-dim" data-label="Page says (advertised)" data-census-price-advertised>
                  {formatCensusUsd(row.advertisedUsd)}
                </td>
                <td data-label="Verdict">
                  <span className="board-dim">{record.meanings[row.verdict] ?? row.verdict}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {record.hosts.length > 40 ? (
        <p className="board-note" data-census-price-more>
          {formatCensusPriceCount(record.hosts.length - 40)} more differing hosts are in the committed record.
        </p>
      ) : null}

      <div className="board-table-wrap">
        <table className="board-table" data-census-price-network-table>
          <caption className="board-caption">
            One host, more than one price: each network&apos;s cheapest accept, kept as its own rail rather than
            averaged into one figure.
          </caption>
          <thead>
            <tr>
              <th scope="col">Hostname</th>
              <th scope="col">Advertised</th>
              <th scope="col">Cheapest network</th>
              <th scope="col">Per-network prices</th>
            </tr>
          </thead>
          <tbody>
            {varying.map((row) => {
              const cheapest = cheapestNetwork(row);
              return (
                <tr key={row.host} data-census-price-network-host={row.host}>
                  <td data-label="Hostname">
                    <span className="board-seller board-census-host" title={row.host}>
                      {row.host}
                    </span>
                  </td>
                  <td className="board-num board-dim" data-label="Advertised">
                    {formatCensusUsd(row.advertisedUsd)}
                  </td>
                  <td className="board-num" data-label="Cheapest network">
                    {cheapest ? `${formatCensusUsd(cheapest.minUsd)} on ${cheapest.network}` : "not recorded"}
                  </td>
                  <td data-label="Per-network prices">
                    {row.networks.map((entry) => (
                      <span className="board-dim" key={entry.network} data-census-price-network={entry.network}>
                        {entry.network} {formatCensusUsd(entry.minUsd)}
                      </span>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="board-note" data-census-price-outliers>
        <strong>Page above every accept:</strong> {formatCensusPriceCount(p.pageHigher)} hosts.{" "}
        {outliers.map((row) => `${row.host} (page ${formatCensusUsd(row.advertisedUsd)} vs 402 ${formatCensusUsd(row.quoteUsd)})`).join("; ")}
        {p.pageHigher > outliers.length ? `; and ${formatCensusPriceCount(p.pageHigher - outliers.length)} more.` : "."}
      </p>
      <p className="board-note" data-census-price-zeros>
        <strong>Page says $0:</strong> {formatCensusPriceCount(p.pageZero)} hosts advertised a zero while their 402
        quotes a real amount
        {zeros[0] ? `, e.g. ${zeros[0].host} (402 ${formatCensusUsd(zeros[0].quoteUsd)})` : ""}. A zero is the page&apos;s
        number, never the 402&apos;s.
      </p>
      <p className="board-note" data-census-price-widest-gap>
        {widestGapSentence(record)}
      </p>
    </section>
  );
}

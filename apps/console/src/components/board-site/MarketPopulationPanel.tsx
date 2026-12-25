import {
  MARKET_DENOMINATOR_KINDS,
  MARKET_DENOMINATOR_LABELS,
  MARKET_POPULATION,
  MARKET_SHARES,
  formatMarketCount,
} from "@/lib/market-population";

/**
 * #1136 — the three market denominators, with their definitions, and every share tied to its own
 * denominator and the cell's window.
 *
 * The 2026-12-06 host sweep is a probe population, not a seller population: 5,113 probed → 4,250
 * answered 402 → 4,120 a real (non-zero) payee. 863 probed hosts never returned a 402 and all have
 * a null payTo; 128 answered 402 with a null payTo; the two zero addresses (`api.cleave.fi`,
 * `witan.markets`) are excluded from `realPayee`. Every figure is read from
 * `market-population.generated.json`; no count is typed into this component.
 */
export function MarketPopulationPanel() {
  const window = MARKET_POPULATION.window;
  return (
    <section
      className="bs-section"
      aria-labelledby="market-population"
      data-market-population
      data-measured-on={MARKET_POPULATION.measuredOn}
      data-window={window}
    >
      <h2 id="market-population">The three market denominators</h2>
      <p className="bs-prose">
        The {MARKET_POPULATION.measuredOn} host sweep is a <strong>probe population, not a seller population</strong>.
        Every share names which of these three denominators it divides by and the cell&apos;s window — a share of
        sellers over the {formatMarketCount(MARKET_POPULATION.probed)} probed hosts is not a share of sellers.
      </p>
      <dl className="bs-kv">
        {MARKET_DENOMINATOR_KINDS.map((kind) => (
          <div key={kind} data-market-denominator={kind} data-denominator-value={MARKET_POPULATION[kind]}>
            <dt>
              <code>{kind}</code> — {formatMarketCount(MARKET_POPULATION[kind])} {MARKET_DENOMINATOR_LABELS[kind]}
            </dt>
            <dd>{MARKET_POPULATION.definitions[kind]}</dd>
          </div>
        ))}
      </dl>

      <p className="board-note" data-market-zero-addresses>
        <strong>{formatMarketCount(MARKET_POPULATION.never402)}</strong> probed hosts never returned a 402 and all have a
        null payTo. <strong>{formatMarketCount(MARKET_POPULATION.null402)}</strong> answered 402 with a null payTo.{" "}
        <strong>{MARKET_POPULATION.zeroAddresses.length}</strong> zero-address rows are excluded from{" "}
        <code>realPayee</code> ({MARKET_POPULATION.zeroAddresses.join(", ")}).
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-market-share-table>
          <thead>
            <tr>
              <th scope="col">Measure</th>
              <th scope="col">Count</th>
              <th scope="col">Share, denominator and window</th>
            </tr>
          </thead>
          <tbody>
            {MARKET_SHARES.map((share) => (
              <tr key={share.id}>
                <td>{share.label}</td>
                <td className="board-num">{formatMarketCount(share.numerator)}</td>
                <td>
                  <span
                    data-market-share
                    data-share-id={share.id}
                    data-share-numerator={share.numerator}
                    data-share-pct={share.pct}
                    data-denominator-kind={share.denominatorKind}
                    data-denominator-value={share.denominator}
                    data-window={share.window}
                  >
                    {share.pct} of {formatMarketCount(share.denominator)}{" "}
                    {MARKET_DENOMINATOR_LABELS[share.denominatorKind]} ({share.window})
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="board-note">{MARKET_POPULATION.note}</p>
    </section>
  );
}

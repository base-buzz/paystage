import {
  RANKING_CAPTURE_DATE,
  incomeRanking,
  incomeRankingCaption,
  transferRanking,
  transfersRankingCaption,
} from "@/lib/market-rankings";
import { PAYEE_CLUSTERS } from "@/lib/payee-clusters";
import { TRANSFERS_DEFINITION_CORE } from "@/lib/transfers-index";
import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_BY_HOST, INFLOW_CAVEAT, INFLOW_LABEL, bandFor, money as inflowMoney } from "@/lib/market-inflow";
import { IncomeLargeValueCaveat } from "@/components/IncomeLargeValueCaveat";

/** `$391,432.94` — a payee cluster's de-duplicated 7-day income. */
function money(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

function count(value: number): string {
  return value.toLocaleString("en-US");
}

/**
 * The market in three dimensions (#907), with income counted per payee (#1791).
 *
 * Each ranking is its own section, all three inside one grid, and each heading names the dimension it ranks by. The
 * captions name the population and the capture date, so no two rankings can be read as the same measurement. The
 * listings ranking is the #906 payee catalogue: one row per payee, ranked by host listings — never a seller ranking.
 * The income ranking is one row per payee cluster, de-duplicated: `income7dUsd` repeats the payee's own income on
 * every host sharing it, so a host-level income ranking or total would count one seller several times (R726).
 */
export function MarketRankings() {
  return (
    <section className="board-section" aria-label="The market ranked three ways" data-market-rankings>
      <p className="board-summary" data-market-rankings-scope>
        The market, ranked three ways. Each heading names its dimension and each caption names its population and the
        date it was captured. A listing count is not a seller count: the listings and income rankings are one row per
        payee (the income ranking per payee cluster, de-duplicated), and the transfers ranking is one row per host
        listing.
      </p>
      <div className="board-rankings">
        <SellerCountCatalogue />
        <TransfersRanking />
        <IncomeRanking />
      </div>
    </section>
  );
}

/** Host listings ranked by the observatory's 7-day USDC transfer count, payable population only. */
export function TransfersRanking() {
  const rows = transferRanking();
  return (
    <section
      className="board-section board-ranking"
      aria-labelledby="transfers-ranking-heading"
      data-ranking="transfers"
    >
      <div className="board-section-head">
        <h2 id="transfers-ranking-heading">Ranked by transfers (7-day)</h2>
        <span className="board-section-sub">host listings · capture {RANKING_CAPTURE_DATE}</span>
      </div>
      <p className="board-note" data-transfers-definition>
        <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
      </p>
      <div className="board-table-wrap">
        <table className="board-table" data-ranking-table="transfers">
          <caption className="board-caption" data-ranking-caption>
            {transfersRankingCaption()}
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Host listing</th>
              <th scope="col" title="USDC transfers to the payout address in the observatory's 7-day window.">
                Transfers 7d
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.host}>
                <td className="board-rank" data-source="observatory" data-captured-at={RANKING_CAPTURE_DATE}>
                  {row.rank}
                </td>
                <td data-source="observatory" data-captured-at={RANKING_CAPTURE_DATE}>
                  <span className="board-seller" title={row.host}>
                    {row.host}
                  </span>
                </td>
                <td className="board-num" data-source="observatory" data-captured-at={RANKING_CAPTURE_DATE}>
                  {count(row.value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Payee clusters ranked by de-duplicated income (#1791).
 *
 * The row is a seller unit (a cluster of payees named on the same hosts), not a host listing. A host sharing its
 * payee repeats that payee's income, so the figure in the row is the payee's income, counted once.
 */
export function IncomeRanking() {
  const rows = incomeRanking();
  return (
    <section className="board-section board-ranking" aria-labelledby="income-ranking-heading" data-ranking="income">
      <div className="board-section-head">
        <h2 id="income-ranking-heading">Ranked by {INFLOW_LABEL} (de-duplicated)</h2>
        <span className="board-section-sub">
          payee clusters · capture {PAYEE_CLUSTERS.source.volume.at}
        </span>
      </div>
      <div className="board-table-wrap">
        <table className="board-table" data-ranking-table="income">
          <caption className="board-caption" data-ranking-caption>
            {incomeRankingCaption()}
            <span className="board-dim" data-inflow-caveat style={{ display: "block", marginTop: 4 }}>
              {INFLOW_CAVEAT}
            </span>
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Payee cluster</th>
              <th scope="col" title="Hostnames in the cluster — a footprint, not a multiplier of the income.">
                Hosts
              </th>
              <th scope="col" title="Payees in the cluster — one seller can publish several addresses.">
                Payees
              </th>
              <th scope="col" title="The payee's 7-day USDC inflow, counted once per payee. Repeated on each host sharing the payee; not one figure per host and not settled value.">
                Payee&apos;s {INFLOW_LABEL} 7d
              </th>
              <th scope="col" title="USDC inflow divided by transfers for the host the cluster is named after, against its cheapest advertised call. Not measured when the cluster spans several host rows.">
                Per transfer
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <td className="board-rank" data-source="observatory" data-captured-at={PAYEE_CLUSTERS.source.volume.at}>
                  {row.rank}
                </td>
                <td data-source="observatory" data-captured-at={PAYEE_CLUSTERS.source.volume.at}>
                  <span className="board-seller" title={row.label}>
                    {row.label}
                  </span>
                </td>
                <td className="board-num" data-source="observatory" data-captured-at={PAYEE_CLUSTERS.source.volume.at}>
                  {count(row.hosts)}
                </td>
                <td className="board-num" data-source="observatory" data-captured-at={PAYEE_CLUSTERS.source.volume.at}>
                  {count(row.payees)}
                </td>
                <td className="board-num" data-source="observatory" data-captured-at={PAYEE_CLUSTERS.source.volume.at}>
                  {money(row.value)}
                </td>
                <td className="board-num" data-source="observatory" data-captured-at={PAYEE_CLUSTERS.source.volume.at}>
                  {(() => {
                    const captured = INFLOW_BY_HOST.get(row.label.trim().toLowerCase());
                    if (!captured || Math.abs(captured.income7dUsd - row.value) > 0.01) {
                      return <span className="board-dim">not measured</span>;
                    }
                    const band = bandFor(captured);
                    return (
                      <span data-band={band.status}>
                        {inflowMoney(band.perTransferUsd)}/tx vs {inflowMoney(band.cheapestUsd)} · {band.status}
                      </span>
                    );
                  })()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="board-note" data-income-repeat-sentence>
        <strong>Income is per payee, not per host.</strong> {INCOME_REPEAT_WARNING}
      </p>
      <IncomeLargeValueCaveat className="board-note" />
    </section>
  );
}

import {
  RANKING_CAPTURE_DATE,
  incomeRanking,
  incomeRankingCaption,
  largeValueReceipts,
  payeeReceiptsVsApiSalesDefinition,
  transferRanking,
  transfersRankingCaption,
} from "@/lib/market-rankings";
import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";

/** `$153,898.46` — the observatory's reported income for one host listing. */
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
 * The market in three dimensions (#907).
 *
 * Each ranking is its own section, all three inside one grid, and each heading names the dimension it ranks by. The
 * captions name the population and the capture date, so no two rankings can be read as the same measurement. The
 * listings ranking is the #906 payee catalogue: one row per payee, ranked by host listings — never a seller ranking.
 */
export function MarketRankings() {
  return (
    <section className="board-section" aria-label="The market ranked three ways" data-market-rankings>
      <p className="board-summary" data-market-rankings-scope>
        The market, ranked three ways. Each heading names its dimension and each caption names its population and the
        date it was captured. A listing count is not a seller count: the listings ranking is one row per payee, and the
        transfers and API-sales rankings are one row per host listing. Payee receipts are not API sales: the observatory
        reports all USDC received by the payout address on Base, whatever the source, and a{" "}
        <code>largeValueAddress: true</code> treasury payee is excluded from API sales and named as payee receipts.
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
                <td className="board-rank">{row.rank}</td>
                <td>
                  <span className="board-seller" title={row.host} style={{ overflowWrap: "anywhere" }}>
                    {row.host}
                  </span>
                </td>
                <td className="board-num">{count(row.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Host listings ranked by API sales (the observatory's income excluding largeValueAddress: true treasury payees). */
export function IncomeRanking() {
  const rows = incomeRanking();
  const largeValue = largeValueReceipts();
  return (
    <section className="board-section board-ranking" aria-labelledby="income-ranking-heading" data-ranking="income">
      <div className="board-section-head">
        <h2 id="income-ranking-heading">Ranked by API sales (payable only)</h2>
        <span className="board-section-sub">host listings · API sales, not payee receipts · capture {RANKING_CAPTURE_DATE}</span>
      </div>
      <div className="board-table-wrap">
        <table className="board-table" data-ranking-table="income">
          <caption className="board-caption" data-ranking-caption style={{ overflowWrap: "anywhere" }}>
            {incomeRankingCaption()}
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Host listing</th>
              <th
                scope="col"
                style={{ textAlign: "right" }}
                title="The observatory's reported income for the host, payable-only, ranked as API sales: largeValueAddress: true treasury payees are excluded. Not settled value."
              >
                API sales 7d
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.host}>
                <td className="board-rank">{row.rank}</td>
                <td>
                  <span className="board-seller" title={row.host} style={{ overflowWrap: "anywhere" }}>
                    {row.host}
                  </span>
                </td>
                <td className="board-num" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {money(row.value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {largeValue.length > 0 ? (
        <div className="board-caption" data-ranking-large-value-receipts>
          <p>
            <strong>Payee receipts excluded from API sales (largeValueAddress: true):</strong>{" "}
            {largeValue
              .map((row) => `${row.host} ${money(row.payeeReceiptsUsd)} receipts (API sales ${money(row.apiSalesUsd)})`)
              .join("; ")}
            .
          </p>
        </div>
      ) : null}
      <p
        className="board-caption"
        data-ranking-income-definitions
        style={{ overflowWrap: "anywhere", lineHeight: 1.6, margin: "8px 0 0" }}
      >
        {payeeReceiptsVsApiSalesDefinition()}
      </p>
    </section>
  );
}

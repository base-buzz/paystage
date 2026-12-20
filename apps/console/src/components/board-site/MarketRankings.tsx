import {
  RANKING_CAPTURE_DATE,
  incomeRanking,
  incomeRankingCaption,
  transferRanking,
  transfersRankingCaption,
} from "@/lib/market-rankings";
import {
  PAYEE_MARKET,
  leaderboardCaption,
  leaderboardCrossReferenceSentence,
  leaderboardShareSentence,
  mappedSubsetCaveat,
  shareWithUnit,
  shortAddress,
  type PayeeLeaderboardBoard,
} from "@/lib/market-payees";
import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";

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
    <>
      <section className="board-section" aria-label="The market ranked three ways" data-market-rankings>
        <p className="board-summary" data-market-rankings-scope>
          The market, ranked three ways. Each heading names its dimension and each caption names its population and the
          date it was captured. A listing count is not a seller count: the listings ranking is one row per payee, and the
          transfers and income rankings are one row per host listing.
        </p>
        <div className="board-rankings">
          <SellerCountCatalogue />
          <TransfersRanking />
          <IncomeRanking />
        </div>
      </section>
      <PayeeLeaderboards />
    </>
  );
}

/**
 * The market's two payee leaderboards (#1133): revenue in USD income and volume in USDC transferred.
 *
 * They are separate measurements, never a blended score. Each board prints its own top-1 and top-10 share with
 * its unit attached, names the other board's leader and the rank that leader holds here, and carries the
 * mapped-subset caveat. The numbers are read from the payee artefact, not retyped.
 */
export function PayeeLeaderboards() {
  const { revenue, volume } = PAYEE_MARKET.leaderboards;
  return (
    <section className="board-section" aria-label="The market's two payee leaderboards" data-payee-rankings>
      <div className="board-section-head">
        <h2>The market&apos;s two payee leaderboards</h2>
        <span className="board-section-sub">
          payees · sweep {PAYEE_MARKET.sources.payeeSweep.sweepDate} · capture {PAYEE_MARKET.sources.volume.captureAt}
        </span>
      </div>
      <p className="board-summary" data-payee-rankings-scope>
        Revenue is <strong>{revenue.unit}</strong>; volume is <strong>{volume.unit}</strong>. The two orders disagree —
        the largest payee by revenue is not the largest by volume — so each board stays separate and names the
        other&apos;s leader. There is no blended score: the divergence is the measurement. Both are the
        observatory&apos;s reported 7-day figures — a relative index, not settled value (R169).
      </p>
      <p className="board-note" data-payee-rankings-caveat>
        {mappedSubsetCaveat()}
      </p>
      <div className="board-rankings board-rankings-payee">
        <PayeeLeaderboard board={revenue} />
        <PayeeLeaderboard board={volume} />
      </div>
    </section>
  );
}

function payeeValue(board: PayeeLeaderboardBoard, value: number): string {
  return board.label === "revenue" ? money(value) : count(value);
}

function PayeeLeaderboard({ board }: { board: PayeeLeaderboardBoard }) {
  const headingId = `${board.label}-payee-ranking-heading`;
  return (
    <section
      className="board-section board-ranking"
      aria-labelledby={headingId}
      data-payee-ranking={board.label}
      data-payee-ranking-unit={board.unit}
    >
      <div className="board-section-head">
        <h2 id={headingId}>
          Ranked by {board.label} ({board.unit}, 7-day)
        </h2>
        <span className="board-section-sub">
          payees · capture {PAYEE_MARKET.sources.volume.captureAt}
        </span>
      </div>
      <p className="board-summary" data-payee-ranking-shares>
        {leaderboardShareSentence(board)}
      </p>
      <p className="board-note" data-payee-ranking-crossref>
        {leaderboardCrossReferenceSentence(board)}
      </p>
      <div className="board-table-wrap">
        <table className="board-table" data-payee-ranking-table={board.label}>
          <caption className="board-caption" data-payee-ranking-caption>
            {leaderboardCaption(board)}
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Payee</th>
              <th
                scope="col"
                title={
                  board.label === "volume"
                    ? `Each payee's own ${TRANSFERS_INDEX_LABEL} in the 7-day window.`
                    : `Each payee's own ${board.unit} in the 7-day window.`
                }
              >
                {board.unit}
              </th>
              <th scope="col" title={`This payee's share of the total ${board.unit} across all payees.`}>
                Share of {board.unit}
              </th>
            </tr>
          </thead>
          <tbody>
            {board.top.map((row) => (
              <tr key={row.address}>
                <td className="board-rank">{row.rank}</td>
                <td>
                  <span className="board-seller" title={row.address}>
                    {shortAddress(row.address)}
                  </span>
                </td>
                <td className="board-num">{payeeValue(board, board.label === "revenue" ? row.incomeUsd : row.transfers7d)}</td>
                <td className="board-num">{shareWithUnit(row.share, board.unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
                  <span className="board-seller" title={row.host}>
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

/** Host listings ranked by the observatory's reported income, payable population only. */
export function IncomeRanking() {
  const rows = incomeRanking();
  return (
    <section className="board-section board-ranking" aria-labelledby="income-ranking-heading" data-ranking="income">
      <div className="board-section-head">
        <h2 id="income-ranking-heading">Ranked by income (payable only)</h2>
        <span className="board-section-sub">host listings · capture {RANKING_CAPTURE_DATE}</span>
      </div>
      <div className="board-table-wrap">
        <table className="board-table" data-ranking-table="income">
          <caption className="board-caption" data-ranking-caption>
            {incomeRankingCaption()}
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Host listing</th>
              <th scope="col" title="The observatory's reported income for the host, payable-only. Not settled value.">
                Income 7d
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.host}>
                <td className="board-rank">{row.rank}</td>
                <td>
                  <span className="board-seller" title={row.host}>
                    {row.host}
                  </span>
                </td>
                <td className="board-num">{money(row.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

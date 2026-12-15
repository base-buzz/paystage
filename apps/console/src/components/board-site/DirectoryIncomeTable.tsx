import {
  DIRECTORY_INCOME,
  directoryIncomeTotals,
  incomeDate,
  type DirectoryIncomeRow,
} from "@/lib/directory-income";

function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

/**
 * R394's directory-income table (#1288).
 *
 * Six paid x402 directories, each row carrying the decoded 402 payTo and the USDC that reached it on Base mainnet in
 * one seven-day window. Every figure comes from `directory-income.json`; the sentence and the footnote are the
 * finding, and the footnote states why the census's own seven-day figures are different numbers rather than
 * contradictions. It is not a claim that the directories are failing: all six were paid in the window.
 */
export function DirectoryIncomeTable() {
  const data = DIRECTORY_INCOME;
  const totals = directoryIncomeTotals(data);

  return (
    <section className="board-section" aria-labelledby="directory-income-heading" data-directory-income>
      <div className="board-section-head">
        <h2 id="directory-income-heading">The directory-income table — six paid x402 directories</h2>
        <span className="board-section-sub">
          {formatCount(totals.transfers)} transfers · {formatUsd(totals.usdc)} · 7 days to {incomeDate(data.asOf)}
        </span>
      </div>
      <p className="board-summary" data-directory-income-finding>
        {totals.allPaid ? `All ${totals.directories} directories received USDC in the window. ` : null}
        The money is in submissions and services: <strong>the read toll is the smallest line</strong>.
      </p>
      <div className="board-table-wrap">
        <table className="board-table" data-directory-income-table>
          <caption className="board-caption">
            Seven days: {data.window.start} → {data.window.end} ({formatCount(data.window.blocks)} Base blocks).{" "}
            {data.measurement} ({data.asset}, {data.network}).
          </caption>
          <thead>
            <tr>
              <th scope="col">Host</th>
              <th scope="col">How it charges</th>
              <th scope="col">payTo (decoded 402)</th>
              <th scope="col" title="USDC Transfer count to this host's decoded payTo in the 7-day window.">
                Transfers 7d
              </th>
              <th scope="col" title="Distinct payer wallets in the window; a wallet is not a buyer.">
                Payers
              </th>
              <th scope="col" title="USDC transferred to this host's decoded payTo in the 7-day window.">
                USDC 7d
              </th>
            </tr>
          </thead>
          <tbody>
            {data.directories.map((row) => (
              <DirectoryIncomeRowView key={row.host} row={row} />
            ))}
          </tbody>
          <tfoot>
            <tr className="board-directory-income-total" data-directory-income-total>
              <td>Total</td>
              <td>{formatCount(totals.directories)} directories</td>
              <td>—</td>
              <td className="board-num">{formatCount(totals.transfers)}</td>
              <td>—</td>
              <td className="board-num">{formatUsd(totals.usdc)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="board-note" data-directory-income-footnote>
        <strong>Footnote.</strong> The census&apos;s 7-day figures differ because the census attributes across
        addresses and networks from its own capture; these figures are one token (USDC) on one network (Base
        mainnet, <code>{data.network}</code>) to each host&apos;s decoded payTo in one 7-day window.
      </p>
      <ul className="board-note board-directory-income-caveats">
        {data.caveats.map((caveat) => (
          <li key={caveat}>{caveat}</li>
        ))}
      </ul>
      <p className="board-note">
        Source: {data.source} · date {incomeDate(data.asOf)} · one payTo per host, so a host with other addresses or
        networks can show more elsewhere.
      </p>
    </section>
  );
}

function DirectoryIncomeRowView({ row }: { row: DirectoryIncomeRow }) {
  return (
    <tr data-directory-host={row.host}>
      <td>
        <a className="board-seller" href={`https://${row.host}`} rel="nofollow noopener">
          {row.host}
        </a>
      </td>
      <td className="board-directory-income-how">{row.howItCharges}</td>
      <td>
        <a
          className="board-payto"
          href={`https://basescan.org/address/${row.payTo}`}
          target="_blank"
          rel="noopener noreferrer"
          title={row.payTo}
        >
          <code>{row.payTo}</code>
        </a>
      </td>
      <td className="board-num">{formatCount(row.transfers)}</td>
      <td className="board-num">{formatCount(row.payers)}</td>
      <td className="board-num">{formatUsd(row.usdc)}</td>
    </tr>
  );
}

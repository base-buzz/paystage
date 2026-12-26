import {
  DIRECTORY_INCOME,
  directoryIncomeTotals,
  incomeDate,
  selfPaymentRows,
  type DirectoryIncomeRow,
} from "@/lib/directory-income";

function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function formatShare(percent: number): string {
  return `${Math.round(percent)}%`;
}

/**
 * R394's directory-income table (#1288) with R401's payer overlap, concentration and self-payment read (#1314).
 *
 * Six paid x402 directories, each row carrying the decoded 402 payTo and the USDC that reached it on Base mainnet in
 * one seven-day window, plus how many payers also paid another directory, the top payer's share of the row, and
 * whether a payer address is the directory's own payTo. Every figure comes from `directory-income.json`; the sentence,
 * the overlap line and the caveats carry the finding. It is not a claim about who the payers are: a payer is a wallet
 * address on a Transfer event, not a person or an agent.
 */
export function DirectoryIncomeTable() {
  const data = DIRECTORY_INCOME;
  const totals = directoryIncomeTotals(data);
  const overlap = data.overlap;
  const selfRows = selfPaymentRows(data);
  const capturedAt = incomeDate(data.asOf);
  const selfSentence =
    selfRows.length > 0
      ? ` ${formatCount(totals.selfPayments)} self-payment row${totals.selfPayments === 1 ? "" : "s"}: ${selfRows
          .map(
            (row) =>
              `${row.host}'s own payTo paid itself ${formatUsd(row.selfPaymentUsd ?? 0)} across ${formatCount(
                row.selfPaymentTransfers ?? 0,
              )} transfers`,
          )
          .join("; ")}.`
      : " No self-payment in the window.";

  return (
    <section className="board-section" aria-labelledby="directory-income-heading" data-directory-income>
      <div className="board-section-head">
        <h2 id="directory-income-heading">The directory-income table — six paid x402 directories</h2>
        <span className="board-section-sub">
          {formatCount(totals.transfers)} transfers · {formatUsd(totals.usdc)} ·{" "}
          {formatCount(overlap.distinctPayers)} payers · 7 days to {incomeDate(data.asOf)}
        </span>
      </div>
      <p className="board-summary" data-directory-income-finding>
        {totals.allPaid ? `All ${totals.directories} directories received USDC in the window. ` : null}
        The money is in submissions and services: <strong>the read toll is the smallest line</strong>.
      </p>
      <p className="board-summary board-directory-income-overlap" data-directory-income-overlap>
        <strong>Overlap:</strong> no buyer cohort yet — {formatCount(overlap.payersInMoreThanOneDirectory)} of{" "}
        {formatCount(overlap.distinctPayers)} payers pay more than one, together{" "}
        {formatUsd(overlap.multiDirectoryTotalUsd)} (largest{" "}
        {formatUsd(overlap.largestMultiDirectoryPayerUsd)}; no wallet pays all six).{selfSentence}
      </p>
      <p className="board-note board-directory-income-payer-definition" data-directory-income-payer-definition>
        <strong>A payer is a wallet, not a person.</strong> It is the <code>from</code> address on a Base USDC{" "}
        <code>Transfer</code> to the host&apos;s payTo; one wallet can be an agent, a person or a script. The counts
        are addresses, not people.
      </p>
      <p className="board-caption" data-directory-income-window>
        Seven days: {data.window.start} → {data.window.end} ({formatCount(data.window.blocks)} Base blocks).{" "}
        {data.measurement} ({data.asset}, {data.network}).
      </p>
      <div className="board-table-wrap board-directory-income-wrap">
        <table className="board-table board-directory-income-table" data-directory-income-table>
          <thead>
            <tr>
              <th scope="col">Host</th>
              <th scope="col">How it charges</th>
              <th scope="col">payTo (decoded 402)</th>
              <th scope="col" className="board-col-num" title="USDC Transfer count to this host's decoded payTo in the 7-day window.">
                Transfers 7d
              </th>
              <th scope="col" className="board-col-num" title="Distinct payer wallets in the window; a wallet is not a person.">
                Payers
              </th>
              <th
                scope="col"
                className="board-col-num"
                title="Of this row's payers, how many also paid at least one other directory in the window. Not summed: one wallet can appear in several rows."
              >
                Payers &gt;1 directory
              </th>
              <th
                scope="col"
                className="board-col-num"
                title="Share of this host's USDC in the window paid by its single largest payer wallet."
              >
                Top-payer share
              </th>
              <th
                scope="col"
                className="board-col-flag"
                title="Yes when one payer address equals this host's own payTo — a payment to itself."
              >
                Self-payment
              </th>
              <th scope="col" className="board-col-num" title="USDC transferred to this host's decoded payTo in the 7-day window.">
                USDC 7d
              </th>
            </tr>
          </thead>
          <tbody>
            {data.directories.map((row) => (
              <DirectoryIncomeRowView key={row.host} row={row} capturedAt={capturedAt} />
            ))}
          </tbody>
          <tfoot>
            <tr className="board-directory-income-total" data-directory-income-total>
              <td data-source="settlements-index" data-captured-at={capturedAt} className="board-directory-income-total-label">Total</td>
              <td data-source="settlements-index" data-captured-at={capturedAt} className="board-directory-income-total-label">{formatCount(totals.directories)} directories</td>
              <td data-source="settlements-index" data-captured-at={capturedAt} data-label="payTo" data-empty="true">—</td>
              <td data-source="settlements-index" data-captured-at={capturedAt} className="board-num board-col-num" data-label="Transfers 7d">{formatCount(totals.transfers)}</td>
              <td data-source="settlements-index" data-captured-at={capturedAt}
                className="board-num board-col-num"
                data-label="Payers"
                title="Distinct payer wallets across all six rows; the per-row counts sum to more because one wallet can pay several directories."
              >
                {formatCount(overlap.distinctPayers)} distinct
              </td>
              <td data-source="settlements-index" data-captured-at={capturedAt}
                className="board-num board-col-num"
                data-label="Payers >1 directory"
                title="Distinct wallets that pay more than one directory across all six rows; the per-row counts are not summed because one wallet can appear in several rows."
              >
                {formatCount(overlap.payersInMoreThanOneDirectory)}
              </td>
              <td data-source="settlements-index" data-captured-at={capturedAt} className="board-col-num" data-label="Top-payer share" data-empty="true">—</td>
              <td data-source="settlements-index" data-captured-at={capturedAt}
                className="board-col-flag"
                data-label="Self-payment"
                title="Rows with a self-payment: a payer address equal to that host's own payTo."
              >
                {formatCount(totals.selfPayments)}
              </td>
              <td data-source="settlements-index" data-captured-at={capturedAt} className="board-num board-col-num" data-label="USDC 7d">{formatUsd(totals.usdc)}</td>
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
        Source: {data.source} ({data.overlap.source}) · date {incomeDate(data.asOf)} · one payTo per host, so a host
        with other addresses or networks can show more elsewhere.
      </p>
    </section>
  );
}

function DirectoryIncomeRowView({ row, capturedAt }: { row: DirectoryIncomeRow; capturedAt: string }) {
  const selfTitle = row.selfPayment
    ? `One payer is this host's own payTo: ${formatUsd(row.selfPaymentUsd ?? 0)} across ${formatCount(
        row.selfPaymentTransfers ?? 0,
      )} transfers. A payment to itself, not proof of intent.`
    : "No payer address equals this host's own payTo.";

  return (
    <tr data-directory-host={row.host}>
      <td data-source="settlements-index" data-captured-at={capturedAt} data-label="Host">
        <a className="board-seller" href={`https://${row.host}`} rel="nofollow noopener">
          {row.host}
        </a>
      </td>
      <td data-source="settlements-index" data-captured-at={capturedAt} className="board-directory-income-how" data-label="How it charges">{row.howItCharges}</td>
      <td data-source="settlements-index" data-captured-at={capturedAt} data-label="payTo (decoded 402)">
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
      <td data-source="settlements-index" data-captured-at={capturedAt} className="board-num board-col-num" data-label="Transfers 7d">{formatCount(row.transfers7d)}</td>
      <td data-source="settlements-index" data-captured-at={capturedAt} className="board-num board-col-num" data-label="Payers">{formatCount(row.payers7d)}</td>
      <td data-source="settlements-index" data-captured-at={capturedAt}
        className="board-num board-col-num"
        data-label="Payers >1 directory"
        title={`${formatCount(row.payersInMoreThanOneDirectory)} of ${formatCount(
          row.payers7d,
        )} payers also paid another directory in the window.`}
      >
        {formatCount(row.payersInMoreThanOneDirectory)}
      </td>
      <td data-source="settlements-index" data-captured-at={capturedAt}
        className="board-num board-col-num"
        data-label="Top-payer share"
        data-top-payer-share={row.topPayerSharePct}
        title={`This host's single largest payer wallet paid ${formatShare(row.topPayerSharePct)} of its USDC in the window.`}
      >
        {formatShare(row.topPayerSharePct)}
      </td>
      <td data-source="settlements-index" data-captured-at={capturedAt}
        className="board-col-flag"
        data-label="Self-payment"
        data-self-payment={row.selfPayment ? "true" : "false"}
      >
        <span
          className={row.selfPayment ? "board-directory-income-self-flag" : "board-dim"}
          title={selfTitle}
        >
          {row.selfPayment ? "yes" : "—"}
        </span>
      </td>
      <td data-source="settlements-index" data-captured-at={capturedAt} className="board-num board-col-num" data-label="USDC 7d">{formatUsd(row.usdc)}</td>
    </tr>
  );
}

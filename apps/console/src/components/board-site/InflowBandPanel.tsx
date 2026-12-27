import {
  INCOME7DUSD_DEFINITION,
  INFLOW_CAPTURE_DATE,
  INFLOW_LABEL,
  bandFor,
  bandSentence,
  count,
  inflowExclusionSentence,
  inflowTotals,
  money,
  nonReceivableInflowList,
  perTransferLabel,
  topInflowRows,
  topInflowSentence,
} from "@/lib/market-inflow";
import { TRANSFERS_DEFINITION_CORE, TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { MARKET_OVER_CAP_DATE, MARKET_OVER_CAP_HEADLINE, marketOverCapSentence } from "@/lib/market-over-cap";

/**
 * **The income is USDC inflow, not x402 revenue (#1792).**
 *
 * `income7dUsd` counts every USDC receipt to a payout address, whatever the source. This panel puts the
 * per-transfer average beside each top income, with the host's own advertised price, so a reader can
 * see which rows are x402-scale and which are general inflows. Every number is derived from the
 * committed 2026-12-20 capture by `market-inflow.ts`; nothing is typed here.
 *
 * The band is the only testable per-host comparison we have: an average far above the advertised price
 * cannot be an x402 call at that price. It is a screen, not a chain read — a transfer could still be a
 * non-x402 deposit at a host whose average happens to sit in band, so the table says what it can and
 * cannot prove.
 */
export function InflowBandPanel() {
  const totals = inflowTotals();
  const rows = topInflowRows(8);
  const inBandShare = totals.inBandShareOfDeduped === null ? "not measured" : `${(totals.inBandShareOfDeduped * 100).toFixed(2)}%`;
  return (
    <section className="board-section" aria-labelledby="inflow-band-heading" data-inflow-band data-capture={INFLOW_CAPTURE_DATE}>
      <div className="board-section-head">
        <h2 id="inflow-band-heading">The income is {INFLOW_LABEL}, not x402 revenue</h2>
        <span className="board-section-sub">
          per-transfer avg vs price · capture {INFLOW_CAPTURE_DATE}
        </span>
      </div>

      <p className="board-summary" data-inflow-statement>
        {topInflowSentence()}
      </p>

      <p className="board-note" data-income-exclusion>
        <strong>Non-receivable payees are not income.</strong> {inflowExclusionSentence()}. The excluded rows:{" "}
        <span data-income-excluded-list>{nonReceivableInflowList()}</span>.
      </p>

      <p className="board-note" data-inflow-definition data-inflow-caveat>
        <strong>What the field is.</strong> {INCOME7DUSD_DEFINITION}. It includes non-x402 inflows: a deposit,
        treasury move or airdrop lands in the same USDC balance as a paid call, and the observatory publishes no
        field that separates them. The band below is the only per-host test we can make: the average transfer is
        compared with the cheapest call the host advertises.
      </p>

      {/* #1854 / R822: the price band's over-cap rule. The quote is the price signed; the guard warns and never clamps. */}
      <p className="board-note" data-over-cap-rule data-over-cap-date={MARKET_OVER_CAP_DATE}>
        <strong>{MARKET_OVER_CAP_HEADLINE}.</strong> {marketOverCapSentence()}
      </p>
      <p className="board-note" data-transfers-definition>
        <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-inflow-table>
          <caption className="board-caption">
            The top {rows.length} payable hosts by inflow, one row per distinct inflow value, because the observatory
            repeats a payee&apos;s value on each host that shares it. {count(totals.distinctIncomeValues)} distinct values across{" "}
            {count(totals.hosts)} host rows in all.
          </caption>
          <thead>
            <tr>
              <th scope="col">Host listing</th>
              <th scope="col" title="The observatory's 7-day USDC inflow, repeated on each host that shares the payee.">
                {INFLOW_LABEL} 7d
              </th>
              <th scope="col" title="The observatory's reported 7-day transfer count; not an x402 call count.">
                {TRANSFERS_INDEX_LABEL}
              </th>
              <th scope="col" title="Inflow divided by transfers, compared with the host's cheapest advertised call.">
                Per transfer vs advertised
              </th>
              <th scope="col">Band</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const band = bandFor(row);
              return (
                <tr key={row.host} data-row-key={row.host} data-band={band.status}>
                  <td data-label="Host listing" data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
                    <a className="board-seller" href={`https://${row.host}`} rel="nofollow noopener">
                      {row.host}
                    </a>
                  </td>
                  <td className="board-num" data-label="USDC inflow 7d" data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
                    {money(row.income7dUsd)}
                  </td>
                  <td className="board-num" data-label="Transfers 7d" data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
                    {count(row.transfers7d)}
                  </td>
                  <td className="board-num" data-label="Per transfer vs advertised" data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
                    {perTransferLabel(row)}
                  </td>
                  <td data-band-cell={band.status} data-label="Band" data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
                    <span className={band.status === "in-band" ? "board-cat" : band.status === "above-band" ? "board-flag" : "board-dim"}>
                      {band.status}
                    </span>
                    <span className="board-band-note">{bandSentence(row)}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <dl className="board-facts" data-inflow-totals>
        <div>
          <dt>Hosts priced</dt>
          <dd data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
            <strong>{count(totals.pricedHosts)}</strong> of {count(totals.hosts)} carry an advertised price; {count(totals.unpricedHosts)} stay
            unpriced rather than assumed in band.
          </dd>
        </div>
        <div>
          <dt>In band</dt>
          <dd data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
            <strong>{count(totals.inBandHosts)}</strong> hosts average at or below their price ({(totals.inBandHosts / Math.max(1, totals.pricedHosts) * 100).toFixed(1)}%),
            carrying {money(totals.inBandIncomeUsd)} of inflow over {count(totals.inBandTransfers)} transfers.
          </dd>
        </div>
        <div>
          <dt>Above band</dt>
          <dd data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
            <strong>{count(totals.aboveBandHosts)}</strong> average above their price: their inflow is larger than x402 payments at the
            advertised price.
          </dd>
        </div>
        <div>
          <dt>In-band share</dt>
          <dd data-source="observatory" data-captured-at={INFLOW_CAPTURE_DATE}>
            <strong>{inBandShare}</strong> of the {money(totals.dedupedUsd)} per-payee inflow sits in hosts at or below their price.
          </dd>
        </div>
      </dl>
      <p className="board-note" data-income-repeat-sentence>
        {INCOME_REPEAT_WARNING} The deduplicated inflow is {money(totals.dedupedUsd)} over {count(totals.distinctIncomeValues)} distinct values, not the{" "}
        {money(totals.summedUsd)} a sum over {count(totals.hosts)} host rows gives. The band compares an average with a
        price, so it can rule a host out and never rule a transfer in: in band means consistent with x402, not proven to be one.
      </p>
    </section>
  );
}

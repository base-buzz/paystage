import { formatUtc, type MarketView } from "@/lib/board-model";
import {
  STELLAR_RECEIPTS,
  assertStellarReceiptsPublishable,
  formatStellarCount,
} from "@/lib/stellar-receipts";

/**
 * **Stellar USDC receipts beside the Base-USDC demand (#1610, R581).**
 *
 * The board's Base-mainnet demand figure is a 7-day index. On Stellar the 11 payees' USDC receipts are
 * Soroban `invoke_host_function` SAC transfers read from Horizon `asset_balance_changes`, not classic
 * `payment` ops — a classic-only reader returns 0 USDC for most of the payees. The two columns sit side
 * by side and are never summed: the amount is not the offer price, the receipts are concentrated, and
 * this is a count of receipts, not paid calls.
 */
export function StellarReceiptsPanel({ market }: { market: MarketView }) {
  assertStellarReceiptsPublishable();
  const r = STELLAR_RECEIPTS;
  const first = r.dominantSenders[0];
  const second = r.dominantSenders[1];
  const horizon = r.evidence.horizon;
  const readOn = formatUtc(market.now).slice(0, 10);

  return (
    <section
      className="board-section board-stellar-receipts"
      aria-labelledby="stellar-receipts-heading"
      data-source="probe"
      data-captured-at={r.measuredOn}
      data-stellar-receipts
      data-stellar-asof={r.measuredOn}
      data-stellar-transfers={r.totals.transfers}
      data-stellar-usdc={r.totals.usdcDisplay}
      data-stellar-senders={r.totals.distinctSenders}
      data-stellar-classic-only-zero={r.classicOnly.payeesZero}
    >
      <div className="board-section-head">
        <h2 id="stellar-receipts-heading">Stellar USDC receipts beside Base demand</h2>
        <span className="board-section-sub">
          Horizon pubnet read <time dateTime={r.readAt}>{r.measuredOn}</time> · {r.network}
        </span>
      </div>
      <p className="board-summary" data-stellar-headline>
        {r.copy.headline}
      </p>

      <div
        data-stellar-columns
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 16,
          marginTop: 14,
        }}
      >
        <div className="board-card" data-base-demand-column>
          <h3 style={{ margin: "0 0 10px", fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase" }}>
            Base mainnet · USDC demand
          </h3>
          <dl className="board-facts">
            <div>
              <dt>Our index, 7d</dt>
              <dd data-source="settlements-index" data-captured-at={readOn}>
                <strong>{formatStellarCount(market.summary.indexSettlements7d)}</strong> Base-mainnet USDC settlements
                in our index; <strong>{formatStellarCount(market.summary.indexAttributed7d)}</strong> joined a market
                host by payee
              </dd>
            </div>
            <div>
              <dt>Window</dt>
              <dd data-source="observatory" data-captured-at={market.source.capturedOn}>
                {market.source.windowDays} days · listings captured {market.source.capturedOn}
              </dd>
            </div>
            <div>
              <dt>Scope</dt>
              <dd data-source="settlements-index" data-captured-at={readOn}>
                Base mainnet (<code>eip155:8453</code>), USDC only — the board&apos;s existing demand figure, not a
                chain-complete market total.
              </dd>
            </div>
          </dl>
          <p className="board-note" data-base-demand-label>
            {r.copy.baseBeside}
          </p>
        </div>

        <div className="board-card" data-stellar-receipts-column>
          <h3 style={{ margin: "0 0 10px", fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase" }}>
            Stellar pubnet · USDC receipts
          </h3>
          <dl className="board-facts">
            <div>
              <dt>Transfers</dt>
              <dd data-source="probe" data-captured-at={r.measuredOn}>
                <strong data-stellar-transfers>{formatStellarCount(r.totals.transfers)}</strong>
              </dd>
            </div>
            <div>
              <dt>USDC received</dt>
              <dd data-source="probe" data-captured-at={r.measuredOn}>
                <strong data-stellar-usdc>{r.totals.usdcDisplay}</strong> USDC
              </dd>
            </div>
            <div>
              <dt>Distinct senders</dt>
              <dd data-source="probe" data-captured-at={r.measuredOn}>
                <strong data-stellar-senders>{formatStellarCount(r.totals.distinctSenders)}</strong>
              </dd>
            </div>
            <div>
              <dt>Payees</dt>
              <dd data-source="probe" data-captured-at={r.measuredOn}>
                <strong>{r.totals.payees}</strong>
              </dd>
            </div>
            <div>
              <dt>As of</dt>
              <dd data-source="probe" data-captured-at={r.measuredOn}>
                <time dateTime={r.measuredOn}>{r.measuredOn}</time>
              </dd>
            </div>
            <div>
              <dt>Receipts range</dt>
              <dd data-source="probe" data-captured-at={r.measuredOn}>
                {r.totals.from} to {r.totals.to}
              </dd>
            </div>
          </dl>
          <p
            className="board-note"
            data-stellar-label
            style={{
              marginTop: 10,
              padding: "12px 14px",
              border: "1px solid #6ee7b759",
              borderLeft: "3px solid #6ee7b7",
              borderRadius: 8,
              background: "#6ee7b70f",
              color: "#eceef4",
              fontSize: 12.5,
              lineHeight: 1.55,
            }}
          >
            <strong>{r.copy.label}</strong> (<span data-stellar-short-label>{r.copy.shortLabel}</span>) — the amount is
            not the offer price and the receipts are concentrated.
          </p>
        </div>
      </div>

      <p
        className="board-note"
        data-stellar-dominant-senders
        style={{ marginTop: 12, fontSize: 12.5, lineHeight: 1.65, overflowWrap: "anywhere" }}
      >
        <strong>Two senders drive {r.topTwoSharePct}% of transfers:</strong>
        <br />
        <a
          href={`${horizon}/accounts/${first.address}`}
          title={first.address}
          target="_blank"
          rel="nofollow noopener"
        >
          {first.label}
        </a>{" "}
        <code style={{ overflowWrap: "anywhere", wordBreak: "break-word", fontSize: 11 }}>{first.address}</code> —{" "}
        {first.transfers} transfers / {first.usdcDisplay} USDC to {first.payees} payees.
        <br />
        <a
          href={`${horizon}/accounts/${second.address}`}
          title={second.address}
          target="_blank"
          rel="nofollow noopener"
        >
          {second.label}
        </a>{" "}
        <code style={{ overflowWrap: "anywhere", wordBreak: "break-word", fontSize: 11 }}>{second.address}</code> —{" "}
        {second.transfers} transfers / {second.usdcDisplay} USDC to {second.payees} payee
        {second.payees === 1 ? "" : "s"}.
        <br />
        <span data-stellar-evidence>
          Links open the Horizon accounts; committed capture <code>{r.sourceFile}</code>.
        </span>
      </p>

      <p
        className="board-note"
        data-stellar-demand-caveat
        style={{ fontSize: 12.5, lineHeight: 1.65, overflowWrap: "anywhere" }}
      >
        {r.copy.demandCaveat}
      </p>

      <p
        className="board-note"
        data-stellar-classic-only
        style={{ fontSize: 12.5, lineHeight: 1.65, overflowWrap: "anywhere" }}
      >
        {r.copy.classicOnlySentence}
      </p>
      <p className="board-note" data-stellar-method style={{ fontSize: 12, lineHeight: 1.65, overflowWrap: "anywhere" }}>
        {r.method}
      </p>
      <p
        className="board-note"
        data-stellar-evidence
        style={{ fontSize: 12.5, lineHeight: 1.65, overflowWrap: "anywhere" }}
      >
        Source: <a href={horizon} target="_blank" rel="nofollow noopener">{horizon}</a> · findings{" "}
        <code>{r.researchFile}</code>.
      </p>
    </section>
  );
}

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
  const captureName = r.sourceFile.split("/").pop() ?? r.sourceFile;
  // A caller without a clock (a fixture, a static render) still gets the index's window date, never an invalid date.
  const indexCapturedAt = Number.isFinite(market.now) ? formatUtc(market.now).slice(0, 10) : market.source.capturedOn;

  return (
    <section
      className="board-section board-stellar-receipts"
      aria-labelledby="stellar-receipts-heading"
      data-stellar-receipts
      data-stellar-asof={r.measuredOn}
      data-stellar-transfers={r.totals.transfers}
      data-stellar-usdc={r.totals.usdcDisplay}
      data-stellar-senders={r.totals.distinctSenders}
      data-stellar-classic-only-zero={r.classicOnly.payeesZero}
      data-stellar-monitor-transfers={r.monitorClass.topSix.transfers}
      data-stellar-other-transfers={r.monitorClass.otherSenders.transfers}
      data-stellar-residual-transfers={r.residualSplit.total.transfers}
      data-stellar-residual-usdc={r.residualSplit.total.usdcDisplay}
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
      <p
        className="board-note"
        data-stellar-demand-caveat
        style={{
          marginTop: 12,
          padding: "10px 12px",
          border: "1px solid #f5b54466",
          borderLeft: "3px solid #f5b544",
          borderRadius: 8,
          background: "#f5b54412",
          color: "#eceef4",
          fontSize: 12.5,
          lineHeight: 1.55,
        }}
      >
        {r.copy.demandCaveat}
      </p>

      <div
        data-stellar-columns
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 16,
          marginTop: 14,
          alignItems: "start",
        }}
      >
        <div className="board-card" data-base-demand-column>
          <h3 style={{ margin: "0 0 10px", fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase" }}>
            Base mainnet · USDC demand
          </h3>
          <dl className="board-facts">
            <div>
              <dt>Our index, 7d</dt>
              <dd data-source="settlements-index" data-captured-at={indexCapturedAt}>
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
              <dd data-source="settlements-index" data-captured-at={indexCapturedAt}>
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
              <dd data-source="observatory" data-captured-at={r.measuredOn}>
                <strong data-stellar-transfers>{formatStellarCount(r.totals.transfers)}</strong>
              </dd>
            </div>
            <div>
              <dt>USDC received</dt>
              <dd data-source="observatory" data-captured-at={r.measuredOn}>
                <strong data-stellar-usdc>{r.totals.usdcDisplay}</strong> USDC
              </dd>
            </div>
            <div>
              <dt>Distinct senders</dt>
              <dd data-source="observatory" data-captured-at={r.measuredOn}>
                <strong data-stellar-senders>{formatStellarCount(r.totals.distinctSenders)}</strong>
              </dd>
            </div>
            <div>
              <dt>Payees</dt>
              <dd data-source="observatory" data-captured-at={r.measuredOn}>
                <strong>{r.totals.payees}</strong>
              </dd>
            </div>
            <div>
              <dt>As of</dt>
              <dd data-source="observatory" data-captured-at={r.measuredOn}>
                <time dateTime={r.measuredOn}>{r.measuredOn}</time> · first transfer {r.totals.from}
              </dd>
            </div>
          </dl>
          <p
            className="board-note"
            data-stellar-label
            style={{
              marginTop: 10,
              padding: "10px 12px",
              border: "1px solid #6ee7b759",
              borderLeft: "3px solid #6ee7b7",
              borderRadius: 8,
              background: "#6ee7b70f",
              color: "#eceef4",
              fontSize: 12.5,
              lineHeight: 1.55,
            }}
          >
            <strong>{r.copy.label}.</strong>{" "}
            <span data-stellar-short-label>Short label: {r.copy.shortLabel}</span> — the amount is not the offer price;
            receipts are concentrated.
          </p>

          <div
            data-stellar-monitor-class
            style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #1e222c" }}
          >
            <h4 style={{ margin: "0 0 6px", fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "#b6bdcb" }}>
              Monitor/test class
            </h4>
            <p className="board-note" data-stellar-monitor-sentence style={{ margin: "0 0 8px", fontSize: 12.5, lineHeight: 1.55, textWrap: "pretty" }}>
              {r.copy.monitorClassSentence}
            </p>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {r.monitorClass.wallets.map((wallet) => (
                <li
                  key={wallet.address}
                  data-monitor-wallet={wallet.address}
                  data-monitor-kind={wallet.kind}
                  title={wallet.label}
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "2px 12px",
                    padding: "6px 0",
                    borderBottom: "1px solid #171a22",
                    fontSize: 12,
                    lineHeight: 1.45,
                    color: "#b6bdcb",
                    minWidth: 0,
                  }}
                >
                  <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5, flex: "1 1 auto", minWidth: 0, overflowWrap: "anywhere" }}>
                    <strong style={{ color: "#eceef4" }}>{wallet.name}</strong>{" "}
                    <span
                      style={{
                        display: "inline-block",
                        padding: "0 5px",
                        border: `1px solid ${wallet.kind === "monitor" ? "#f5b5448c" : "#6ee7b766"}`,
                        borderRadius: 999,
                        fontSize: 9.5,
                        letterSpacing: "0.05em",
                        textTransform: "uppercase",
                        color: wallet.kind === "monitor" ? "#f5b544" : "#6ee7b7",
                      }}
                    >
                      {wallet.kind}
                    </span>
                  </span>
                  <span style={{ flex: "0 1 auto", minWidth: 0, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    <strong style={{ color: "#eceef4" }}>{formatStellarCount(wallet.transfers)}</strong> transfers /{" "}
                    <strong style={{ color: "#eceef4" }}>{wallet.usdcDisplay}</strong> USDC · {wallet.payees} payee
                    {wallet.payees === 1 ? "" : "s"}
                  </span>
                  <span style={{ flex: "1 1 100%", minWidth: 0, paddingRight: 0, overflowWrap: "anywhere", color: "#9af5d0", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", fontSize: 9.5, letterSpacing: "-0.01em" }}>
                    <a
                      href={`${horizon}/accounts/${wallet.address}`}
                      title={wallet.address}
                      target="_blank"
                      rel="nofollow noopener"
                      style={{ display: "inline-block", maxWidth: "100%", overflowWrap: "anywhere", color: "#9af5d0", textUnderlineOffset: 2 }}
                    >
                      {wallet.address}
                    </a>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div
            data-stellar-residual-split
            style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #1e222c" }}
          >
            <h4 style={{ margin: "0 0 6px", fontSize: 11, letterSpacing: "0.08em", textTransform: "uppercase", color: "#b6bdcb" }}>
              Residual split (other senders)
            </h4>
            <p className="board-note" data-stellar-residual-sentence style={{ margin: "0 0 8px", fontSize: 12.5, lineHeight: 1.55, textWrap: "pretty" }}>
              {r.copy.residualSplitSentence}
            </p>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {r.residualSplit.classes.map((row) => (
                <li
                  key={row.key}
                  data-residual-class={row.key}
                  data-residual-label={row.label}
                  data-residual-transfers={row.transfers}
                  data-residual-usdc={row.usdcDisplay}
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    gap: "2px 12px",
                    padding: "6px 0",
                    borderBottom: "1px solid #171a22",
                    fontSize: 12,
                    lineHeight: 1.45,
                    color: "#b6bdcb",
                    minWidth: 0,
                  }}
                >
                  <span style={{ color: "#eceef4" }}>{row.label}</span>
                  <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    <strong style={{ color: "#eceef4" }}>{formatStellarCount(row.transfers)}</strong> /{" "}
                    <strong style={{ color: "#eceef4" }}>{row.usdcDisplay}</strong> USDC
                  </span>
                </li>
              ))}
            </ul>
            <div
              data-stellar-not-at-list-split
              style={{ marginTop: 10, paddingTop: 10, borderTop: "1px dashed #171a22" }}
            >
              <h5 style={{ margin: "0 0 6px", fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "#b6bdcb" }}>
                Not-at-list split ({formatStellarCount(r.notAtListSplit.total.transfers)})
              </h5>
              <p className="board-note" data-stellar-not-at-list-sentence style={{ margin: "0 0 8px", fontSize: 12.5, lineHeight: 1.55, textWrap: "pretty" }}>
                {r.copy.notAtListSplitSentence}
              </p>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                <li
                  data-notatlist-class={r.notAtListSplit.pagePrice.key}
                  data-notatlist-label={r.notAtListSplit.pagePrice.label}
                  data-notatlist-transfers={r.notAtListSplit.pagePrice.transfers}
                  data-notatlist-usdc={r.notAtListSplit.pagePrice.usdcDisplay}
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    gap: "2px 12px",
                    padding: "6px 0",
                    borderBottom: "1px solid #171a22",
                    fontSize: 12,
                    lineHeight: 1.45,
                    color: "#b6bdcb",
                    minWidth: 0,
                  }}
                >
                  <span style={{ color: "#eceef4" }}>{r.notAtListSplit.pagePrice.label}</span>
                  <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    <strong style={{ color: "#eceef4" }}>{formatStellarCount(r.notAtListSplit.pagePrice.transfers)}</strong> /{" "}
                    <strong style={{ color: "#eceef4" }}>{r.notAtListSplit.pagePrice.usdcDisplay}</strong> USDC
                  </span>
                  <ul
                    style={{
                      flex: "1 1 100%",
                      width: "100%",
                      maxWidth: "100%",
                      listStyle: "none",
                      margin: "2px 0 0",
                      padding: "0 0 0 10px",
                      borderLeft: "2px solid #1e222c",
                      display: "grid",
                      gap: 2,
                      minWidth: 0,
                    }}
                  >
                    {r.notAtListSplit.pagePrice.sellers.map((seller) => (
                      <li
                        key={seller.payee}
                        data-page-price-seller={seller.payee}
                        data-page-price-host={seller.host}
                        data-page-price-note={seller.note}
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          alignItems: "baseline",
                          gap: "2px 10px",
                          fontSize: 11.5,
                          lineHeight: 1.45,
                          color: "#b6bdcb",
                          minWidth: 0,
                        }}
                      >
                        <span style={{ minWidth: 0, paddingRight: 4, overflowWrap: "anywhere" }}>
                          <strong style={{ color: "#eceef4" }}>{seller.host}</strong>
                        </span>
                        <span
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-end",
                            gap: 1,
                            minWidth: 0,
                            marginLeft: "auto",
                            textAlign: "right",
                          }}
                        >
                          <span style={{ whiteSpace: "nowrap", color: "#b6bdcb", fontVariantNumeric: "tabular-nums" }}>
                            {formatStellarCount(seller.transfers)} / {seller.usdcDisplay} USDC
                          </span>
                          <span style={{ whiteSpace: "nowrap", color: "#6ee7b7", fontVariantNumeric: "tabular-nums" }}>{seller.note}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
                <li
                  data-notatlist-class={r.notAtListSplit.unmatched.key}
                  data-notatlist-label={r.notAtListSplit.unmatched.label}
                  data-notatlist-transfers={r.notAtListSplit.unmatched.transfers}
                  data-notatlist-usdc={r.notAtListSplit.unmatched.usdcDisplay}
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    gap: "2px 12px",
                    padding: "6px 0",
                    borderBottom: "1px solid #171a22",
                    fontSize: 12,
                    lineHeight: 1.45,
                    color: "#b6bdcb",
                    minWidth: 0,
                  }}
                >
                  <span style={{ color: "#eceef4" }}>{r.notAtListSplit.unmatched.label}</span>
                  <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    <strong style={{ color: "#eceef4" }}>{formatStellarCount(r.notAtListSplit.unmatched.transfers)}</strong> /{" "}
                    <strong style={{ color: "#eceef4" }}>{r.notAtListSplit.unmatched.usdcDisplay}</strong> USDC
                  </span>
                  <span data-notatlist-senders={r.notAtListSplit.unmatched.senders} style={{ flex: "1 1 100%", width: "100%", maxWidth: "100%", fontSize: 11, color: "#b6bdcb", overflowWrap: "anywhere" }}>
                    {r.notAtListSplit.unmatched.senderNote}
                  </span>
                </li>
              </ul>
            </div>
            <p className="board-note" data-stellar-residual-note style={{ margin: "8px 0 0", fontSize: 11.5, lineHeight: 1.55 }}>
              {r.residualSplit.refundsNote}
            </p>
          </div>
        </div>
      </div>

      <p className="board-note" data-stellar-dominant-senders style={{ marginTop: 12, fontSize: 12.5, lineHeight: 1.65 }}>
        <strong>{r.copy.dominantSendersSentence}</strong>{" "}
        <a
          href={`${horizon}/accounts/${first.address}`}
          title={first.address}
          target="_blank"
          rel="nofollow noopener"
          style={{ color: "#9af5d0", textUnderlineOffset: 2 }}
        >
          {first.name ?? first.shortAddress} on Horizon
        </a>{" "}
        ·{" "}
        <a
          href={`${horizon}/accounts/${second.address}`}
          title={second.address}
          target="_blank"
          rel="nofollow noopener"
          style={{ color: "#9af5d0", textUnderlineOffset: 2 }}
        >
          {second.name ?? second.shortAddress} on Horizon
        </a>
      </p>

      <p
        className="board-note"
        data-stellar-other-senders
        style={{
          marginTop: 10,
          padding: "10px 12px",
          border: "1px solid rgba(35, 39, 51, 0.85)",
          borderLeft: "3px solid #9aa2b4",
          borderRadius: 8,
          background: "#9aa2b40d",
          fontSize: 12.5,
          lineHeight: 1.6,
        }}
      >
        {r.copy.otherSendersSentence}
      </p>

      <p className="board-note" data-stellar-classic-only style={{ fontSize: 12.5, lineHeight: 1.65 }}>
        {r.copy.classicOnlySentence}
      </p>
      <p className="board-note" data-stellar-method style={{ fontSize: 12, lineHeight: 1.65, textWrap: "balance" }}>
        {r.method}
      </p>
      <p className="board-note" data-stellar-evidence style={{ fontSize: 11.5, lineHeight: 1.6, color: "#c4cad6", textWrap: "balance" }}>
        Source: <a href={horizon} target="_blank" rel="nofollow noopener" style={{ color: "#9af5d0", textUnderlineOffset: 2 }}>{horizon}</a> · committed capture{" "}
        <code title={r.sourceFile}>{captureName}</code> · findings{" "}
        <span title={r.researchFile}>R581 ({r.measuredOn})</span>.
      </p>
    </section>
  );
}

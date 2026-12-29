import { BASESCAN_ADDRESS, BASESCAN_TX, formatUtc } from "@/lib/board-model";
import type { PayeeHeld } from "@/lib/scan";
import { money, shortPayee } from "@/lib/scan";
import type { PayeeLiveLookup } from "@/lib/payee-live";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import {
  BUYER_CLASS,
  baseClassificationSentence,
  buyerClassDefinitionsSentence,
  formatBuyerUsd,
  stellarCaveat,
  stellarDemandCaveat,
  stellarMonitorTestSentence,
  stellarMonitorWallets,
  stellarOtherSenders,
  summariseBuyerClasses,
  transferCount,
  type BuyerClassRecord,
} from "@/lib/buyer-class";

const count = new Intl.NumberFormat("en-US");
const HOST_ROWS_SHOWN = 20;

function money6(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
}

/**
 * The held half of `/p/<payee>`: what the committed captures say, in their own window.
 *
 * `not measured` is the only label for a missing figure. The panel never prints `$0` for a field the
 * capture does not carry.
 */
export function PayeeHeldPanel({ held }: { held: PayeeHeld }) {
  const market = held.market;
  const shownHosts = held.hosts.slice(0, HOST_ROWS_SHOWN);
  return (
    <section className="scan-panel scan-panel-held" data-panel="held" data-held-status={market ? "measured" : "not-measured"}>
      <div className="scan-panel-head">
        <h2>Held · 7-day window</h2>
        <p className="scan-window">
          window: 7 days · volume capture {held.window.volumeDate} · payee sweep {held.window.sweepDate}
        </p>
      </div>

      {market ? (
        <dl className="bs-kv scan-kv">
          <div>
            <dt>Rank by transfers</dt>
            <dd>{held.transferRank === null ? "not ranked" : `#${count.format(held.transferRank)}`}</dd>
          </div>
          <div>
            <dt>7-day USDC inflow (the payee&apos;s income)</dt>
            <dd data-inflow-caveat>
              {money(market.incomeUsd)}
              <span className="scan-fact-note" data-income-repeat-sentence>
                the observatory&apos;s relative index, not settled value and not x402 revenue. {INCOME_REPEAT_WARNING}
              </span>
            </dd>
          </div>
          <div>
            <dt>7-day transfers</dt>
            <dd>
              {count.format(market.transfers7d)}
              <span className="scan-fact-note">{TRANSFERS_INDEX_LABEL}: the observatory&apos;s reported 7-day count, not settled value</span>
            </dd>
          </div>
          <div>
            <dt>Payer wallets</dt>
            <dd>
              {held.payerSum === null ? "not known" : count.format(held.payerSum)}
              <span className="scan-fact-note">
                {held.payerSum === null
                  ? "the volume capture carries no payer row for this payee's hosts"
                  : `summed across ${count.format(held.payerHosts)} host listings; a wallet paying two hosts is counted twice`}
              </span>
            </dd>
          </div>
          <div>
            <dt>Host listings</dt>
            <dd>{count.format(market.hosts)}</dd>
          </div>
          <div>
            <dt>Per transfer</dt>
            <dd>{held.perTransferUsd === null ? "not known" : money6(held.perTransferUsd)}</dd>
          </div>
        </dl>
      ) : (
        <div className="scan-absent" data-held-missing="true">
          <p>
            <strong>Not measured in our dated captures — not zero.</strong> This address is not in the 7-day
            volume capture, so no income, transfer or payer figure is printed for it.
          </p>
          <p>
            {held.listedHosts === 0
              ? "No host in the payee sweep names this address either. The live block on the right is the only read we can make."
              : `${count.format(held.listedHosts)} swept host listing${held.listedHosts === 1 ? "" : "s"} name this address; a listing is a challenge read, not a payment.`}
          </p>
        </div>
      )}

      {shownHosts.length > 0 ? (
        <div className="scan-host-list-wrap">
          <h3>Host listings that name this payee</h3>
          <ul className="scan-host-list">
            {shownHosts.map((host) => (
              <li key={host.host}>
                <a href={host.url} rel="nofollow noopener">
                  {host.host}
                </a>
                <span className="scan-host-price">{host.price}</span>
              </li>
            ))}
          </ul>
          {held.hosts.length > shownHosts.length ? (
            <p className="scan-more">
              showing {shownHosts.length} of {count.format(held.hosts.length)} host listings
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * The live half of `/p/<payee>`. A failed lookup renders as failed; an empty live window renders as an
 * empty window. The two are different sentences on purpose — the done-when names that difference.
 */
export function PayeeLivePanel({
  lookup,
  buyerClass = BUYER_CLASS,
}: {
  lookup: PayeeLiveLookup;
  buyerClass?: BuyerClassRecord;
}) {
  const windowText = lookup.window
    ? `blocks ${count.format(lookup.window.fromBlock)}–${count.format(lookup.window.toBlock)} (${count.format(lookup.window.blocks)} blocks · ≈${Math.max(1, Math.round(lookup.window.approxSeconds / 60))} min)`
    : "no window — the lookup did not complete";
  const summary =
    lookup.status === "live" && lookup.transfers && lookup.transfers.length > 0
      ? summariseBuyerClasses(lookup.transfers)
      : null;
  return (
    <section
      className="scan-panel scan-panel-live"
      data-panel="live"
      data-live-status={lookup.status}
      data-live-transfers={lookup.transfers === null ? "unavailable" : String(lookup.transfers.length)}
    >
      <div className="scan-panel-head">
        <h2>Live · recent settlements</h2>
        <p className="scan-window">
          window: {windowText} · read {formatUtc(Date.parse(lookup.readAt))}
          {lookup.cached ? " · cached" : ""}
        </p>
      </div>

      {summary ? (
        <div className="bs-callout" data-buyer-class-summary>
          <div className="scan-split" style={{ marginTop: 0 }}>
            <div data-buyer-class-total="demand" data-buyer-class-transfers={summary.demand.transfers} data-buyer-class-usd={formatBuyerUsd(summary.demand.micros)}>
              <p className="scan-window">Demand · unlabelled payers</p>
              <strong style={{ whiteSpace: "nowrap" }}>
                {transferCount(summary.demand.transfers)} · {formatBuyerUsd(summary.demand.micros)}
              </strong>
            </div>
            <div data-buyer-class-total="monitor-test" data-buyer-class-transfers={summary.monitorTest.transfers} data-buyer-class-usd={formatBuyerUsd(summary.monitorTest.micros)}>
              <p className="scan-window">Monitor/test spend</p>
              <strong style={{ whiteSpace: "nowrap" }}>
                {transferCount(summary.monitorTest.transfers)} · {formatBuyerUsd(summary.monitorTest.micros)}
              </strong>
            </div>
          </div>
          <p className="scan-window" data-buyer-class-rule style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
            Monitor/test spend is shown beside demand and never summed into it. Demand is the unlabelled payers only;
            this split covers the live window, not a 7-day Base total (Base per-payer spend is not measured in the
            committed capture). buyer_class labels come from <code>docs/state/monitor-wallets.json</code> (read{" "}
            {buyerClass.measured_at}) with each wallet&apos;s source and date.
          </p>
        </div>
      ) : null}

      {lookup.status === "failed" ? (
        <div className="scan-live-failed" role="alert" data-live-failure="true">
          <p>
            <strong>Lookup failed — not zero.</strong> {lookup.reason ?? "the live read did not complete"}
          </p>
          <p className="scan-window">No live figure is shown, because the read did not happen.</p>
        </div>
      ) : lookup.transfers && lookup.transfers.length === 0 ? (
        <div className="scan-live-empty" data-live-empty="true">
          <p>
            <strong>The node answered this window and returned no USDC transfer to this payee.</strong> That is an
            empty window, not a failed lookup.
          </p>
        </div>
      ) : (
        <>
          {lookup.truncated ? (
            <p className="scan-more">
              showing the first {count.format(lookup.transfers?.length ?? 0)} of {count.format(lookup.totalInWindow ?? 0)}{" "}
              transfers in this window
            </p>
          ) : null}
          <p className="scan-window">
            USDC transfers to this payee in the live window · {count.format(lookup.totalInWindow ?? 0)} total
          </p>
          <ul className="scan-host-list" data-live-transfers-list>
            {(summary?.rows ?? []).map((transfer) => (
              <li
                key={`${transfer.tx}:${transfer.block}`}
                style={{ display: "block", minWidth: 0, padding: "8px 0" }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "baseline",
                    gap: "4px 10px",
                    minWidth: 0,
                  }}
                >
                  <strong className="scan-amount">{money6(transfer.amountUsd)}</strong>
                  <span className="scan-window">block {count.format(transfer.block)}</span>
                  {transfer.wallet ? (
                    <span className="scan-window">
                      {transfer.wallet.label} · {transfer.wallet.date}
                    </span>
                  ) : null}
                </div>
                <div style={{ marginTop: 4, minWidth: 0, overflowWrap: "anywhere", wordBreak: "break-word" }}>
                  <a
                    className="scan-mono"
                    href={BASESCAN_ADDRESS(transfer.payer)}
                    title={transfer.payer}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {shortPayee(transfer.payer)}
                  </a>{" "}
                  <code data-buyer-class={transfer.buyer_class}>{transfer.buyer_class}</code>
                </div>
                <div className="scan-window" style={{ marginTop: 2 }}>
                  <a
                    className="scan-mono"
                    href={BASESCAN_TX(transfer.tx)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={transfer.tx}
                    style={{ color: "#eceef4", textDecoration: "underline" }}
                  >
                    Basescan tx ↗
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="scan-window scan-live-note">
        A separate method and a separate window from the 7-day held figure on the left: the live block is never
        added to it. Read via {lookup.endpoint ?? "no endpoint"}.
      </p>
    </section>
  );
}

/**
 * The buyer-class half of `/p/<payee>`: the labelled monitor/test wallets and the Stellar spend
 * split, beside demand and never summed into it. Every wallet prints its public source and date.
 */
export function PayeeBuyerClassPanel({ record = BUYER_CLASS }: { record?: BuyerClassRecord }) {
  const stellar = record.chain_spend.stellar;
  const monitorWallets = stellarMonitorWallets(record);
  const otherSenders = stellarOtherSenders(record);
  return (
    <section className="scan-panel" data-buyer-class-panel data-buyer-class-date={record.measured_at}>
      <div className="scan-panel-head">
        <h2>Buyer class · verification spend beside demand</h2>
        <p className="scan-window" data-buyer-class-rule style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
          {record.demand_rule} Labels read {record.measured_at}; each wallet below carries its source and date.
        </p>
      </div>

      <p className="scan-window" data-buyer-class-definitions style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
        {buyerClassDefinitionsSentence(record)}
      </p>

      <div className="scan-split">
        <div className="scan-panel" data-buyer-class-spend="monitor-test">
          <h3>Stellar receipts · monitor/test class</h3>
          <p>
            <strong style={{ whiteSpace: "nowrap" }}>{count.format(stellar.monitor_test.transfersAllTime)} transfers</strong>{" "}
            · <strong style={{ whiteSpace: "nowrap" }}>{stellar.monitor_test.usdc_display} USDC</strong>
          </p>
          <p className="scan-window" data-stellar-top-six style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
            Top six of {stellar.total.transfersAllTime.toLocaleString("en-US")}:{" "}
            <span style={{ whiteSpace: "nowrap" }}>
              {stellar.monitor_test.transfersAllTime.toLocaleString("en-US")} of{" "}
              {stellar.total.transfersAllTime.toLocaleString("en-US")} transfers ({stellar.monitor_test.share_transfers_pct}%)
            </span>{" "}
            ·{" "}
            <span style={{ whiteSpace: "nowrap" }}>
              {stellar.monitor_test.usdc_display} of {stellar.total.usdc_display} USDC ({stellar.monitor_test.share_usdc_pct}%)
            </span>
            .
          </p>
          <p className="scan-window" style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
            <span style={{ whiteSpace: "nowrap" }}>{stellar.monitor_test.share_transfers_pct}% of transfers</span>
            {" · "}
            <span style={{ whiteSpace: "nowrap" }}>{stellar.monitor_test.share_usdc_pct}% of USDC</span> · from labelled
            monitor/test/integration-test wallets.
          </p>
          <p className="scan-window">Shown beside demand and never summed into it.</p>
        </div>
        <div className="scan-panel" data-buyer-class-spend="other-senders">
          <h3>Stellar receipts · other senders</h3>
          <p>
            <strong style={{ whiteSpace: "nowrap" }}>{count.format(stellar.demand.transfersAllTime)} transfers</strong> ·{" "}
            <strong style={{ whiteSpace: "nowrap" }}>{stellar.demand.usdc_display} USDC</strong>
          </p>
          <p className="scan-window" style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
            the residual from {count.format(otherSenders.wallets)} unlabelled senders, beside the total{" "}
            <span style={{ whiteSpace: "nowrap" }}>
              {stellar.total.transfersAllTime.toLocaleString("en-US")} transfers / {stellar.total.usdc_display} USDC
            </span>
            .
          </p>
          <p className="scan-window">Never added to the monitor/test spend on the left.</p>
        </div>
      </div>

      <p
        className="scan-window"
        data-buyer-class-demand-caveat
        style={{
          marginTop: 12,
          padding: "10px 12px",
          borderLeft: "3px solid #f5b544",
          borderRadius: 6,
          background: "#f5b54412",
          overflowWrap: "break-word",
          wordBreak: "normal",
        }}
      >
        {stellarDemandCaveat(record)}
      </p>

      <p className="scan-window" data-buyer-class-stellar-sentence style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
        {stellarMonitorTestSentence(record)}
      </p>
      <p className="scan-window" data-buyer-class-caveat style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
        {stellarCaveat(record)}
      </p>

      <h3>Six largest Stellar senders</h3>
      <ul className="scan-host-list" data-stellar-monitor-wallets>
        {monitorWallets.map((wallet) => (
          <li
            key={wallet.address}
            data-stellar-sender={wallet.address}
            data-stellar-sender-class={wallet.buyer_class}
            style={{ display: "block", minWidth: 0 }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "3px 8px", minWidth: 0 }}>
              <strong>{wallet.label}</strong> <code>{wallet.buyer_class}</code>{" "}
              <span className="scan-window">
                {wallet.operator} · {wallet.chain}
              </span>
            </div>
            <div className="scan-window" style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}>
              {wallet.evidence ?? `source: ${wallet.source} · date ${wallet.date}`}
            </div>
          </li>
        ))}
      </ul>
      <p className="scan-window" data-buyer-class-base style={{ overflowWrap: "break-word", wordBreak: "normal" }}>
        {baseClassificationSentence(record)}
      </p>

      <h3>Labelled monitor/test wallets</h3>
      <ul className="scan-host-list" data-buyer-class-wallets>
        {record.wallets.map((wallet) => (
          <li
            key={wallet.address}
            data-buyer-class-wallet={wallet.address}
            data-buyer-class={wallet.buyer_class}
            style={{ display: "block", minWidth: 0 }}
          >
            <div style={{ display: "grid", gap: 4, minWidth: 0, paddingRight: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "3px 8px", minWidth: 0 }}>
                <strong>{wallet.label}</strong> <code>{wallet.buyer_class}</code>{" "}
                <span className="scan-window">
                  {wallet.operator} · {wallet.chain}
                </span>
              </div>
              <div
                className="scan-mono"
                style={{ minWidth: 0, paddingRight: 12, fontSize: 11, lineHeight: 1.5, color: "#eceef4", overflowWrap: "anywhere", wordBreak: "break-word" }}
              >
                <code style={{ display: "inline-block", maxWidth: "28ch", whiteSpace: "normal", wordBreak: "break-all" }}>
                  {wallet.address}
                </code>
              </div>
              <div
                className="scan-window"
                style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
              >
                source: {wallet.source} · date {wallet.date}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The page title's short form, kept beside the panels so the page and its tests use one string. */
export function payeePageTitle(address: string): string {
  return `Payee ${shortPayee(address)}`;
}

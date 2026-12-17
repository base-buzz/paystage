import { BASESCAN_ADDRESS, BASESCAN_TX, formatUtc } from "@/lib/board-model";
import type { PayeeHeld } from "@/lib/scan";
import { money, shortPayee } from "@/lib/scan";
import type { PayeeLiveLookup } from "@/lib/payee-live";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";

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
            <dt>7-day income</dt>
            <dd>
              {money(market.incomeUsd)}
              <span className="scan-fact-note">the observatory&apos;s relative index, not settled value</span>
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
export function PayeeLivePanel({ lookup }: { lookup: PayeeLiveLookup }) {
  const windowText = lookup.window
    ? `blocks ${count.format(lookup.window.fromBlock)}–${count.format(lookup.window.toBlock)} (${count.format(lookup.window.blocks)} blocks · ≈${Math.max(1, Math.round(lookup.window.approxSeconds / 60))} min)`
    : "no window — the lookup did not complete";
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
          <div className="scan-live-table-wrap">
            <table className="scan-live-table">
              <caption>
                USDC transfers to this payee in the live window · {count.format(lookup.totalInWindow ?? 0)} total
              </caption>
              <thead>
                <tr>
                  <th scope="col">block</th>
                  <th scope="col">payer</th>
                  <th scope="col">USDC</th>
                  <th scope="col">transaction</th>
                </tr>
              </thead>
              <tbody>
                {(lookup.transfers ?? []).map((transfer) => (
                  <tr key={`${transfer.tx}:${transfer.block}`}>
                    <td>{count.format(transfer.block)}</td>
                    <td className="scan-mono">
                      {/* A 42-character address in a 75px column wraps to five lines and makes every row a
                          paragraph. The short label is the cell; the full string stays in `title` and the link
                          goes to the address page, so a reader never loses the identifier. */}
                      <a
                        href={BASESCAN_ADDRESS(transfer.payer)}
                        title={transfer.payer}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {shortPayee(transfer.payer)}
                      </a>
                    </td>
                    <td className="scan-amount">{money6(transfer.amountUsd)}</td>
                    <td>
                      <a className="scan-mono" href={BASESCAN_TX(transfer.tx)} target="_blank" rel="noopener noreferrer">
                        {`${transfer.tx.slice(0, 10)}…`}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="scan-window scan-live-note">
        A separate method and a separate window from the 7-day held figure on the left: the live block is never
        added to it. Read via {lookup.endpoint ?? "no endpoint"}.
      </p>
    </section>
  );
}

/** The page title's short form, kept beside the panels so the page and its tests use one string. */
export function payeePageTitle(address: string): string {
  return `Payee ${shortPayee(address)}`;
}

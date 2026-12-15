import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { readBoard } from "@/lib/board";
import {
  ATTRIBUTION_RULE,
  BASESCAN_ADDRESS,
  BASESCAN_TX,
  STATUS,
  formatAgo,
  formatUsd,
  formatUtc,
  priceBand,
  sellersFromDirectory,
  shortAddress,
  type Settlement,
  type Seller,
} from "@/lib/board-model";
import { DIRECTORY, formatPrice, resourcePath } from "@/lib/directory";
import { formatPriceWithSettlement } from "@/lib/settlement-cost";
import { SettlementCostSource } from "@/components/SettlementCostSource";
import { PayCommand } from "@/components/board-site/PayCommand";
import { PREFLIGHT_CHECK_URL, curlCommand, fetchSnippet, payChallengeForRow } from "@/lib/seller-pay";
import { boardUrl, sellerPath } from "@/lib/board-site";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

type PageProps = { params: Promise<{ address: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { address } = await params;
  const clean = address.toLowerCase();
  const label = EVM_ADDRESS.test(clean) ? shortAddress(clean) : "unknown payee";
  /**
   * The share card (#606). A payee in our probe has a host, and the card is `/s/<host>.png` — the same board read the
   * page uses, drawn on demand. A payee we never probed has no host, so it keeps the site mark rather than a card that
   * would have to invent one.
   */
  const seller = EVM_ADDRESS.test(clean)
    ? sellersFromDirectory().sellers.find((entry) => entry.payees.includes(clean)) ?? null
    : null;
  const card = seller
    ? {
        url: boardUrl(`/s/${seller.host}.png`),
        width: 1200,
        height: 630,
        alt: `${seller.host} on 402board — ${seller.host}'s standing, with the board's date`,
      }
    : { url: boardUrl("/board-brand/mark-square.svg"), alt: "402board" };
  return {
    title: `Seller ${label}`,
    description: `The routes, price band, settlements and attribution evidence for ${label} on 402board. A seller with no attributed settlement says no settlement attributed.`,
    alternates: { canonical: boardUrl(sellerPath(clean)) },
    openGraph: {
      type: "website",
      siteName: "402board",
      url: boardUrl(sellerPath(clean)),
      images: [card],
    },
    robots: { index: true, follow: true },
  };
}

/** Why a settlement was or was not attributed, in the model's terms — the evidence, one row per transfer. */
function evidenceFor(settlement: Settlement, seller: Seller | null): string {
  if (!seller) return "payee is not in our probe — counted, not attributed";
  return seller.prices.some((price) => Math.abs(price - settlement.amountUsd) < 1e-9)
    ? `amount matches a quoted price (${formatPrice(settlement.amountUsd)})`
    : "amount matches no quoted price — counted, not attributed";
}

export default async function SellerPage({ params }: PageProps) {
  const { address } = await params;
  const clean = address.toLowerCase();
  if (!EVM_ADDRESS.test(clean)) notFound();

  const read = await readBoard();
  const { sellers } = sellersFromDirectory();
  const seller = sellers.find((entry) => entry.payees.includes(clean)) ?? null;
  const settlements = read.ok ? read.settlements.filter((settlement) => settlement.payee === clean) : [];
  const now = read.ok ? read.board.now : Date.now();
  const dayAgo = now - 86_400_000;
  const last24h = settlements.filter((settlement) => settlement.at >= dayAgo);
  const attributed = seller
    ? settlements.filter((settlement) => seller.prices.some((price) => Math.abs(price - settlement.amountUsd) < 1e-9))
    : [];
  const buyers = new Set(settlements.map((settlement) => settlement.payer).filter(Boolean));
  const usd = settlements.reduce((total, settlement) => total + settlement.amountUsd, 0);
  const routes = seller ? DIRECTORY.rows.filter((row) => row.host === seller.host) : [];
  const payRoutes = routes
    .filter((row) => row.payTo.toLowerCase() === clean)
    .flatMap((row) => {
      const challenge = payChallengeForRow(row);
      return challenge ? [{ row, challenge }] : [];
    })
    .sort((a, b) => a.challenge.priceUsd - b.challenge.priceUsd || a.challenge.endpoint.localeCompare(b.challenge.endpoint));
  const ranked = read.ok ? read.board.rows.find((row) => row.host === seller?.host) ?? null : null;
  const shown = settlements.slice(0, 100);

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/sellers">← all sellers</Link>
        </p>
        <h1>{seller ? seller.host : `Payee ${shortAddress(clean)}`}</h1>
        <p>
          {seller ? (
            <>
              A probed x402 seller with {seller.routes} route{seller.routes === 1 ? "" : "s"}, on Base mainnet USDC.{" "}
              {!read.ok ? (
                <>
                  The settlement index could not be read this request, so this card cannot say whether a settlement
                  exists. <Link href="/status">Status →</Link>
                </>
              ) : settlements.length === 0 ? (
                <>
                  This payee reads <strong>{STATUS.noSettlement}</strong> in our index — that is a fact about our
                  instrumentation, not about the seller.
                </>
              ) : (
                <>
                  {settlements.length} settlement{settlements.length === 1 ? "" : "s"} recorded to this payee,{" "}
                  {attributed.length} attributed to one of its quoted prices.
                </>
              )}
            </>
          ) : (
            <>
              This address is not in our checked-seller liveness and price monitor, so no listing can be attributed to it.{" "}
              {!read.ok
                ? "The settlement index could not be read this request, so no count is shown."
                : settlements.length > 0
                  ? "Payments to it are still counted as settlements and shown below, unattributed."
                  : "We recorded no settlement to it in the index."}
            </>
          )}
        </p>
      </header>

      <p className="bs-callout">{ATTRIBUTION_RULE}</p>

      <section className="bs-section" id="pay" aria-labelledby="pay-heading">
        <h2 id="pay-heading">How to pay this seller</h2>
        {payRoutes.length === 0 ? (
          <p className="bs-prose">
            No Base-mainnet 402 terms are recorded for this payee, so there is no pay snippet to show. The routes
            below are what our probe saw for the host; a route whose payee differs is not this address.
          </p>
        ) : (
          <>
            <p className="bs-prose">
              The endpoint, the 402 terms our probe recorded and copyable commands. Check the challenge before signing
              it: each snippet leads with the read-only preflight.
            </p>
            <div className="bs-pay">
              {payRoutes.map(({ row, challenge }, index) => {
                const card = (
                  <>
                    <header className="bs-pay-head">
                      <div className="bs-pay-endpoint-wrap">
                        <span className="bs-pay-method">{row.method}</span>
                        <a className="bs-pay-endpoint" href={row.resource} target="_blank" rel="nofollow noopener">
                          {row.resource}
                        </a>
                      </div>
                      <span className="bs-pay-price">{challenge.priceLabel}</span>
                    </header>
                    <dl className="bs-pay-terms">
                      <div>
                        <dt>402 price</dt>
                        <dd>
                          {challenge.priceLabel} USDC per request ({challenge.amountAtomic} atomic, 6 decimals)
                        </dd>
                      </div>
                      <div>
                        <dt>Network</dt>
                        <dd>Base mainnet ({challenge.network})</dd>
                      </div>
                      <div>
                        <dt>Asset</dt>
                        <dd>
                          USDC <code>{challenge.asset}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>payTo</dt>
                        <dd>
                          <code>{challenge.payTo}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>Recorded by probe</dt>
                        <dd>
                          {challenge.recordedOn} · x402 v2 challenge, {challenge.challengeBytes} B
                        </dd>
                      </div>
                    </dl>
                    <div className="bs-pay-steps">
                      <p className="bs-pay-check">
                        <strong>Check it first:</strong>{" "}
                        <a href={PREFLIGHT_CHECK_URL} target="_blank" rel="noopener noreferrer">
                          preflight this 402 with PayStage
                        </a>{" "}
                        — read-only, returns <code>pay</code>, <code>review</code> or <code>do_not_pay</code> before
                        anything is signed. The terms above were recorded on {challenge.recordedOn}; the endpoint may
                        answer differently now, so <code>curl</code> shows the live challenge.
                      </p>
                      <div className="bs-pay-cmd">
                        <h3>See the live 402 challenge</h3>
                        <PayCommand command={curlCommand(challenge)} label="curl" />
                      </div>
                      <div className="bs-pay-cmd">
                        <h3>Or pay with @x402/fetch</h3>
                        <PayCommand command={fetchSnippet(challenge)} label="@x402/fetch snippet" />
                      </div>
                    </div>
                  </>
                );
                if (index === 0) {
                  return (
                    <article className="bs-pay-route" key={row.resource}>
                      {card}
                    </article>
                  );
                }
                return (
                  <details className="bs-pay-more" key={row.resource}>
                    <summary>
                      <code>{resourcePath(row.resource)}</code> · {challenge.priceLabel}
                    </summary>
                    <article className="bs-pay-route">{card}</article>
                  </details>
                );
              })}
            </div>
          </>
        )}
      </section>

      <div className="bs-seller-card">
        <section className="bs-section" aria-labelledby="facts-heading">
          <h2 id="facts-heading">The card</h2>
          <dl className="bs-kv">
            <div>
              <dt>Payee</dt>
              <dd>
                <a href={BASESCAN_ADDRESS(clean)} target="_blank" rel="noopener noreferrer">
                  {clean}
                </a>
              </dd>
            </div>
            {seller ? (
              <>
                <div>
                  <dt>Price band</dt>
                  <dd>{priceBand(seller)}</dd>
                </div>
                <div>
                  <dt>Probe status</dt>
                  <dd>
                    {seller.probeStatus}
                    {seller.verifiedOn ? ` — last answered ${seller.verifiedOn}` : ""}. This is a fact about our probe,
                    not about sales.
                  </dd>
                </div>
                <div>
                  <dt>On the board</dt>
                  <dd>
                    {!read.ok
                      ? "not measurable this request — the index could not be read"
                      : ranked
                        ? `#${ranked.rank} in the last 24 hours (${ranked.settlements} settlements, ${ranked.buyers} wallets)`
                        : `${STATUS.noSettlement} in the last 24 hours, so no board row — a row must link to a settlement`}
                  </dd>
                </div>
              </>
            ) : (
              <div>
                <dt>Probe</dt>
                <dd>No checked seller lists this payee. That is a coverage gap, stated rather than filled.</dd>
              </div>
            )}
            <div>
              <dt>Settlements in our index</dt>
              <dd>
                {!read.ok ? (
                  "unavailable — the index could not be read, which is not the same as zero"
                ) : (
                  <>
                    {settlements.length} total · {last24h.length} in the last 24h · {formatUsd(usd)} · {buyers.size}{" "}
                    distinct payer wallets
                    {settlements[0]
                      ? ` · last ${formatUtc(settlements[0].at)} (${formatAgo(now, settlements[0].at)})`
                      : ""}
                  </>
                )}
              </dd>
            </div>
          </dl>
        </section>

        <section className="bs-section" aria-labelledby="routes-heading">
          <h2 id="routes-heading">Routes in the probe</h2>
          {routes.length > 0 ? (
            <ul className="bs-routes">
              {routes.map((row) => (
                <li key={row.resource}>
                  <code>{resourcePath(row.resource)}</code>
                  <span className="bs-route-price">{formatPriceWithSettlement(row.priceUsd)}</span>
                  <span>{row.lastVerifiedOn}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bs-prose">No probed route for this address.</p>
          )}
          <SettlementCostSource className="bs-prose" />
        </section>
      </div>

      <section className="bs-section" aria-labelledby="evidence-heading">
        <h2 id="evidence-heading">Settlement evidence</h2>
        {!read.ok ? (
          <p className="bs-callout">
            The index could not be read this request, so this section is unavailable rather than empty.{" "}
            <Link href="/status">Status →</Link>
          </p>
        ) : shown.length === 0 ? (
          <p className="bs-prose">
            No settlement to this payee in our index. The board says <strong>{STATUS.noSettlement}</strong>; it does not
            say the seller has no buyers, and it is not a verdict on the business.
          </p>
        ) : (
          <>
            <div className="board-table-wrap">
              <table className="bs-evidence">
                <thead>
                  <tr>
                    <th scope="col">Settlement</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Payer</th>
                    <th scope="col">Attribution evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((settlement) => (
                    <tr key={settlement.tx}>
                      <td>
                        <a href={BASESCAN_TX(settlement.tx)} target="_blank" rel="noopener noreferrer">
                          {settlement.tx.slice(0, 12)}…
                        </a>
                        <br />
                        {formatUtc(settlement.at)} · {formatAgo(now, settlement.at)}
                      </td>
                      <td className="bs-num">{formatUsd(settlement.amountUsd)}</td>
                      <td>{settlement.payer ? shortAddress(settlement.payer) : "unreadable"}</td>
                      <td>{evidenceFor(settlement, seller)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {settlements.length > shown.length ? (
              <p className="board-note">
                Showing the most recent {shown.length} of {settlements.length} settlements in the index.
              </p>
            ) : null}
          </>
        )}
      </section>

      <p className="board-note">
        The card is a measurement, not a claimed profile. To correct a listing,{" "}
        <Link href="/list">open the listing issue</Link>.
      </p>
    </main>
  );
}

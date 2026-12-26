import type { Metadata } from "next";
import Link from "next/link";
import { readBoard } from "@/lib/board";
import {
  ATTRIBUTION_RULE,
  BASESCAN_TX,
  PROBE_SNAPSHOT_DATE,
  STATUS,
  formatUsd,
  probePopulationLabel,
  sellersFromDirectory,
  priceBand,
  type BoardRow,
} from "@/lib/board-model";
import { SettlementCostSource } from "@/components/SettlementCostSource";
import { RefundTermInline } from "@/components/board-site/RefundTerm";
import { PayeeFleetPanel } from "@/components/board-site/PayeeFleetPanel";
import { NonFleetBuyerClassPanel } from "@/components/board-site/NonFleetBuyerClassPanel";
import { SellerDiscovery } from "@/components/board-site/SellerDiscovery";
import { EnvelopeCompatibility, SellerEnvelope } from "@/components/board-site/EnvelopeCompatibility";
import { sellerDiscovery } from "@/lib/seller-discovery";
import { BOARD_PAGES, boardUrl, sellerPath } from "@/lib/board-site";
import { CensusFunnel } from "@/components/board-site/CensusFunnel";
import { QuoteIdentitySample } from "@/components/board-site/QuoteIdentitySample";
import { quoteIdentityFor, quoteIdentitySampleDate } from "@/lib/quote-identity";
import { refundProbeSentence, refundTermForHost } from "@/lib/refund-terms";
import { countSellerCohorts, partnerAppRelationSentence } from "@/lib/partner-apps";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/sellers")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/sellers` — every host in the probe, not only the ranked ones.
 *
 * The board itself ranks only sellers with an attributed settlement, because every row links to a transfer. This page
 * is the other half of the population: a probed seller with no settlement is listed with the `no settlement attributed`
 * label, which is a fact about our index. A host whose listed payee is not a Base address is listed separately and
 * says why this Base-mainnet board cannot rank it.
 */
export default async function SellersPage() {
  const read = await readBoard();
  const { sellers, excluded } = sellersFromDirectory();
  const rowsByHost = new Map<string, BoardRow>();
  if (read.ok) for (const row of read.board.rows) rowsByHost.set(row.host, row);

  const groups = new Map<string, typeof sellers>();
  for (const seller of sellers) {
    const entry = groups.get(seller.category) ?? [];
    entry.push(seller);
    groups.set(seller.category, entry);
  }
  for (const entry of groups.values()) {
    entry.sort((a, b) => {
      const ra = rowsByHost.get(a.host)?.rank ?? Number.MAX_SAFE_INTEGER;
      const rb = rowsByHost.get(b.host)?.rank ?? Number.MAX_SAFE_INTEGER;
      return ra - rb || a.host.localeCompare(b.host);
    });
  }
  const categories = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const ranked = sellers.filter((seller) => rowsByHost.has(seller.host)).length;
  const cohorts = countSellerCohorts(sellers.map((seller) => seller.host));

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Every host listing in the probe</h1>
        <p>
          {probePopulationLabel(sellers.length)} answered our payment challenge, from the snapshot verified{" "}
          {PROBE_SNAPSHOT_DATE}.{" "}
          {read.ok ? (
            <>
              {ranked} hostnames have an attributed settlement in the last 24 hours and appear on the board; the rest are listed
              here with <strong>{STATUS.noSettlement}</strong>. That label is a fact about our index, not a verdict on
              the seller.
            </>
          ) : (
            <>
              The settlement index could not be read for this request, so no seller is labelled{" "}
              <strong>{STATUS.noSettlement}</strong> — that state is only claimed when the query answered and found
              none.
            </>
          )}
          {cohorts.collapsed > 0 ? (
            <>
              {" "}The {cohorts.hostListings.toLocaleString("en-US")} host listings collapse to{" "}
              {cohorts.cohorts.toLocaleString("en-US")} independent seller cohorts: partner apps count in their
              Console&apos;s cohort once, not as a second independent seller. {partnerAppRelationSentence()}
            </>
          ) : null}
        </p>
      </header>

      <CensusFunnel />

      <p className="bs-callout">{ATTRIBUTION_RULE}</p>

      {/*
        #1616: the 402 count's compatibility line. It sits with the seller list because that list is
        every host our probe saw answer - the count and its exception are one statement.
      */}
      <div className="bs-callout" data-seller-402-count>
        <p>
          <strong>{sellers.length.toLocaleString("en-US")}</strong> probed host listings answered our payment
          challenge on {PROBE_SNAPSHOT_DATE}.
        </p>
        <EnvelopeCompatibility />
      </div>
      <QuoteIdentitySample />
      <p className="bs-callout" data-refund-probe>
        {refundProbeSentence()}
      </p>

      <p className="bs-prose">
        Each row also shows the three discovery files we asked the host for —{" "}
        <code className="bs-nowrap">/openapi.json</code>,{" "}
        <code className="bs-nowrap">/.well-known/x402</code> and{" "}
        <code className="bs-nowrap">/llms.txt</code> — and, separately for each file, whether it was
        published, whether it states a numeric price and whether it names a payee. A payee is a <code>0x</code> address
        in a payee field that is not a known token contract (USDC on Base, WETH on Base, zero address). A file the host
        did not return is shown as <strong>not published</strong>, never blank. The payee column names the source of
        each address because the 402 challenge and a metadata file can name different payees. These are separate facts,
        not a payability score.
      </p>

      <p className="bs-prose">
        This directory is also an API: <a href="/directory.json">/directory.json</a> serves the same rows as JSON
        (schema <code>x402-merchant-directory/v1</code>). Each row is a host listing, not an API call — the two are
        different units.
      </p>

      <PayeeFleetPanel />

      {/* #1851 / R810: the payer-side class beside the payee-side fleets — multi-seller buyers, not a fleet or one-off. */}
      <NonFleetBuyerClassPanel />

      {!read.ok ? (
        <p className="bs-callout">
          The settlement index could not be read for this request, so the settlement columns below are unavailable rather
          than zero. <Link href="/status">Status →</Link>
        </p>
      ) : null}

      {categories.map(([category, entry]) => (
        <section className="bs-section" key={category} aria-labelledby={`cat-${category.replace(/[^a-z0-9]+/gi, "-")}`}>
          <h2 id={`cat-${category.replace(/[^a-z0-9]+/gi, "-")}`}>{category}</h2>
          <ul className="bs-sellers">
            {entry.map((seller) => {
              const row = rowsByHost.get(seller.host);
              return (
                <li className="bs-seller" key={seller.host}>
                  <span>
                    <a className="bs-seller-host" href={`https://${seller.host}`} rel="nofollow noopener">
                      {seller.host}
                    </a>
                    <span className="bs-seller-meta"> · {seller.routes} route{seller.routes === 1 ? "" : "s"}</span>
                    {seller.partnerApp ? (
                      <span className="bs-seller-partner">
                        <span className="bs-fleet-badge bs-partner-badge" data-partner-app={seller.partnerApp.cohort}>
                          {seller.partnerApp.label}
                        </span>
                        <span className="bs-seller-meta" data-partner-app-sentence>
                          {seller.partnerApp.sharedPayersSentence}
                        </span>
                      </span>
                    ) : null}
                  </span>
                  <span className="bs-seller-meta">
                    <span className="bs-seller-meta-line">{priceBand(seller)}</span>
                    <span className="bs-seller-meta-line">
                      · {seller.probeStatus}
                      {seller.verifiedOn ? ` ${seller.verifiedOn}` : ""}
                    </span>
                    <SellerEnvelope host={seller.host} />
                    {(() => {
                      const identity = quoteIdentityFor(seller.host);
                      return identity ? (
                        <span
                          className="bs-seller-meta-line"
                          data-seller-quote-identity={identity.class}
                          data-seller-quote-flagged={identity.flagged ? "true" : "false"}
                          data-seller-quote-label={identity.label}
                        >
                          <span className="bs-seller-meta-line">
                            {" "}
                            · quote identity <strong>{identity.class}</strong>
                            {identity.label !== identity.class ? ` (${identity.label})` : ""}
                            {identity.flagged ? ", flagged" : ""}
                          </span>
                          <span className="bs-seller-meta-line">
                            {" "}· called <code className="bs-code-inline">{identity.called_url}</code>
                          </span>
                          <span className="bs-seller-meta-line">
                            {" "}· quote <code className="bs-code-inline" data-seller-quote-resource-url>{identity.resource_url ?? "no resource.url"}</code>
                          </span>
                          <span className="bs-seller-meta-line">
                            {" "}· description:{" "}
                            <span data-seller-quote-description>{identity.description ?? "no description"}</span>
                          </span>
                        </span>
                      ) : (
                        <span className="bs-seller-meta-line" data-seller-quote-identity="not-sampled">
                          {" "}
                          · quote identity not in the {quoteIdentitySampleDate()} sample
                        </span>
                      );
                    })()}
                    <RefundTermInline term={refundTermForHost(seller.host)} host={seller.host} />
                  </span>
                  {row ? (
                    <>
                      <span className="bs-seller-num">
                        {row.settlements} settlement{row.settlements === 1 ? "" : "s"} · {formatUsd(row.usd)} ·{" "}
                        {row.buyers} wallet{row.buyers === 1 ? "" : "s"}
                      </span>
                      <span className="bs-seller-links">
                        <a
                          className="bs-seller-tx"
                          href={BASESCAN_TX(row.lastTx)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          last tx {row.lastTx.slice(0, 8)}…
                        </a>
                        <Link className="bs-seller-tx" href={`/routes?origin=${encodeURIComponent(seller.host)}`}>
                          route prices →
                        </Link>
                        <Link className="bs-seller-tx" href={sellerPath(seller.payees[0])}>
                          card →
                        </Link>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="bs-seller-none">{read.ok ? STATUS.noSettlement : "not measured — index unreadable"}</span>
                      <span className="bs-seller-links">
                        <Link className="bs-seller-tx" href={`/routes?origin=${encodeURIComponent(seller.host)}`}>
                          route prices →
                        </Link>
                        <Link className="bs-seller-tx" href={sellerPath(seller.payees[0])}>
                          card →
                        </Link>
                      </span>
                    </>
                  )}
                  <SellerDiscovery view={sellerDiscovery(seller.host, seller.payees)} compact />
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {excluded.length > 0 ? (
        <section className="bs-section" aria-labelledby="excluded-heading">
          <h2 id="excluded-heading">Not rankable on a Base board</h2>
          <p className="bs-prose">
            {excluded.length} hostname{excluded.length === 1 ? "" : "s"} list only a non-Base payee. The board is Base
            mainnet (eip155:8453) USDC only, so it cannot rank them — a coverage limit, stated rather than hidden.
          </p>
          <ul className="bs-sellers">
            {excluded.map((entry) => (
              <li className="bs-seller" key={`${entry.host}-${entry.payee}`}>
                <span>
                  <a className="bs-seller-host" href={`https://${entry.host}`} rel="nofollow noopener">
                    {entry.host}
                  </a>
                </span>
                <span className="bs-seller-meta">
                  {entry.reason}
                  <RefundTermInline term={refundTermForHost(entry.host)} host={entry.host} />
                </span>
                <span className="bs-seller-none">not on this board</span>
                <span />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <SettlementCostSource className="bs-prose" />
    </main>
  );
}

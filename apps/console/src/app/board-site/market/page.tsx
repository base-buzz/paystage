import type { Metadata } from "next";
import Link from "next/link";
import { CensusPriceAcceptPanel } from "@/components/board-site/CensusPriceAcceptPanel";
import { MarketplaceListings } from "@/components/board-site/MarketplaceListings";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import { CUSTODY_STATEMENT, LISTING_MEANING } from "@/lib/marketplace";
import { marketUnavailableReason, readMarketListings } from "@/lib/marketplace-store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/market")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/market` — the data marketplace directory on 402board (#1172).
 *
 * The listings are read from the marketplace table (or env-gated fixtures for local rendering);
 * an unreadable directory says so rather than rendering an empty marketplace as if nobody listed.
 * The listing bar and the custody line are printed above the rows, not left to each card to imply.
 */
export default async function MarketPage() {
  const read = await readMarketListings();
  const asOf = new Date().toISOString();

  return (
    <main className="board bs-page bs-market-page">
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/">← 402board</Link>
        </p>
        <h1>Marketplace directory</h1>
        <p>{LISTING_MEANING}</p>
      </header>

      <p className="bs-callout">
        <strong>Who takes the money:</strong> {CUSTODY_STATEMENT}
      </p>

      {read.ok ? (
        <p className="bs-market-meta">
          {read.listings.length} resource{read.listings.length === 1 ? "" : "s"} · directory read{" "}
          {asOf.replace("T", " ").slice(0, 19)} UTC ·{" "}
          <a href="/market.json">/market.json</a>
          {read.source === "fixtures" ? " · fixture mode (MARKETPLACE_FIXTURES=1, sample listings only)" : ""}
        </p>
      ) : null}

      {!read.ok ? (
        <p className="bs-callout bs-bad" role="alert">
          The marketplace directory cannot be read right now: {marketUnavailableReason(read.reason)}. An unreadable
          directory is not an empty one.
        </p>
      ) : (
        <MarketplaceListings listings={read.listings} />
      )}

      {/* #1705: the 402 accept is the quote; the observatory's page figure is advertised only. */}
      <CensusPriceAcceptPanel />

      <section className="bs-section" aria-labelledby="list-heading">
        <h2 id="list-heading">List a resource</h2>
        <p className="bs-prose">
          A seller submits a host or paid resource URL on <Link href="/list">Add your project</Link>. The listing is
          gated on a live 402 with a resolvable payee — nothing is listed from a claim. Buying and selling happen
          directly between the buyer and the seller&apos;s payee; 402board is not a party to the payment.
        </p>
        <p className="bs-prose">
          Machine-readable copy: <a href="/market.json">/market.json</a>.
        </p>
      </section>
    </main>
  );
}

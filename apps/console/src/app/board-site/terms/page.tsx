import type { Metadata } from "next";
import Link from "next/link";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

const page = BOARD_PAGES.find((entry) => entry.path === "/terms")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

export default function TermsPage() {
  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Terms</h1>
        <p>The terms for reading 402board. Short by design: the site is a public measurement, not a service you sign up for.</p>
      </header>

      <section className="bs-section bs-prose" aria-labelledby="measurement">
        <h2 id="measurement">A measurement, not an offer</h2>
        <p>
          402board publishes measurements of public on-chain activity. A rank, a count or a status label is not an
          endorsement of any seller, a promise about any seller&rsquo;s business, or a recommendation to buy, sell or use
          anything. Nothing on this site is financial or trading advice.
        </p>
        <p>
          Every settlement shown is a public transfer on Base mainnet and links to Basescan, which is the authoritative
          record. If a row here disagrees with the chain, the chain is right.
        </p>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="placement">
        <h2 id="placement">No paid placement</h2>
        <p>
          A place on the board cannot be bought. <Link href="/list">The listing issue</Link> asks us to add an origin to
          the measurement sweep. It does not buy a rank, and a newly listed origin reads{" "}
          <code>no settlement attributed</code> until a payment we can attribute arrives.
        </p>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="warranty">
        <h2 id="warranty">No warranty</h2>
        <p>
          The site is provided as-is. We work to state what a number includes and where the index is incomplete, but we
          do not warrant that it is complete, current or fit for any particular purpose. Pages say when the settlement
          index is unreadable instead of showing zero.
        </p>
        <p>
          Content on linked third-party sites is theirs, not ours. Reporting a vulnerability is described in{" "}
          <a href="/.well-known/security.txt">security.txt</a>.
        </p>
      </section>

      <p className="board-method-links">
        <Link href="/">← the board</Link>
        <Link href="/method">How attribution works →</Link>
      </p>
    </main>
  );
}

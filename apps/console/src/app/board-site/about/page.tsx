import type { Metadata } from "next";
import Link from "next/link";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

const page = BOARD_PAGES.find((entry) => entry.path === "/about")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

export default function AboutPage() {
  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>About 402board</h1>
        <p>A public scoreboard for x402 sellers, ranked by the settlements we can attribute on Base mainnet.</p>
      </header>

      <section className="bs-section bs-prose" aria-labelledby="what">
        <h2 id="what">What this is</h2>
        <p>
          402board ranks x402 sellers by <strong>attributed settlements</strong> — USDC transfers on Base mainnet to a
          payee a seller lists, at a price that seller quotes. It is not a directory, not a marketplace, and not a count
          of HTTP calls. Every ranked row links, in one click, to the transfer on Basescan.
        </p>
        <p>
          The board is a measurement with its method published beside it. The rule, the query, the populations and the
          limits are on <Link href="/method">the method page</Link>. When the settlement index cannot be read, the pages
          say so instead of showing zero.
        </p>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="who">
        <h2 id="who">Who runs it</h2>
        <p>
          402board is built and operated by the project team behind PayStage. It is one of a small family of measurement
          properties, and each one names the others so a reader can tell which brand is speaking:
        </p>
        <ul>
          <li>
            <a href="https://paystage.xyz">PayStage</a> — read-only preflight for agent payments, with the rule that
            fired.
          </li>
          <li>
            <a href="https://vouchguard.app">VouchGuard</a> — the policy pass an agent can carry.
          </li>
          <li>
            <a href="https://intel402.xyz">intel402</a> — a measured deep-dive on an x402 seller.
          </li>
          <li>
            <a href="https://402board.com">402board</a> — this ranking.
          </li>
        </ul>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="not">
        <h2 id="not">What it is not</h2>
        <ul>
          <li>
            <strong>Not a paid placement.</strong> A place cannot be bought. The {" "}
            <Link href="/list">listing issue</Link> adds a seller to the measurement sweep; it does not buy a rank.
          </li>
          <li>
            <strong>Not a claim about a business.</strong> <code>unverified</code> means we could not check the host;{" "}
            <code>no settlement attributed</code> means our index has no transfer to its listed payee. Both are facts
            about our instrumentation.
          </li>
          <li>
            <strong>Not financial advice.</strong> Nothing here is a recommendation to buy, sell or use any seller.
          </li>
        </ul>
      </section>

      <p className="board-method-links">
        <Link href="/">← the board</Link>
        <Link href="/list">Add your project →</Link>
      </p>
    </main>
  );
}

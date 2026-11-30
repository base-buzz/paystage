import type { Metadata } from "next";
import Link from "next/link";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

const page = BOARD_PAGES.find((entry) => entry.path === "/privacy")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Privacy</h1>
        <p>402board has no accounts, no cookies and no tracking scripts. Here is exactly what that means.</p>
      </header>

      <section className="bs-section bs-prose" aria-labelledby="collect">
        <h2 id="collect">What this site does not collect</h2>
        <ul>
          <li>No account, sign-in, email address or profile.</li>
          <li>No analytics, advertising or tracking script, and no third-party CDN — fonts and assets are served by this site.</li>
          <li>No cookies set by 402board, and no client-side storage for advertising or measurement.</li>
          <li>No wallet connection and no request to sign anything.</li>
        </ul>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="public">
        <h2 id="public">What is public on the chain</h2>
        <p>
          The settlements shown are public Base mainnet transfers. Payee and payer addresses and transaction hashes are
          already public on Basescan; 402board reads them and links to the explorer. We do not publish a list of a
          seller&rsquo;s customers — only aggregates and the public transfer itself.
        </p>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="issues">
        <h2 id="issues">The listing issue</h2>
        <p>
          <Link href="/list">Adding a project</Link> opens a pre-filled issue on GitHub. The fields you type are sent to
          GitHub when you submit the form, and the thread is public. GitHub&rsquo;s own privacy terms apply to that
          submission; nothing is posted anywhere else, and this site has no backend form.
        </p>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="logs">
        <h2 id="logs">Server requests</h2>
        <p>
          Like any website, serving a page requires our hosting provider to process the request, which can include
          standard request metadata such as an IP address and user agent in transient logs. We do not use it to build a
          visitor profile, and 402board has no visitor database.
        </p>
        <p>
          Questions about this page can go through the <Link href="/list">listing issue</Link> or the contact in{" "}
          <a href="/.well-known/security.txt">security.txt</a>.
        </p>
      </section>

      <p className="board-method-links">
        <Link href="/">← the board</Link>
        <Link href="/terms">Terms →</Link>
      </p>
    </main>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { SubmitSeller } from "@/components/board-site/SubmitSeller";
import { ListIssueForm } from "@/components/board-site/ListIssueForm";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

const page = BOARD_PAGES.find((entry) => entry.path === "/list")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

const TEMPLATE = "https://github.com/base-buzz/paystage/issues/new?template=list-a-project.yml";

/**
 * `/list` — the add-your-project CTA (operator ask, 2026-11-30).
 *
 * Three fields, one optional settlement tx, and a pre-filled GitHub issue. There is no backend and no form POST: the
 * thread is the submission, and it is public evidence. The page has to say the two things a seller might otherwise
 * assume: a place cannot be bought, and a newly listed origin reads `no settlement attributed` until a payment we can
 * attribute arrives.
 */
export default function ListPage() {
  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Add your project</h1>
        <p>
          Submit your host or paid resource URL. A resource that answers a live x402 402 with a positive price
          and a resolvable payee is listed in the{" "}
          <Link href="/market">marketplace directory</Link>; this is not an application for a rank, and a place
          cannot be bought.
        </p>
      </header>

      <div className="bs-list-grid">
        <div>
          <SubmitSeller />
          <ListIssueForm />
        </div>

        <aside className="bs-list-note" aria-labelledby="promise-heading">
          <h2 id="promise-heading">The promise</h2>
          <p>
            <strong>A place cannot be bought.</strong> Ranking is by attributed settlements only, so no listing, fee or
            request changes a position.
          </p>
          <p>
            A new origin reads <strong>no settlement attributed</strong> until a payment we can attribute arrives. That
            is a fact about our instrumentation, not a judgement about you — it means our index has not seen a transfer
            to your listed payee at a price you quote.
          </p>
          <p>
            We add the origin to the next sweep and reply in the issue when it appears. The thread is public evidence,
            and nothing here creates an account.
          </p>
          <p>
            <strong>Who takes the money:</strong> the seller&apos;s own payee receives each x402 payment directly.
            402board lists the resource and takes no custody, no escrow and no float.
          </p>
          <p>
            Prefer not to use the form?{" "}
            <a href={TEMPLATE}>Open the listing issue template directly</a> — the probe above is faster, and the
            issue is where a conversation about the measurement happens.
          </p>
          <p>
            How the numbers are built: <Link href="/method">the method page</Link>.
          </p>
        </aside>
      </div>
    </main>
  );
}

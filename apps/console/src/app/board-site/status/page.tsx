import type { Metadata } from "next";
import Link from "next/link";
import { readBoard, unavailableReason } from "@/lib/board";
import { INDEX_UNAVAILABLE_BODY, formatAgo, formatUtc } from "@/lib/board-model";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/status")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

/**
 * `/status` — the board's own instrument panel.
 *
 * The important state is the unreadable one: the pages must never render an unreadable index as zero. This page makes
 * that state explicit and prints the reason, so a reader can tell "nothing settled" from "we could not look".
 */
export default async function StatusPage() {
  const read = await readBoard();

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Status</h1>
        <p>Whether the settlement index is readable, and what it last measured.</p>
      </header>

      <dl className="bs-kv">
        <div>
          <dt>Index</dt>
          <dd>
            {read.ok ? (
              <span className="bs-ok">readable — measured {formatUtc(read.board.now)}</span>
            ) : (
              <span className="bs-bad">unreadable — {unavailableReason(read.reason)}</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Board</dt>
          <dd>
            {read.ok
              ? `${read.board.summary.attributed24h} attributed settlements in the last 24 hours across ${read.board.rows.length} ranked seller${read.board.rows.length === 1 ? "" : "s"}`
              : "Figures are not shown while the index cannot be read. An unreadable index is not an empty one."}
          </dd>
        </div>
        <div>
          <dt>Last settlement</dt>
          <dd>
            {read.ok
              ? read.board.index.lastAt
                ? `${formatUtc(read.board.index.lastAt)} (${formatAgo(read.board.now, read.board.index.lastAt)})`
                : "none recorded in the index"
              : INDEX_UNAVAILABLE_BODY}
          </dd>
        </div>
        <div>
          <dt>Settlements indexed</dt>
          <dd>{read.ok ? `${read.board.index.settlements} rows, all-time in this index` : "unavailable"}</dd>
        </div>
        <div>
          <dt>Probe snapshot</dt>
          <dd>
            {read.ok
              ? `${read.board.coverage.probedSellers} sellers with a Base payee, verified ${read.board.coverage.probeDate ?? "undated"}`
              : "unavailable"}
          </dd>
        </div>
        <div>
          <dt>Query</dt>
          <dd>
            <code className="bs-code-inline">GET /rest/v1/events?{read.query}</code>
          </dd>
        </div>
      </dl>

      <p className="bs-prose">
        This page reports the live read; it is not a historical uptime dashboard. The board refreshes every 15 seconds,
        and every number is a function of the query above at request time. The method — and what the numbers do not mean
        — is on <Link href="/method">the method page</Link>.
      </p>
    </main>
  );
}

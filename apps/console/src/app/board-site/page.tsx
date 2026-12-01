import type { Metadata } from "next";
import Link from "next/link";
import { BoardRefresh } from "@/components/BoardRefresh";
import {
  BoardMethodNote,
  BoardTable,
  Coverage,
  KingCard,
  SprintCard,
  Ticker,
} from "@/components/board-site/BoardSections";
import { readBoard, unavailableReason } from "@/lib/board";
import { INDEX_UNAVAILABLE_BODY, INDEX_UNAVAILABLE_TITLE, formatUtc } from "@/lib/board-model";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/")!;

export const metadata: Metadata = {
  title: { absolute: page.title },
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  openGraph: {
    type: "website",
    url: boardUrl(page.path),
    siteName: "402board",
    title: page.title,
    description: page.description,
    images: [{ url: "/board-brand/mark-square.svg", alt: "402board" }],
  },
  robots: { index: true, follow: true },
};

/**
 * 402board's home: the board, from the same `readBoard()` as `/board` on paystage.xyz.
 *
 * The rows are server-rendered; the only JavaScript is the 15-second refresh, which re-runs the server component and
 * never recomputes a number in the browser. With JavaScript off the board is complete and correct at request time.
 */
export default async function BoardSiteHome() {
  const read = await readBoard();

  if (!read.ok) {
    return (
      <main className="board bs-page">
        <header className="board-top">
          <div className="board-brand">
            <span className="board-wordmark">402board</span>
            <span className="board-net">Base mainnet · USDC</span>
          </div>
          <span className="board-asof board-asof-failed">
            <span className="board-dot board-dot-failed" aria-hidden="true" />
            index unreadable
          </span>
        </header>
        <h1 className="bs-board-title">The board cannot be measured right now</h1>
        <section className="board-unavailable" role="alert">
          <h2>{INDEX_UNAVAILABLE_TITLE}</h2>
          <p>
            {INDEX_UNAVAILABLE_BODY} Reason: {unavailableReason(read.reason)}.
          </p>
          <p className="board-note">
            The page will show the board again as soon as the query below succeeds.{" "}
            <Link href="/method">The method →</Link>
          </p>
          <pre className="board-code">
            <code>GET /rest/v1/events?{read.query}</code>
          </pre>
        </section>
      </main>
    );
  }

  const { board } = read;
  const asOf = formatUtc(board.now);

  return (
    <main className="board bs-page">
      <header className="board-top">
        <div className="board-brand">
          <h1 className="bs-board-title">The board</h1>
          <span className="board-net">Base mainnet · USDC</span>
        </div>
        <BoardRefresh asOf={asOf} />
      </header>

      <BoardMethodNote board={board} testnetSettled={read.testnetSettled} />

      <div className="board-hero">
        <KingCard board={board} />
        <SprintCard board={board} />
      </div>

      <BoardTable board={board} />
      <Ticker board={board} />
      <Coverage board={board} />
    </main>
  );
}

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
import { LastHourStrip, MarketCoverage, MarketMethodNote, MarketTable, RaceStrip } from "@/components/board-site/MarketSections";
import { readBoard, unavailableReason } from "@/lib/board";
import { readSettlementsFeedSnapshot } from "@/lib/settlements-rpc";
import { SettlementsFeedSection } from "@/components/SettlementsFeedSection";
import { INDEX_UNAVAILABLE_BODY, INDEX_UNAVAILABLE_TITLE, formatUtc, probeTabLabel } from "@/lib/board-model";
import { marketTabLabel } from "@/lib/listings";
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
export default async function BoardSiteHome({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; sort?: string | string[] }>;
}) {
  /**
   * The root is served **without waiting on the RPC** (#board-hang, 2026-12-03).
   *
   * It used to `Promise.all([readBoard(), readSettlementsFeed()])`, and the feed walks an hour of blocks inside the request — eighteen chunks, each
   * with its own timeout. Together they outran the platform, Cloudflare answered nothing, and `402board.com/` hung with zero bytes while `/about` and
   * `/sellers` were fine. The board is the page; the feed is a section on it, and a section must never be able to take the page down.
   */
  const read = await readBoard();
  const feed = readSettlementsFeedSnapshot();
  const params = await searchParams;
  const tab = params.tab === "probe" ? "probe" : "market";
  /** The second order (#609): networks accepted. A query parameter, so the default ranking stays the one a link shows by default. */
  const order = params.sort === "networks" ? "networks" : "settlements";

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

  const { board, market } = read;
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

      <nav className="board-tabs" aria-label="Populations">
        <Link className={tab === "market" ? "board-tab board-tab-active" : "board-tab"} href="/">
          {marketTabLabel()}
        </Link>
        {tab === "market" ? (
          <Link
            className="board-tab"
            href={order === "networks" ? "/" : "/?sort=networks"}
            title="Sort by the number of networks the seller accepts — an association, not a ranking of quality"
          >
            {order === "networks" ? "sort: settlements" : "sort: networks"}
          </Link>
        ) : null}
        <Link
          className={tab === "probe" ? "board-tab board-tab-active" : "board-tab"}
          href="/?tab=probe"
        >
          {probeTabLabel(board.coverage.probedSellers)}
        </Link>
      </nav>

      <SettlementsFeedSection feed={feed} methodHref="/method" />

      {tab === "market" ? (
        <>
          <MarketMethodNote market={market} testnetSettled={read.testnetSettled} />
          <LastHourStrip market={market} />
          <RaceStrip market={market} />
          <MarketTable market={market} order={order} />
          <MarketCoverage market={market} />
        </>
      ) : (
        <>
          <p className="board-summary board-scope">
            The <strong>probed sample</strong>: the {board.coverage.probedSellers} hosts our probe called and read a
            correct x402 challenge from on {board.coverage.probeDate ?? "an unrecorded date"}. It is a sample, not the
            market — the default tab ranks the 5,705-host market.
          </p>

          <BoardMethodNote board={board} testnetSettled={read.testnetSettled} />

          <div className="board-hero">
            <KingCard board={board} />
            <SprintCard board={board} />
          </div>

          <BoardTable board={board} />
          <Ticker board={board} />
          <Coverage board={board} />
        </>
      )}
    </main>
  );
}

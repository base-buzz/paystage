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
import { StellarReceiptsPanel } from "@/components/board-site/StellarReceiptsPanel";
import { DemandGapsSection } from "@/components/board-site/DemandGapsSection";
import { MarketRankings } from "@/components/board-site/MarketRankings";
import { DirectoryIncomeTable } from "@/components/board-site/DirectoryIncomeTable";
import { MarketShapeCurve } from "@/components/board-site/MarketShapeCurve";
import { DiscoveryIndexPanel } from "@/components/board-site/DiscoveryIndexPanel";
import { discoveryIndexScaleSentence } from "@/lib/discovery-index";
import { readBoard, unavailableReason } from "@/lib/board";
import { readVerdicts } from "@/lib/board-verdicts";
import { deriveMeasurementBoard } from "@/lib/board-measurements";
import { CHUNK_BLOCKS } from "@/lib/settlements-rpc-core";
import { WATCHLIST } from "@/lib/settlements-rpc";
import { SettlementsFeedLive } from "@/components/SettlementsFeedLive";
import { BoardLivePipeline } from "@/components/board-site/BoardLivePipeline";
import { BoardArena } from "@/components/board-site/BoardArena";
import { DiscoveryToll } from "@/components/board-site/DiscoveryToll";
import { MeasurementBoard } from "@/components/board-site/MeasurementBoard";
import { HeadlineFigure } from "@/components/board-site/HeadlineFigure";
import { FacilitatorSettlingPanel } from "@/components/FacilitatorSettlingPanel";
import { latestSettlementAt, selectReplay } from "@/lib/board-arena";
import { INDEX_UNAVAILABLE_BODY, INDEX_UNAVAILABLE_TITLE, formatUtc, probeTabLabel } from "@/lib/board-model";
import { marketCounts, marketTabLabel } from "@/lib/listings";

/**
 * The market total, **derived from the listings artefact** (#board-traceable, 2026-12-03).
 *
 * The sentence used to print "5,705-host market" as a literal while the same page derived it elsewhere — and the observatory's own block says 5,073 of that
 * 5,705, so a hand-typed total in copy is one edit away from contradicting the sentence beneath it. A number in public copy comes from the artefact or it does
 * not appear.
 */
const MARKET_TOTAL = marketCounts().total.toLocaleString("en-US");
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
   * The root no longer awaits the feed (#board-cpu, 2026-12-03). It rendered forty feed cards server-side on every request, which is part of why this
   * page exceeded the platform's CPU limit; the cards are a snapshot the browser fetches after paint.
   */
  const read = await readBoard();
  const params = await searchParams;
  const tab = params.tab === "probe" ? "probe" : params.tab === "arena" ? "arena" : "market";
  /** The second order (#609): networks accepted. A query parameter, so the default ranking stays the one a link shows by default. */
  const order = params.sort === "networks" ? "networks" : "settlements";

  if (!read.ok) {
    return (
      <main className="board bs-page">
        <header className="board-top">
          <div className="board-brand">
            <span className="board-wordmark">402board</span>
            <span className="board-net">our index: Base mainnet · USDC</span>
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
  const verdictRead = await readVerdicts();
  const measurementView = verdictRead.ok ? deriveMeasurementBoard(verdictRead.rows) : null;

  return (
    <main className="board bs-page">
      <header className="board-top">
        <div className="board-brand">
          <h1 className="bs-board-title">The board</h1>
          <span className="board-net">our index: Base mainnet · USDC</span>
        </div>
        <BoardRefresh asOf={asOf} />
        <HeadlineFigure market={market} />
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
        {/*
          #635: the Arena is a second ledger, never a second ranking. It renders only on its own tab, so the Market tab
          keeps exactly the markup and numbers it had before this row.
        */}
        <Link className={tab === "arena" ? "board-tab board-tab-active" : "board-tab"} href="/?tab=arena">
          Arena
        </Link>
      </nav>

      <DiscoveryToll />

      {/*
        #1074: the doorway, not a second ranking. The scan view searches the same captures and labels every hit by
        kind; the board below still ranks exactly as it did, and nothing on it is re-sorted by the search.
      */}
      <p className="board-scan-doorway">
        <Link href="/scan">Search a host, payee, provider or price →</Link>{" "}
        <span>one input, four labelled kinds. The ranking below is unchanged.</span>
      </p>

      {/*
        #632: the live pipeline is above both board tabs, because the board should move when reality moves on the default view
        too — not only for a visitor who clicks the probed-sample tab. It polls the `since` cursor every 5 s and renders
        nothing when the cursor returns nothing.

        #635: the Arena tab renders its own copy inside `BoardArena`, because the quiet-replay rule needs the arrival
        time from that same component. The Market tab is untouched: it still gets exactly one <BoardLivePipeline />.
      */}
      {tab === "arena" ? null : <BoardLivePipeline />}

      {/*
        #1158: the Season 1 block closed with no ranked seller and is gone from the board header. The game and its
        seasons live on their own host (the402pump.fun); this index does not hold space for an empty season.
      */}
      {tab === "arena" ? null : (
        <SettlementsFeedLive chunkBlocks={CHUNK_BLOCKS} watchlistCount={WATCHLIST.addresses.length} methodHref="/method" />
      )}

      {tab === "market" ? (
        <>
          <MarketMethodNote market={market} testnetSettled={read.testnetSettled} />
          <StellarReceiptsPanel market={market} />
          <DiscoveryIndexPanel />
          <MarketRankings />
          <MarketShapeCurve />
          <LastHourStrip market={market} />
          <RaceStrip market={market} />
          <MarketTable market={market} order={order} />
          <DirectoryIncomeTable />
          <FacilitatorSettlingPanel methodHref="/method" />
          <DemandGapsSection />
          <MarketCoverage market={market} />
        </>
      ) : tab === "arena" ? (
        <BoardArena lastSettlementAt={latestSettlementAt(read.settlements)} replay={selectReplay(read.settlements, board.now)} />
      ) : (
        <>
          <p className="board-summary board-scope">
            The <strong>probed sample</strong>: the {board.coverage.probedSellers} hosts our probe called and read a
            correct x402 challenge from on {board.coverage.probeDate ?? "an unrecorded date"}. It is a sample, not the
            census — the default tab ranks our {MARKET_TOTAL} hostnames, one unit of three.
          </p>
          <p className="board-note" data-discovery-index-scale>
            {discoveryIndexScaleSentence(marketCounts().total)}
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

      <MeasurementBoard
        view={measurementView}
        unavailable={verdictRead.ok ? null : unavailableReason(verdictRead.reason)}
        compact
      />
    </main>
  );
}

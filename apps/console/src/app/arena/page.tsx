import type { Metadata } from "next";
import { readBoard, unavailableReason } from "@/lib/board";
import { currentSeasonId } from "@/lib/arena-social";
import { readArenaSocial } from "@/lib/arena-social-source";
import { ARENA_ACHIEVEMENT_AWARDS } from "@/lib/arena-achievements";
import {
  ARENA_HOST,
  ARENA_NAME,
  ARENA_SEASON,
  deriveCards,
  deriveChains,
  deriveLedger,
  deriveStandings,
} from "@/lib/arena";
import { ArenaPulse } from "@/components/arena/ArenaPulse";
import { ArenaSocial } from "@/components/arena/ArenaSocialPanels";
import {
  ArenaFooter,
  ArenaHeader,
  ArenaPurpose,
  CoinsPanel,
  LedgerPanel,
  SettlementRail,
  StandingsPanel,
} from "@/components/arena/ArenaPanels";

/**
 * the402pump — the arena. **Not PayStage and not 402board.**
 *
 * The operator split the properties on 2026-12-02: `402board.com` is the index of sellers, and the game lives on
 * `the402pump.fun` alone. So this route is host-scoped (see `middleware.ts` and the `the402pump.fun` rewrite in
 * `next.config.ts`), every canonical URL below is on the game's own host, and nothing on the page links to another
 * property's home.
 *
 * The layout is the point: full-bleed, the deck's three columns (our rows, the state board, the secondary list), a
 * 4 px gutter and 1 px chrome on `#0e0f11` — no centred column anywhere. The measured values come from
 * `docs/plan/pumpfun-deck.md`; our rows keep our content, and every panel keeps its as-of, window and n.
 *
 * Data discipline: the page reads settlements. It never counts HTTP calls, and a figure it cannot derive reads
 * `unknown` rather than `0` — an unreadable index is not an empty one. Season 1 is points only: the bounty catalogue
 * pays points and the page renders no prize pool or payout, so there is no money UI here to get wrong.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: { absolute: `${ARENA_NAME} — ${ARENA_SEASON}` },
  description:
    "Season 1 of the402pump: x402 sellers ranked by settlements on Base mainnet, with every settlement labelled external or self-funded. Points only — no token, no prize pool, nothing for sale.",
  // The game's own host, never the visitor's and never 402board.com: a share card that points at another property is
  // the mistake this route exists to avoid.
  alternates: { canonical: `${ARENA_HOST}/` },
  openGraph: {
    type: "website",
    url: `${ARENA_HOST}/`,
    siteName: ARENA_NAME,
    title: `${ARENA_NAME} — ${ARENA_SEASON}`,
    description:
      "x402 sellers ranked by settlements on Base mainnet, every settlement labelled external or self-funded. No token, no prize pool, nothing for sale.",
  },
  robots: { index: true, follow: true },
};

export default async function ArenaPage() {
  const read = await readBoard();
  const now = Date.now();
  const market = read.ok ? read.market : null;
  const settlements = read.ok ? read.settlements : null;
  const unavailable = !read.ok;

  const cards = deriveCards(market, settlements, now);
  const ledger = deriveLedger(settlements, market, now);
  const standings = deriveStandings(settlements, market, now);
  const chains = deriveChains(market);
  // #677: the crown is read from the same settlement window as the ladders, on every request.
  const today = new Date(now).toISOString().slice(0, 10);
  const social = await readArenaSocial(today);
  const seasons = social.ok ? social.seasons : [];
  const seasonId = currentSeasonId(seasons, today);
  const socialReason = social.ok ? null : social.reason;
  const crown = social.ok ? social.crown : null;

  return (
    <main className="arena" data-arena="pump">
      <ArenaPulse />
      <ArenaHeader now={now} />
      <ArenaPurpose />
      <div className="arena-grid">
        <CoinsPanel cards={cards} now={now} unavailable={unavailable} />
        <StandingsPanel standings={standings} now={now} unavailable={unavailable} ledger={ledger} />
        <LedgerPanel
          ledger={ledger}
          now={now}
          unavailable={unavailable}
          reason={read.ok ? null : unavailableReason(read.reason)}
          chains={chains}
          sellersTotal={market?.rows.length ?? null}
        />
        <SettlementRail ledger={ledger} now={now}>
          <ArenaSocial
            seasons={seasons}
            currentSeasonId={seasonId}
            unavailable={!social.ok}
            reason={socialReason}
            crown={crown}
            awards={ARENA_ACHIEVEMENT_AWARDS}
            now={now}
          />
        </SettlementRail>
      </div>
      <ArenaFooter now={now} />
    </main>
  );
}

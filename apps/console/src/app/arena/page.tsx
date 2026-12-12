import type { Metadata } from "next";
import "./arena.css";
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
import { PageviewBeacon } from "@/components/PageviewBeacon";
import { ArenaLive } from "@/components/arena/ArenaLive";
import { ArenaSocial } from "@/components/arena/ArenaSocialPanels";
import {
  ArenaFooter,
  ArenaHeader,
  ArenaPurpose,
  ChainsPanel,
  CoinsPanel,
  LedgerPanel,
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
 * The layout is the point: full-bleed, four equal panels, 8px gutters, 1px borders — no centred column anywhere. The
 * tokens, the four type sizes and the motion inventory come from `docs/plan/pumpfun-reference.md` as measured on the
 * live page, and `docs/specs/arena-spec.json` is the machine-readable half of the same document.
 *
 * Data discipline: the page reads settlements. It never counts HTTP calls, and a figure it cannot derive reads
 * `unknown` rather than `0` — an unreadable index is not an empty one. Season 1 is points only, with no prize pool and
 * no payout, so there is no bounty or prize UI here to get wrong.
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
      <ArenaLive />
      <div className="arena-grid">
        <CoinsPanel cards={cards} now={now} unavailable={unavailable} />
        <LedgerPanel
          ledger={ledger}
          now={now}
          unavailable={unavailable}
          reason={read.ok ? null : unavailableReason(read.reason)}
        />
        <StandingsPanel standings={standings} now={now} unavailable={unavailable} />
        <ChainsPanel chains={chains} now={now} />
      </div>
      <ArenaSocial
        seasons={seasons}
        currentSeasonId={seasonId}
        unavailable={!social.ok}
        reason={socialReason}
        crown={crown}
        awards={ARENA_ACHIEVEMENT_AWARDS}
      />
      <ArenaFooter now={now} />
      {/* #991: the402pump.fun's landing page writes the arrival, referrer included, so out-edges into the game
          are measurable. Inert under prefers-reduced-data and in tests. */}
      <PageviewBeacon enabled={process.env.NODE_ENV !== "test"} />
    </main>
  );
}

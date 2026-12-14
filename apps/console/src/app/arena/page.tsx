import type { Metadata } from "next";

import { readBoard, unavailableReason } from "@/lib/board";
import { currentSeasonId, seasonById, soloLadder } from "@/lib/arena-social";
import { readArenaSocial } from "@/lib/arena-social-source";
import {
  ARENA_HOST,
  ARENA_NAME,
  ARENA_PURPOSE,
  ARENA_SEASON,
  deriveCards,
  deriveLedger,
  deriveStandings,
} from "@/lib/arena";
import { deriveDeckTotals, tickerItems } from "@/lib/deck";
import { FIXTURE_NOW, fixtureBoardRead, fixtureSocial } from "@/lib/arena-fixtures";
import { DeckTopBar } from "@/components/deck/DeckTopBar";
import { DeckTicker } from "@/components/deck/DeckTicker";
import { DeckFooter } from "@/components/deck/DeckFooter";
import { DeckPulse } from "@/components/deck/DeckPulse";
import { SellersColumn } from "@/components/deck/SellersColumn";
import { CalloutsColumn } from "@/components/deck/CalloutsColumn";
import { LeaderboardColumn, type LeaderboardRow } from "@/components/deck/LeaderboardColumn";

/**
 * the402pump — the deck. **Not PayStage and not 402board.**
 *
 * Cut 1 is an exact clone of the pump.fun/deck shell with our data and our logo: a 64px top bar, a 32px
 * ticker band, three flex columns at 360 / 450 / 360 with 4px gaps, 56px rows with 36px avatars and
 * right-aligned tabular-nums figures, the published colour tokens, and the twelve named animations.
 * The data is the same settlement read the arena has always used — never an HTTP call count — and every
 * aggregate carries its as-of, window and n.
 *
 * Mocked regions are marked `data-mock="true"`, labelled `sample`, and listed in `app/arena/MOCKS.md`;
 * `scripts/check-arena-mocks.mjs` fails if any mock is unlisted or its replacement row is closed.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: { absolute: `${ARENA_NAME} — ${ARENA_SEASON}` },
  description:
    "Season 1 of the402pump: x402 sellers ranked by settlements on Base mainnet, with every settlement labelled external or self-funded. Points only — no token, no prize pool, nothing for sale.",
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
  const fixtures = process.env.ARENA_FIXTURES === "1";
  const now = fixtures
    ? (() => {
        const override = process.env.ARENA_FIXTURE_NOW;
        const parsed = override ? Date.parse(override) : Number.NaN;
        return Number.isFinite(parsed) ? parsed : FIXTURE_NOW;
      })()
    : Date.now();
  const read = fixtures ? fixtureBoardRead(now) : await readBoard();
  const market = read.ok ? read.market : null;
  const settlements = read.ok ? read.settlements : null;
  const unavailable = !read.ok;
  const reason = read.ok ? null : unavailableReason(read.reason);

  const cards = deriveCards(market, settlements, now);
  const ledger = deriveLedger(settlements, market, now);
  const standings = deriveStandings(settlements, market, now);

  const today = new Date(now).toISOString().slice(0, 10);
  const social = fixtures
    ? fixtureSocial(today)
    : await readArenaSocial(today);
  const seasons = social.ok ? social.seasons : [];
  const seasonId = currentSeasonId(seasons, today);
  const current = seasonById({ seasons }, seasonId);
  const solo = soloLadder(current);
  const socialReason = social.ok ? null : social.reason;

  const leaderboardRows: LeaderboardRow[] =
    solo.length > 0
      ? solo.map((row) => ({
          rank: row.rank,
          handle: row.handle,
          points: row.points,
          split: row.split,
        }))
      : standings.map((row) => ({
          rank: row.rank,
          handle: row.host,
          points: null,
          split: row.split,
          pointsUnknown: true,
        }));
  const seasonPoints =
    social.ok && solo.length > 0 ? solo.reduce((sum, row) => sum + row.points, 0) : null;
  const seasonLabel = current ? current.name : ARENA_SEASON;

  const totals = deriveDeckTotals(settlements, market, ledger, now);
  const ticker = tickerItems(ledger, totals);
  const leaderboardUnavailable = !read.ok && !social.ok;

  return (
    <main className="deck" data-arena="pump" data-arena-fixtures={fixtures ? "true" : undefined}>
      <DeckTopBar />
      <DeckTicker items={ticker} />
      <div className="deck-grid">
        <SellersColumn
          cards={cards}
          now={now}
          unavailable={unavailable}
          reason={reason}
          totals={totals}
        />
        <CalloutsColumn totals={totals} />
        <LeaderboardColumn
          rows={leaderboardRows}
          totals={totals}
          seasonLabel={seasonLabel}
          seasonPoints={seasonPoints}
          unavailable={leaderboardUnavailable}
          reason={socialReason ?? reason}
        />
      </div>
      <DeckFooter now={now} />
      <p className="deck-sr-only">{ARENA_PURPOSE}</p>
      <DeckPulse />
    </main>
  );
}

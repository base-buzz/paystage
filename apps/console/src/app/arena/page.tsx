import type { Metadata } from "next";

import { ArenaDeck } from "@/components/deck/ArenaDeck";
import { ARENA_ACHIEVEMENT_AWARDS } from "@/lib/arena-achievements";
import { currentSeasonId } from "@/lib/arena-social";
import { readArenaSocial } from "@/lib/arena-social-source";
import { ARENA_HOST, ARENA_NAME, ARENA_SEASON, deriveLedger, deriveStandings } from "@/lib/arena";
import { readBoard } from "@/lib/board";

/**
 * the402pump — the deck.
 *
 * Four columns with the reference's chrome, in the reference's order: Sellers (the `Coins` slot), Callouts, the
 * Leaderboard, and the Stocks settlement rail. The shell around them — promo bar, top bar, ticker, footer — is
 * `app/arena/layout.tsx`.
 *
 * **The rail and the standings ladder are real; the seller rows, callouts and leaderboard header remain Lane A
 * samples.** This page reads the settlement tape through the same cached `readBoard()` the board and `/arena/tape`
 * use, derives the ledger and the standings, and passes both to the deck. The remaining sample content is behind
 * `data-mock="true"`, listed in `app/arena/MOCKS.md` with the work package that replaces it.
 *
 * Data discipline, restated so the shell cannot quietly lose it: the page reads settlements, never HTTP calls; a
 * figure it cannot derive reads `unknown` rather than `0`; every aggregate carries as-of, window and n; and Season 1
 * is points only — no prize pool, no payout and no countdown, so there is no money UI here to get wrong.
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
  const now = Date.now();
  const read = await readBoard(now);
  const ledger = deriveLedger(read.ok ? read.settlements : null, read.ok ? read.market : null, now);
  const standings = deriveStandings(read.ok ? read.settlements : null, read.ok ? read.market : null, now);
  // The social layer is the same read the old panel used (#636/#645/#677/#718); a failed read is an absence, not a zero.
  const today = new Date(now).toISOString().slice(0, 10);
  const social = await readArenaSocial(today);
  const seasons = social.ok ? social.seasons : [];

  return (
    <ArenaDeck
      ledger={ledger}
      standings={standings}
      now={now}
      unavailable={!read.ok}
      social={{
        seasons,
        currentSeasonId: currentSeasonId(seasons, today),
        unavailable: !social.ok,
        reason: social.ok ? null : social.reason,
        crown: social.ok ? social.crown : null,
        awards: ARENA_ACHIEVEMENT_AWARDS,
      }}
    />
  );
}

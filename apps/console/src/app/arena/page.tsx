import type { Metadata } from "next";

import { CalloutsColumn } from "@/components/deck/CalloutsColumn";
import { LeaderboardColumn } from "@/components/deck/LeaderboardColumn";
import { SellersColumn } from "@/components/deck/SellersColumn";
import { ARENA_HOST, ARENA_NAME, ARENA_SEASON } from "@/lib/arena";

/**
 * the402pump — the deck.
 *
 * Three columns with the reference's chrome, in the reference's order: Sellers (the `Coins` slot), Callouts, and the
 * Leaderboard. The shell around them — top bar, ticker, footer — is `app/arena/layout.tsx`.
 *
 * **This lane is the shell, not the data.** Every row and card is sample content behind `data-mock="true"`, listed in
 * `app/arena/MOCKS.md` with the work package that replaces it. Nothing here reads a settlement, and nothing here
 * presents a sample number as a measured one: each column's header says `sample` and its tab strip carries the window
 * and as-of the real read will use. Lane B swaps the reads in and empties the manifest.
 *
 * Data discipline for that lane, restated so the shell cannot quietly lose it: the page reads settlements, never HTTP
 * calls; a figure it cannot derive reads `unknown` rather than `0`; every aggregate carries as-of, window and n; and
 * Season 1 is points only — no prize pool, no payout and no countdown, so there is no money UI here to get wrong.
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

export default function ArenaPage() {
  return (
    <>
      <SellersColumn />
      <CalloutsColumn />
      <LeaderboardColumn />
    </>
  );
}

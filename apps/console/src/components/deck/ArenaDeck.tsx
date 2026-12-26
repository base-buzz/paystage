import type { ArenaLedger, Standing } from "@/lib/arena";
import type { ArenaCardSeries } from "@/lib/arena-card-series";
import type { LoopBoard } from "@/lib/arena-loop-contract";
import { topSettlementOf } from "@/lib/arena-ledger";
import type { AchievementAward, CrownHold, SeasonRecord } from "@/lib/arena-social";

import { CalloutsColumn } from "./CalloutsColumn";
import { LeaderboardColumn } from "./LeaderboardColumn";
import { SellersColumn } from "./SellersColumn";
import { StocksColumn } from "./StocksColumn";

export interface ArenaDeckProps {
  ledger: ArenaLedger;
  /** The real standings ladder; omitted only by tests that exercise the Lane A sample shell. */
  standings?: Standing[];
  now: number;
  unavailable: boolean;
  /** #1098: derived 24h series for each seller card. */
  cards?: ArenaCardSeries[];
  /** #1098: the loop board's query tabs and verdict ticker; null is a named absence, never an empty loop. */
  board?: LoopBoard | null;
  boardReason?: string | null;
  /** The social read, already taken once by the page; defaults let the shell tests render without a database. */
  social?: {
    seasons: readonly SeasonRecord[];
    currentSeasonId: string;
    unavailable: boolean;
    reason: string | null;
    crown: CrownHold | null;
    awards: readonly AchievementAward[];
  };
}

/**
 * The four-panel deck body, in the reference's order: Sellers (the `Coins` slot), Callouts, Leaderboard, Stocks.
 *
 * Kept out of `app/arena/page.tsx` so the shell can be rendered without a database: the page reads the settlement
 * tape and passes it in, while `tests/arena-deck-shell.test.ts` renders this component with a fixture. #1098 made
 * Sellers, Callouts and the rail's verdict ticker read stored data; the Leaderboard remains the one Lane A sample
 * column, still marked `data-mock="true"` and listed in `app/arena/MOCKS.md`.
 */
export function ArenaDeck({ ledger, standings, now, unavailable, cards = [], board = null, boardReason = null, social }: ArenaDeckProps) {
  const topSettlement = topSettlementOf(ledger);
  const seasons = social?.seasons ?? [];
  return (
    <>
      <SellersColumn topSettlement={topSettlement} cards={cards} now={now} unavailable={unavailable} />
      <CalloutsColumn board={board} reason={boardReason} now={now} />
      <LeaderboardColumn
        standings={standings}
        now={now}
        seasons={seasons}
        currentSeasonId={social?.currentSeasonId}
        socialUnavailable={social?.unavailable ?? false}
        socialReason={social?.reason ?? null}
        crown={social?.crown ?? null}
        awards={social?.awards ?? []}
      />
      <StocksColumn ledger={ledger} now={now} unavailable={unavailable} board={board} boardReason={boardReason} />
    </>
  );
}

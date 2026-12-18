import type { ArenaLedger, Standing } from "@/lib/arena";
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
 * tape and passes it in, while `tests/arena-deck-shell.test.ts` renders this component with a fixture. The rail is the
 * only panel reading a real settlement today; the other three are still the Lane A sample until Lane B lands.
 */
export function ArenaDeck({ ledger, standings, now, unavailable, social }: ArenaDeckProps) {
  const topSettlement = topSettlementOf(ledger);
  const seasons = social?.seasons ?? [];
  return (
    <>
      <SellersColumn topSettlement={topSettlement} />
      <CalloutsColumn />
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
      <StocksColumn ledger={ledger} now={now} unavailable={unavailable} />
    </>
  );
}

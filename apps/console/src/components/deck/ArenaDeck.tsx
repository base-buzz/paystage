import type { ArenaLedger } from "@/lib/arena";
import { topSettlementOf } from "@/lib/arena-ledger";

import { CalloutsColumn } from "./CalloutsColumn";
import { LeaderboardColumn } from "./LeaderboardColumn";
import { SellersColumn } from "./SellersColumn";
import { StocksColumn } from "./StocksColumn";

export interface ArenaDeckProps {
  ledger: ArenaLedger;
  now: number;
  unavailable: boolean;
}

/**
 * The four-panel deck body, in the reference's order: Sellers (the `Coins` slot), Callouts, Leaderboard, Stocks.
 *
 * Kept out of `app/arena/page.tsx` so the shell can be rendered without a database: the page reads the settlement
 * tape and passes it in, while `tests/arena-deck-shell.test.ts` renders this component with a fixture. The rail is the
 * only panel reading a real settlement today; the other three are still the Lane A sample until Lane B lands.
 */
export function ArenaDeck({ ledger, now, unavailable }: ArenaDeckProps) {
  const topSettlement = topSettlementOf(ledger);
  return (
    <>
      <SellersColumn topSettlement={topSettlement} />
      <CalloutsColumn />
      <LeaderboardColumn />
      <StocksColumn ledger={ledger} now={now} unavailable={unavailable} />
    </>
  );
}

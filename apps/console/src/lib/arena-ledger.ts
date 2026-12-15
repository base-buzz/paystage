/**
 * Client-safe helpers over the arena ledger.
 *
 * `arena.ts` carries the server-side derivation and the committed capture; this file only reads the derived `tape` and
 * the optional `topSettlement` the ledger already produced, so a deck panel can render the same BaseScan link without
 * pulling the listings snapshot into the client bundle.
 *
 * A "top settlement" is the largest USDC settlement in the 7-day window (ties go to the later settlement, then the
 * lexicographically earlier hash so the choice is deterministic). It is always a real row from the ledger, never a
 * sample value.
 */
import type { ArenaLedger, LedgerLine } from "@/lib/arena";

export function basescanTx(hash: string): string {
  return `https://basescan.org/tx/${hash}`;
}

export function largestSettlement(lines: readonly LedgerLine[] | null | undefined): LedgerLine | null {
  let best: LedgerLine | null = null;
  for (const line of lines ?? []) {
    if (
      best === null ||
      line.amountUsd > best.amountUsd ||
      (line.amountUsd === best.amountUsd &&
        (line.at > best.at || (line.at === best.at && line.tx < best.tx)))
    ) {
      best = line;
    }
  }
  return best;
}

/** The ledger's own top settlement, falling back to the largest row in its tape for callers that pass a fixture. */
export function topSettlementOf(
  ledger: Pick<ArenaLedger, "topSettlement" | "tape"> | null | undefined,
): LedgerLine | null {
  if (!ledger) return null;
  return ledger.topSettlement ?? largestSettlement(ledger.tape);
}

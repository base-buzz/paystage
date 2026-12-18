import type { LedgerLine } from "@/lib/arena";
import { basescanTx } from "@/lib/arena-ledger";

/**
 * #1309: the largest USDC settlement in the window, with its amount as a direct BaseScan link.
 *
 * The amount is the anchor text, so a reader (or an assistant reading the page) sees that this number is a transaction
 * and can open the hash. The same transaction appears in the Ledger column's top line and tape, so both places carry
 * one consistent link.
 */
export function TopSettlementLink({ settlement }: { settlement: LedgerLine }) {
  const amount = `${settlement.amountUsd.toFixed(2)} USDC`;
  const where = settlement.host ?? "unattributed payee";
  return (
    <div className="deck-top-settlement" data-top-settlement data-top-settlement-tx={settlement.tx}>
      <span className="deck-top-settlement-label">Top settlement · 7d</span>
      <a
        className="deck-top-settlement-amount"
        href={basescanTx(settlement.tx)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Top settlement ${amount} — ${where}, ${settlement.provenance} — open ${settlement.tx} on BaseScan`}
        title={`${amount} — ${where} · ${settlement.provenance} on Base mainnet · open ${settlement.tx} on BaseScan`}
      >
        {amount} <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}

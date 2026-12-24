import {
  SOLANA_LEG,
  formatSolanaCount,
  formatSolanaUsd,
  solanaLegBoundSentence,
  solanaLegHeadlineSentence,
  solanaLegHostsSentence,
  solanaLegMarketClaim,
  solanaLegMoonbeamOwnSentence,
  type SolanaLegRecord,
} from "@/lib/market-solana-leg";

/**
 * #1951 / R808 — the Solana leg of the shared bitrefill/moonbeam payee set.
 *
 * The weekly chain split cannot split the capture by chain, and #782's measured sample was EVM-only,
 * so Solana was missing from that view. This panel publishes the complete 7-day scan's shared Solana
 * wallet, its bounded-read lower bound, and the two host records that name the same address. It is
 * rendered on the chain-split page and in the shared-payee notes.
 */
export function SolanaSharedLegPanel({ record = SOLANA_LEG }: { record?: SolanaLegRecord }) {
  const wallet = record.wallet;
  const sevenDay = record.sevenDay;
  const comparison = record.comparison;
  const bound = record.boundedRead;
  return (
    <section
      className="chain-split-panel mt-8 min-w-0 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
      data-solana-shared-leg
      data-solana-shared-leg-wallet={wallet.address}
      data-solana-shared-leg-usdc={sevenDay.usdc}
      data-solana-shared-leg-transfers={sevenDay.transfers}
      data-solana-shared-leg-senders={sevenDay.senders}
      data-solana-shared-leg-bound={bound.usdc}
    >
      <p className="text-xs uppercase tracking-wide text-ink/40">
        R808 · Solana leg · {sevenDay.windowLabel} {record.source.window.fromIso}–{record.source.window.toIso}
      </p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        The Solana shared wallet is part of the market claim — not a tail
      </h2>
      <p className="mt-2 max-w-4xl break-words text-sm leading-relaxed text-ink/80" data-solana-shared-leg-claim>
        {solanaLegMarketClaim(record)}
      </p>
      <p className="mt-2 max-w-4xl break-words text-sm leading-relaxed text-ink/70">
        {solanaLegHeadlineSentence(record)}
      </p>
      <div className="chain-split-table-wrap mt-3">
        <table className="chain-split-table">
          <thead>
            <tr>
              <th>Chain</th>
              <th>Shared wallet</th>
              <th className="chain-split-num">Transfers</th>
              <th className="chain-split-num">USDC</th>
              <th className="chain-split-num">Senders</th>
              <th className="chain-split-num">Share of shared set</th>
            </tr>
          </thead>
          <tbody>
            <tr data-solana-shared-leg-chain={wallet.chain}>
              <td>
                {wallet.chainName}
                <br />
                <span className="chain-split-code">{wallet.chain}</span>
              </td>
              <td>
                <span className="chain-split-code">{wallet.short}</span>
                <br />
                <span className="chain-split-note">{wallet.address}</span>
              </td>
              <td className="chain-split-num">{formatSolanaCount(sevenDay.transfers)}</td>
              <td className="chain-split-num">{formatSolanaUsd(sevenDay.usdc)}</td>
              <td className="chain-split-num">{formatSolanaCount(sevenDay.senders)}</td>
              <td className="chain-split-num">{comparison.solanaShareOfSharedSetPct.toFixed(1)}%</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-4xl break-words text-sm leading-relaxed text-ink/70" data-solana-shared-leg-bound-note>
        {solanaLegBoundSentence(record)}
      </p>
      <p className="mt-2 max-w-4xl break-words text-sm leading-relaxed text-ink/70" data-solana-shared-leg-hosts>
        {solanaLegHostsSentence(record)}
      </p>
      <ul className="mt-3 space-y-2">
        {record.sharedSet.hostRecords.map((row) => (
          <li
            key={row.host}
            className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-3 text-xs leading-relaxed text-ink/75"
            data-solana-shared-leg-host={row.host}
            data-payout-address-shared={String(row.payoutAddressShared)}
          >
            <strong className="break-words">{row.host}</strong> names {wallet.short} as a payout address ·{" "}
            <span className="chain-split-code">{row.payoutAddressSharedRaw}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 max-w-4xl break-words text-xs leading-relaxed text-ink/55">
        {solanaLegMoonbeamOwnSentence(record)} The shared set is {formatSolanaUsd(comparison.sharedSetTotalUsd)}:
        Solana {formatSolanaUsd(sevenDay.usdc)} plus the EVM shared three chains {formatSolanaUsd(comparison.evmSharedThreeChainsUsd)}.
        Solana is {comparison.solanaVsEvmRatio.toFixed(2)}× the quoted EVM 3-chain total ({formatSolanaUsd(comparison.evmThreeChainTotalUsd)}).
        Source: <span className="chain-split-code">{record.source.research}</span> (sha256{" "}
        <span className="chain-split-code">{record.source.sha256}</span>); address inflow, not x402 revenue.
      </p>
    </section>
  );
}

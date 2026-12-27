import {
  SOLANA_LEG,
  formatSolanaCount,
  formatSolanaIso,
  formatSolanaUsd,
  solanaLegBoundSentence,
  solanaLegHostsSentence,
  solanaLegMarketClaim,
  solanaLegMoonbeamOwnSentence,
  type SolanaLegRecord,
} from "@/lib/market-solana-leg";
import { TRANSFERS_DEFINITION_CORE } from "@/lib/transfers-index";

const wrap = { overflowWrap: "break-word" } as const;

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
  const metrics: Array<{ key: string; label: string; value: string; span?: string }> = [
    { key: "chain", label: "Chain", value: wallet.chainName },
    { key: "usdc", label: "USDC · 7 days", value: formatSolanaUsd(sevenDay.usdc) },
    { key: "transfers", label: "Transfers", value: formatSolanaCount(sevenDay.transfers7d) },
    { key: "senders", label: "Senders", value: formatSolanaCount(sevenDay.senders) },
    { key: "share", label: "Share of shared set", value: `${comparison.solanaShareOfSharedSetPct.toFixed(1)}%`, span: "col-span-2 sm:col-span-1" },
  ];
  return (
    <section
      className="chain-split-panel mt-8 min-w-0 rounded border border-amber-600/30 bg-amber-500/[0.06] p-3 sm:p-5"
      data-solana-shared-leg
      data-solana-shared-leg-wallet={wallet.address}
      data-solana-shared-leg-usdc={sevenDay.usdc}
      data-solana-shared-leg-transfers={sevenDay.transfers7d}
      data-solana-shared-leg-senders={sevenDay.senders}
      data-solana-shared-leg-bound={bound.usdc}
    >
      <p className="text-xs uppercase tracking-wide text-ink/65">
        R808 · Solana leg · {sevenDay.windowLabel} {formatSolanaIso(record.source.window.fromIso)}–{formatSolanaIso(record.source.window.toIso)}
      </p>
      <h2 className="mt-1 text-lg font-bold tracking-tight text-ink">
        The Solana shared wallet is part of the market claim — not a tail
      </h2>
      <p className="mt-2 max-w-4xl break-words text-sm leading-relaxed text-ink/80" data-solana-shared-leg-claim style={wrap}>
        {solanaLegMarketClaim(record)}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5" data-solana-shared-leg-chain={wallet.chain}>
        {metrics.map((metric) => (
          <div
            key={metric.key}
            className={`min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-2 sm:p-3 ${metric.span ?? ""}`}
            style={{ padding: "8px 10px" }}
          >
            <dt className="text-[11px] uppercase tracking-wide text-ink/60">{metric.label}</dt>
            <dd
              className="mt-1 text-sm font-bold tabular-nums text-ink sm:text-base"
              style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}
            >
              {metric.value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-2 min-w-0 rounded border border-ink/15 bg-ink/[0.03] p-3" style={{ padding: "8px 10px" }}>
        <p className="text-[11px] uppercase tracking-wide text-ink/60">Shared wallet</p>
        <p className="mt-1 font-mono text-[11px] leading-relaxed text-ink/85" style={{ wordBreak: "break-all", overflowWrap: "anywhere" }}>
          {wallet.address}
        </p>
      </div>
      <p className="mt-3 max-w-4xl break-words text-sm leading-relaxed text-ink/70" data-solana-shared-leg-bound-note style={wrap}>
        {solanaLegBoundSentence(record)}
      </p>
      <p className="mt-3 max-w-4xl break-words text-sm leading-relaxed text-ink/70" data-solana-shared-leg-hosts style={wrap}>
        {solanaLegHostsSentence(record)}
      </p>
      <p className="mt-3 max-w-4xl break-words text-sm leading-relaxed text-ink/70" data-transfers-definition style={wrap}>
        <strong>What the 7-day transfer figure is.</strong> {TRANSFERS_DEFINITION_CORE}
      </p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {record.sharedSet.hostRecords.map((row) => (
          <li
            key={row.host}
            className="min-w-0 rounded border border-ink/15 bg-ink/[0.03] text-xs leading-relaxed text-ink/75"
            data-solana-shared-leg-host={row.host}
            data-payout-address-shared={String(row.payoutAddressShared)}
            style={{ padding: "12px 14px", ...wrap }}
          >
            <strong className="break-words">{row.host}</strong> names {wallet.short} as a payout address ·{" "}
            <span className="chain-split-code">{row.payoutAddressSharedRaw}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 max-w-4xl text-xs leading-relaxed text-ink/75">
        <p style={wrap}>{solanaLegMoonbeamOwnSentence(record)}</p>
        <p className="mt-1" style={wrap}>
          The shared set is {formatSolanaUsd(comparison.sharedSetTotalUsd)}: Solana {formatSolanaUsd(sevenDay.usdc)} plus the
          EVM shared three chains {formatSolanaUsd(comparison.evmSharedThreeChainsUsd)}. Solana is{" "}
          {comparison.solanaVsEvmRatio.toFixed(2)}× the quoted EVM 3-chain total ({formatSolanaUsd(comparison.evmThreeChainTotalUsd)}).
          <br />
          Chain id: <span className="chain-split-code" style={wrap}>{wallet.chain}</span>.
        </p>
        <p className="mt-1" style={wrap} data-solana-shared-leg-source>
          Source: <span className="chain-split-code">{record.source.research}</span>; sha256{" "}
          <span className="chain-split-code" style={{ wordBreak: "break-all", overflowWrap: "anywhere", color: "inherit" }}>{record.source.sha256}</span>.
          Address inflow, not x402 revenue.
        </p>
      </div>
    </section>
  );
}

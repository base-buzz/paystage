/**
 * #1951 / R808 — read-side model for the shared Solana leg of the bitrefill/moonbeam payee set.
 *
 * Every figure is read from `market-solana-leg.generated.json`, derived from the committed R808
 * artefact by `scripts/gen-market-solana-leg.mjs`. Nothing here types a number or a chain total.
 * The Solana shared wallet is named in every market claim this module builds, and the guard
 * (`scripts/check-market-solana-leg.mjs`) fails an EVM-only claim that omits it.
 */
import generated from "@/lib/market-solana-leg.generated.json";

export interface SolanaLegHostRecord {
  host: string;
  payoutAddressShared: boolean;
  payoutAddressSharedRaw: string;
  namesWallet: boolean;
}

export interface SolanaLegRecord {
  schema: "paystage-market-solana-leg/v1";
  source: {
    research: string;
    at: string | null;
    window: { label: string; fromIso: string; toIso: string };
    question: string | null;
    answer: string | null;
    sha256: string;
  };
  wallet: {
    address: string;
    short: string;
    chain: string;
    chainName: string;
    asset: string;
    label: string;
  };
  sevenDay: {
    windowLabel: string;
    transfers7d: number;
    usdc: number;
    usdcExact: number;
    senders: number;
    avgUsdc: number;
  };
  boundedRead: {
    signatures: number;
    isLowerBound: true;
    usdc: number;
    overBoundUsdc: number;
    overBoundPct: number;
    note: string;
  };
  comparison: {
    evmThreeChainTotalUsd: number;
    solanaVsEvmRatio: number;
    evmSharedThreeChainsUsd: number;
    sharedSetTotalUsd: number;
    solanaShareOfSharedSetPct: number;
  };
  sharedSet: {
    namedByBothHosts: boolean;
    sharedAsTwoHostRecords: boolean;
    payoutAddressSharedDisagrees: boolean;
    addresses: string[];
    hostRecords: SolanaLegHostRecord[];
  };
  moonbeamOwn: {
    address: string;
    transfers7d: number;
    usdc: number;
    senders: number;
  };
}

export const SOLANA_LEG = generated as unknown as SolanaLegRecord;

const COUNT = new Intl.NumberFormat("en-US");

export function formatSolanaCount(value: number): string {
  return COUNT.format(value);
}

export function formatSolanaUsd(value: number, digits = 2): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** Keep an ISO timestamp on one line in narrow layouts without changing what it reads. */
export function formatSolanaIso(iso: string): string {
  return iso.replace(/-/g, "\u2011");
}

/** The headline 7-day figure for the shared Solana wallet. */
export function solanaLegHeadlineSentence(record: SolanaLegRecord = SOLANA_LEG): string {
  const w = record.wallet;
  const d = record.sevenDay;
  return `${w.short} took ${formatSolanaUsd(d.usdc)} in ${formatSolanaCount(d.transfers7d)} transfers from ${formatSolanaCount(d.senders)} senders over ${d.windowLabel} (${formatSolanaIso(record.source.window.fromIso)} to ${formatSolanaIso(record.source.window.toIso)}).`;
}

/** The complete market claim: Solana named beside the shared-set and EVM three-chain comparison. */
export function solanaLegMarketClaim(record: SolanaLegRecord = SOLANA_LEG): string {
  const w = record.wallet;
  const d = record.sevenDay;
  const c = record.comparison;
  return `Solana shared wallet ${w.short} took ${formatSolanaUsd(d.usdc)} in ${formatSolanaCount(d.transfers7d)} transfers from ${formatSolanaCount(d.senders)} senders over ${d.windowLabel} — ${c.solanaShareOfSharedSetPct.toFixed(1)}% of the shared set (${formatSolanaUsd(c.sharedSetTotalUsd)}) and ${c.solanaVsEvmRatio.toFixed(2)}× the quoted EVM 3-chain total (${formatSolanaUsd(c.evmThreeChainTotalUsd)}); an EVM-only claim omits this wallet.`;
}

/** The bounded read is a lower bound, not the amount. */
export function solanaLegBoundSentence(record: SolanaLegRecord = SOLANA_LEG): string {
  const b = record.boundedRead;
  return `The earlier ${formatSolanaCount(b.signatures)}-signature read (≥\u00A0${formatSolanaUsd(b.usdc)}) is a lower bound, not an estimate: it understated the 7-day figure by ${formatSolanaUsd(b.overBoundUsdc)} (${b.overBoundPct.toFixed(1)}%).`;
}

/** One wallet sits in two host records, and their payoutAddressShared flags disagree. */
export function solanaLegHostsSentence(record: SolanaLegRecord = SOLANA_LEG): string {
  const records = record.sharedSet.hostRecords;
  const flags = records.map((row) => `${row.host} (payoutAddressShared ${row.payoutAddressShared})`).join(" and ");
  return `Both bitrefill and moonbeam name ${record.wallet.short} in their host records — one wallet's inflow sits in two host records; ${flags} disagree.`;
}

/** Moonbeam's own Solana payee is separate and tiny. */
export function solanaLegMoonbeamOwnSentence(record: SolanaLegRecord = SOLANA_LEG): string {
  const own = record.moonbeamOwn;
  const usd = own.usdc < 0.01 ? `$${own.usdc}` : formatSolanaUsd(own.usdc);
  return `Moonbeam's own Solana payee ${own.address.slice(0, 7)}… took ${formatSolanaCount(own.transfers7d)} transfer / ${usd}.`;
}

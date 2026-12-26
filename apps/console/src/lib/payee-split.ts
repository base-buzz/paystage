/**
 * #1835 — own vs shared payees for one host, and the once-per-address rule.
 *
 * `payee-split.generated.json` is the byte mirror of ops `docs/state/payee-split-2026-12-22.json`.
 * The observatory credits a host with every address on its report; moonbeam's report lists 15
 * payout addresses (the bitrefill shared set among them) while its own 402 challenge names
 * 0x3574 / GQcEn / 0x06c17. In one verified 7-day Base window the shared 0x480cd4 took 1,482
 * transfers / $126,750.89 from 1,031 senders while moonbeam's own 0x3574 took 124 / $0.17 from
 * 27, six senders overlapping and carrying 27 of the 1,482.
 *
 * A shared address's income is the address's figure once, never multiplied by the hosts that
 * quote it, and a transfer to a shared address is never one host's volume. A sender is a wallet;
 * sender overlap is wallet overlap, not a buyer or a person.
 */
import generated from "@/lib/payee-split.generated.json";

export interface PayeeSplitPayee {
  address: string;
  display?: string;
  networks: string[];
  chainCount: number;
  otherHosts?: string[];
}

export interface PayeeSplitHost {
  host: string;
  sweepAbsent: boolean;
  challengeAccepts: number;
  challengePayees: number;
  reportPayoutAddresses: number | null;
  own: PayeeSplitPayee[];
  shared: PayeeSplitPayee[];
  otherRoute: PayeeSplitPayee[];
  unconfirmed: PayeeSplitPayee[];
}

export interface PayeeSplitAddress {
  display: string;
  hosts: string[];
  networks: string[];
  income7dUsd: number | null;
  incomeHostSumUsd: number | null;
  incomeHosts: number | null;
}

export interface PayeeSplitMeasured {
  host: string;
  window: string;
  sharedPayee: string;
  ownPayee: string;
  shared: { transfers: number; usdc: number; senders: number; listed: number } | null;
  own: { transfers: number; usdc: number; senders: number; listed: number } | null;
  overlap: {
    senders: number | null;
    transfersFromOverlappingSendersToShared: number | null;
    sharedTransfers: number | null;
    sharedOnlySenders: number | null;
    ownOnlySenders: number | null;
  };
  buyerList: {
    source: string;
    capturedAt: string | null;
    buyers: number;
    ownSendersListed: string | null;
    sharedSendersListed: string | null;
  };
  source: string;
}

export interface PayeeSplitManifest {
  schema: string;
  row: number;
  at: string;
  sources: Record<string, string>;
  rule: string;
  summary: {
    sampledHosts: number;
    addresses: number;
    sharedAddresses: number;
    hostsNamingASharedAddress: number;
  };
  addresses: Record<string, PayeeSplitAddress>;
  hosts: PayeeSplitHost[];
  measured: PayeeSplitMeasured;
}

export const PAYEE_SPLIT = generated as unknown as PayeeSplitManifest;

export const PAYEE_SPLIT_RULE = PAYEE_SPLIT.rule;

export const PAYEE_SPLIT_NOTICE =
  "Own payees are the addresses the host's own 402 challenge names, per network. Shared payees are addresses on the host's report that another host also names, listed beside each address. Every shared address's income is the address's figure once, never multiplied by the hosts that quote it.";

const COUNT = new Intl.NumberFormat("en-US");

export function formatPayeeSplitCount(value: number): string {
  return COUNT.format(Number(value ?? 0));
}

export function formatPayeeSplitUsd(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined) return "no figure";
  return Number(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function shortPayee(address: string): string {
  const text = String(address ?? "");
  return text.length > 16 ? `${text.slice(0, 6)}…${text.slice(-4)}` : text;
}

export function payeeSplitFor(host: string, record: PayeeSplitManifest = PAYEE_SPLIT): PayeeSplitHost | null {
  const clean = String(host ?? "").trim().toLowerCase();
  if (!clean) return null;
  return record.hosts.find((entry) => entry.host === clean) ?? null;
}

export function payeeSplitAddress(address: string, record: PayeeSplitManifest = PAYEE_SPLIT): PayeeSplitAddress | null {
  const clean = String(address ?? "").trim().toLowerCase();
  if (!clean) return null;
  return record.addresses[clean] ?? null;
}

/** A shared address's income is stated once; the per-host sum is a difference, never the figure. */
export function addressIncomeSentence(address: string, record: PayeeSplitManifest = PAYEE_SPLIT): string {
  const entry = payeeSplitAddress(address, record);
  if (!entry) return "No address-level figure is recorded for this payee.";
  const once = entry.income7dUsd === null ? "no 7-day figure" : `$${formatPayeeSplitUsd(entry.income7dUsd)} once`;
  const hosts = `${entry.hosts.length} host${entry.hosts.length === 1 ? "" : "s"}`;
  if (entry.incomeHostSumUsd === null || entry.income7dUsd === null) return `${once}, over ${hosts}.`;
  const repeated = entry.incomeHostSumUsd - entry.income7dUsd;
  return `${once} over ${hosts} ($${formatPayeeSplitUsd(entry.incomeHostSumUsd)} summed per host — $${formatPayeeSplitUsd(repeated)} is the same payee total repeated).`;
}

/** The measured sentence: shared vs own, the overlap, and the buyer-list share. */
export function measuredPayeeSentence(record: PayeeSplitManifest = PAYEE_SPLIT): string {
  const m = record.measured;
  if (!m.shared || !m.own) return "The measured window is not recorded.";
  const overlap = m.overlap.senders ?? 0;
  const carried = m.overlap.transfersFromOverlappingSendersToShared ?? 0;
  const total = m.overlap.sharedTransfers ?? m.shared.transfers;
  const pct = total ? ((carried / total) * 100).toFixed(1) : "0.0";
  return (
    `In one verified 7-day Base window (${m.window}), the shared ${shortPayee(m.sharedPayee)} took ` +
    `${formatPayeeSplitCount(m.shared.transfers)} transfers / $${formatPayeeSplitUsd(m.shared.usdc)} from ` +
    `${formatPayeeSplitCount(m.shared.senders)} senders, while the own ${shortPayee(m.ownPayee)} took ` +
    `${formatPayeeSplitCount(m.own.transfers)} transfers / $${formatPayeeSplitUsd(m.own.usdc, 4)} from ` +
    `${formatPayeeSplitCount(m.own.senders)} senders, every one sub-cent. ${overlap} senders pay both and carry ` +
    `${carried} of the ${formatPayeeSplitCount(total)} shared transfers (${pct}%). ` +
    `Against x402scan's buyer list (${formatPayeeSplitCount(m.buyerList.buyers)} buyers, ` +
    `${String(m.buyerList.capturedAt ?? "").slice(0, 10)}), ${m.buyerList.ownSendersListed} of the own payee's senders are listed ` +
    `against ${m.buyerList.sharedSendersListed} of the shared payee's.`
  );
}

/** The report count that is not the host's own: every address the challenge does not name. */
export function reportOnlyCount(host: PayeeSplitHost): number | null {
  if (host.reportPayoutAddresses === null) return null;
  return Math.max(0, host.reportPayoutAddresses - host.challengePayees);
}

/**
 * One reading of a pass's limits, used by both the card and the dashboard (#1079).
 *
 * The done-when is that "the card and the dashboard cannot disagree". They can only disagree if they
 * turn the same row into numbers twice, so this module is the single conversion: `storedPassToRecord()`
 * (which builds the `.pkpass` face) and the dashboard both call `passLimits()`.
 *
 * Nothing here reads a clock or a network. A limit is a property of the row; usage and headroom are a
 * separate module because they depend on settlements.
 */

import { formatExpiry, formatUsd, formatWindow } from "@paystage/pass";

/** The structural input: whatever rows a caller has, these are the fields the display needs. */
export interface PassLimitsInput {
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  maxTotalUsdc?: string | null;
  expiresAt: string;
  payees: string[];
  allowedNetworks?: string[] | null;
}

/** The readable numbers every surface renders. The raw decimal strings stay beside their labels. */
export interface PassLimits {
  /** Per-call ceiling, raw and formatted. */
  perCallUsdc: string;
  perCallLabel: string;
  /** Fixed UTC-day ceiling (the guard's `c_cum` window). */
  per24hUsdc: string;
  per24hLabel: string;
  /** Lifetime ceiling; `null` on a legacy row that predates the column. */
  totalCapUsdc: string | null;
  totalCapLabel: string | null;
  /** The window the total cap covers. */
  totalWindowDays: number | null;
  totalWindowLabel: string | null;
  /** ISO instant and the card's `12 Jan 2027` form. */
  expiresAt: string;
  expiryLabel: string;
  payees: string[];
  allowedNetworks: string[];
  /** `Base` when the row names eip155:8453, otherwise a readable CAIP-2 id; `null` when no network is named. */
  networkLine: string | null;
}

const NETWORK_LABELS: Record<string, string> = {
  "eip155:8453": "Base",
  "eip155:84532": "Base Sepolia",
  "eip155:1": "Ethereum",
  "eip155:42161": "Arbitrum One",
  "eip155:137": "Polygon PoS",
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "Solana",
};

/** A CAIP-2 id without a known label is printed as itself, never guessed into a chain name. */
export function networkLabel(network: string): string {
  return NETWORK_LABELS[network] ?? network;
}

/** `Base · Base Sepolia`, or `null` when the row names no network. */
export function networkLine(networks: readonly string[] | null | undefined): string | null {
  if (!networks || networks.length === 0) return null;
  return networks.map(networkLabel).join(" · ");
}

/** `per 30d`; the pass face and the dashboard use the same phrase. */
export function totalWindowLabel(days: number): string {
  return `per ${days}d`;
}

/**
 * Turn one stored pass row into the display record. A malformed amount is passed through as-is rather
 * than silently corrected: the card is not the place to repair a row, and `formatUsd` is display-only.
 */
export function passLimits(pass: PassLimitsInput): PassLimits {
  const totalCapUsdc = typeof pass.maxTotalUsdc === "string" && pass.maxTotalUsdc.trim() !== "" ? pass.maxTotalUsdc : null;
  const networks = Array.isArray(pass.allowedNetworks)
    ? pass.allowedNetworks.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
    : [];
  return {
    perCallUsdc: pass.maxPerCallUsdc,
    perCallLabel: formatUsd(pass.maxPerCallUsdc),
    per24hUsdc: pass.maxPerDayUsdc,
    per24hLabel: `${formatUsd(pass.maxPerDayUsdc)} ${formatWindow(86_400)}`,
    totalCapUsdc,
    totalCapLabel: totalCapUsdc === null ? null : `${formatUsd(totalCapUsdc)} ${totalWindowLabel(30)}`,
    totalWindowDays: totalCapUsdc === null ? null : 30,
    totalWindowLabel: totalCapUsdc === null ? null : totalWindowLabel(30),
    expiresAt: pass.expiresAt,
    expiryLabel: formatExpiry(pass.expiresAt),
    payees: [...pass.payees],
    allowedNetworks: networks,
    networkLine: networkLine(networks),
  };
}

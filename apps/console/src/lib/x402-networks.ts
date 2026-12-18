/**
 * The networks a seller can register, as CAIP-2 ids with the names a person reads.
 *
 * `eip155:8453` is the one network hosted mints serve; external (bring-your-own) registrations may name any
 * network their own server actually challenges on. The form offers the five networks x402helper lists
 * (Base, Arbitrum, BNB, SEI, Solana), and a valid CAIP-2 id outside that list is kept as written rather than
 * silently dropped: a network we have no name for is still a fact the seller supplied.
 */

export type NetworkFamily = "evm" | "solana" | "unknown";

export interface KnownNetwork {
  id: string;
  label: string;
  family: "evm" | "solana";
  aliases: string[];
}

export const KNOWN_NETWORKS: readonly KnownNetwork[] = [
  { id: "eip155:8453", label: "Base", family: "evm", aliases: ["base", "base-mainnet", "base mainnet"] },
  {
    id: "eip155:42161",
    label: "Arbitrum One",
    family: "evm",
    aliases: ["arbitrum", "arbitrum-one", "arbitrum one"],
  },
  { id: "eip155:56", label: "BNB Smart Chain", family: "evm", aliases: ["bnb", "bsc", "bnb smart chain", "binance"] },
  { id: "eip155:1329", label: "Sei", family: "evm", aliases: ["sei", "sei-mainnet", "sei mainnet"] },
  {
    id: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
    label: "Solana",
    family: "solana",
    aliases: ["solana", "solana-mainnet", "solana mainnet"],
  },
] as const;

const CAIP2_RE = /^[a-z0-9-]{2,32}:[A-Za-z0-9-]{2,64}$/;

/** A known alias or a readable CAIP-2 id → its canonical CAIP-2 id. Null when it is neither. */
export function normaliseNetwork(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const net of KNOWN_NETWORKS) {
    if (net.id.toLowerCase() === lower || net.aliases.includes(lower)) return net.id;
  }
  return CAIP2_RE.test(text) ? text : null;
}

export function networkLabel(network: string): string {
  const known = KNOWN_NETWORKS.find((net) => net.id.toLowerCase() === network.trim().toLowerCase());
  return known ? `${known.label} (${known.id})` : network;
}

export function networkFamily(network: string): NetworkFamily {
  const normalised = normaliseNetwork(network) ?? network.trim().toLowerCase();
  const known = KNOWN_NETWORKS.find((net) => net.id.toLowerCase() === normalised.toLowerCase());
  if (known) return known.family;
  if (normalised.startsWith("eip155:")) return "evm";
  if (normalised.startsWith("solana:")) return "solana";
  return "unknown";
}

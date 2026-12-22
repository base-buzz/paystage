"use client";

/**
 * The Base network as AppKit needs it (#1738).
 *
 * AppKit 1.7.8 ships no EVM network presets of its own (only Solana/Bitcoin/TON/Stellar/Tron), so Base
 * is declared here from the same facts viem's `base` chain carries. `caipNetworkId` is what One-Click
 * Auth puts in the CAIP-122 message's `Chain ID` line, so it must stay `eip155:8453` — the id the
 * server verifies against.
 */
export interface AppKitNetworkDef {
  id: number;
  name: string;
  caipNetworkId: string;
  chainNamespace: "eip155";
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: { default: { http: string[] } };
  blockExplorers: { default: { name: string; url: string } };
}

export const BaseNetwork: AppKitNetworkDef = {
  id: 8453,
  name: "Base",
  caipNetworkId: "eip155:8453",
  chainNamespace: "eip155",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://mainnet.base.org"] } },
  blockExplorers: { default: { name: "Basescan", url: "https://basescan.org" } },
};

export const BASE_NETWORK_ID = "eip155:8453";

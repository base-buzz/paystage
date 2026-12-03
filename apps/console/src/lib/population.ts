import LISTINGS from "@/lib/listings.generated.json";
import WATCHLIST from "@/lib/payto-watchlist.generated.json";
import { summariseOperators } from "@/lib/market-operators";

/**
 * The same market, counted three ways (#672).
 *
 * x402stats counts **wallets** (13,933); we count **hostnames** (about 5,000). Neither is wrong — they are different units,
 * and a comparison that silently swaps one for the other is how a 2.8× gap appears from nothing. So the index publishes all
 * three figures by name, and the board says which one its ranking uses, because a reader cannot compare our number to anyone
 * else's until they know what it counts.
 */
export interface Population {
  /** Distinct hostnames in the committed listings capture. */
  hostnames: number;
  /** Distinct registrable domains behind those hostnames — one team can hold many hosts. */
  operators: number;
  /** Distinct payout addresses the committed watchlist can attribute. Independent of the hostname count. */
  addresses: number;
  /** What the ranked table counts. One string, so the page cannot describe it two ways. */
  rankingUnit: "hostname";
  /** Where each figure comes from, so none of them is anonymous. */
  source: string;
}

export function population(
  listings: readonly { host: string }[] = LISTINGS.listings as { host: string }[],
  watchlist: readonly { payTo: string }[] = (WATCHLIST as unknown as { addresses: { payTo: string }[] }).addresses,
): Population {
  const hosts = listings.map((row) => row.host);
  const summary = summariseOperators(hosts);
  // Addresses come from the committed watchlist (the payees a probed 402 named), not from the listings rows — those carry no payee.
  const addresses = new Set(watchlist.map((row) => row.payTo.trim().toLowerCase()).filter(Boolean));
  return {
    hostnames: summary.hostnames,
    operators: summary.operators,
    addresses: addresses.size,
    rankingUnit: "hostname",
    source: "committed listings capture (hostnames, operators) · committed payTo watchlist (addresses)",
  };
}

/** One sentence, used verbatim by every surface that shows a population figure. */
export function populationSentence(p: Population = population()): string {
  return `${p.hostnames.toLocaleString("en-US")} hostnames · ${p.operators.toLocaleString("en-US")} operators · ${p.addresses.toLocaleString("en-US")} payout addresses`;
}

/** Which unit the ranking uses, and what that means for comparing it with a wallet count. */
export function rankingUnitSentence(p: Population = population()): string {
  return `The ranking counts ${p.rankingUnit}s, not wallets: one operator can hold several hostnames, so a wallet-based tracker's figure will not match this one and neither figure is wrong.`;
}

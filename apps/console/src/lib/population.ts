import LISTINGS from "@/lib/listings.generated.json";
import WATCHLIST from "@/lib/payto-watchlist.generated.json";
import { OPERATOR_RULE_DISCLOSURE, summariseOperators } from "@/lib/market-operators";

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
  /**
   * Distinct operators under the shipped rule (`market-operators.ts`): **4,276** on the committed capture = 2,289 platform hosts over 9 roots + 1,987
   * non-platform operators. See that module for the six public-suffix labels and the 2,289-platform-host overcount (#1347).
   */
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

/**
 * One sentence, used verbatim by every surface that shows a population figure. The operator clause carries the rule list and both measured caveats (#1347):
 * 2,289 platform hosts each count as an operator, and six public-suffix labels mis-group 35 hosts on 29 three-label domains (0.14% of 4,276). If the operator
 * figure is ever dropped (#1264), those two defects are the reason; the 1,996 two-label collapse is not this rule's count.
 */
export function populationSentence(p: Population = population()): string {
  return (
    `${p.hostnames.toLocaleString("en-US")} hostnames · ${p.operators.toLocaleString("en-US")} operators · ${p.addresses.toLocaleString("en-US")} payout addresses` +
    ` — ${OPERATOR_RULE_DISCLOSURE}.`
  );
}

/** Which unit the ranking uses, and what that means for comparing it with a wallet count. */
export function rankingUnitSentence(p: Population = population()): string {
  return `The ranking counts ${p.rankingUnit}s, not wallets: one operator can hold several hostnames, so a wallet-based tracker's figure will not match this one and neither figure is wrong.`;
}

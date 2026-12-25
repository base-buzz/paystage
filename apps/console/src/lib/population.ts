import LISTINGS from "@/lib/listings.generated.json";
import WATCHLIST from "@/lib/payto-watchlist.generated.json";
import { OPERATOR_RULE_DISCLOSURE, summariseOperators } from "@/lib/market-operators";

/**
 * The same market, counted three ways (#672, #1264).
 *
 * x402stats counts **wallets** (13,933); we count **hostnames** (about 5,000). Neither is wrong — they are different units,
 * and a comparison that silently swaps one for the other is how a 2.8× gap appears from nothing. So the index publishes the
 * figures by name, with their opposite biases, and does not publish a derived sellers estimate: hostnames overcount a team
 * holding several domains, while payout addresses undercount because the watchlist only holds addresses a probe has seen.
 * The two factual counts bracket the seller population, and the bracket is wide. The operator figure is published under the
 * shipped rule (the multi-tenant alias list plus the public-suffix labels, #1347) with its remaining caveats (#1264).
 */
export interface Population {
  /** Distinct hostnames in the committed listings capture. Overcounts a seller holding several domains. */
  hostnames: number;
  /** The date the listings capture was generated, YYYY-MM-DD. */
  hostnamesCapturedOn: string;
  /**
   * Distinct operators under the shipped rule (`market-operators.ts`): **4,276** on the committed capture = 2,289 platform hosts over 9 roots + 1,987
   * non-platform operators. See that module for the six public-suffix labels and the 2,289-platform-host overcount (#1347).
   */
  operators: number;
  /** Distinct payout addresses the committed watchlist can attribute. A floor: it undercounts because only probes add addresses. */
  addresses: number;
  /** The date the payTo watchlist was generated, YYYY-MM-DD. */
  addressesCapturedOn: string;
  /** What the ranked table counts. One string, so the page cannot describe it two ways. */
  rankingUnit: "hostname";
  /** Where each figure comes from, so none of them is anonymous. */
  source: string;
}

const dateOf = (value: unknown): string => (typeof value === "string" ? value.slice(0, 10) : "");

const LISTINGS_CAPTURE_DATE = dateOf((LISTINGS as { generatedAt?: string }).generatedAt);
const WATCHLIST_CAPTURE_DATE = dateOf((WATCHLIST as { generatedAt?: string }).generatedAt);

export function population(
  listings: readonly { host: string }[] = LISTINGS.listings as { host: string }[],
  watchlist: readonly { payTo: string }[] = (WATCHLIST as unknown as { addresses: { payTo: string }[] }).addresses,
  hostnamesCapturedOn: string = LISTINGS_CAPTURE_DATE,
  addressesCapturedOn: string = WATCHLIST_CAPTURE_DATE,
): Population {
  const hosts = listings.map((row) => row.host);
  const summary = summariseOperators(hosts);
  // Addresses come from the committed watchlist (the payees a probed 402 named), not from the listings rows — those carry no payee.
  const addresses = new Set(watchlist.map((row) => row.payTo.trim().toLowerCase()).filter(Boolean));
  return {
    hostnames: summary.hostnames,
    hostnamesCapturedOn,
    operators: summary.operators,
    addresses: addresses.size,
    addressesCapturedOn,
    rankingUnit: "hostname",
    source: "committed listings capture (hostnames, operators) · committed payTo watchlist (addresses, a floor)",
  };
}

/**
 * One sentence, used verbatim by every surface that shows a population figure. The operator clause carries the rule list and both measured caveats (#1347):
 * 2,289 platform hosts each count as an operator, and six public-suffix labels mis-group 35 hosts on 29 three-label domains (0.14% of 4,276). If the operator
 * figure is ever dropped (#1264), those two defects are the reason; the 1,996 two-label collapse is not this rule's count.
 */
export function populationSentence(p: Population = population()): string {
  return (
    `${p.hostnames.toLocaleString("en-US")} hostnames carry a 402 in the ${p.hostnamesCapturedOn} listings capture` +
    ` (a hostname count overcounts a seller holding several domains) · ` +
    `${p.operators.toLocaleString("en-US")} operators under the shipped rule` +
    ` — ${OPERATOR_RULE_DISCLOSURE} · ` +
    `${p.addresses.toLocaleString("en-US")} payout addresses are attributed in the ${p.addressesCapturedOn} watchlist capture` +
    ` — a floor, because it undercounts: it lists only addresses a probe has seen.` +
    ` We do not publish a sellers estimate — the two counts bracket it, and the bracket is wide.`
  );
}

/** Which unit the ranking uses, and what that means for comparing it with a wallet count. */
export function rankingUnitSentence(p: Population = population()): string {
  return `The ranking counts ${p.rankingUnit}s, not wallets: one operator can hold several hostnames, so a wallet-based tracker's figure will not match this one and neither is wrong.`;
}

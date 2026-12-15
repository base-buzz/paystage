import LISTINGS from "@/lib/listings.generated.json";
import WATCHLIST from "@/lib/payto-watchlist.generated.json";

/**
 * The same market, counted two ways (#672, #1264).
 *
 * x402stats counts **wallets** (13,933); we count **hostnames** (about 5,000). Neither is wrong — they are different units,
 * and a comparison that silently swaps one for the other is how a 2.8× gap appears from nothing. So the index publishes the
 * two factual counts by name, with their opposite biases, and does not publish a derived sellers estimate: hostnames
 * overcount a team holding several domains, while payout addresses undercount because the watchlist only holds addresses
 * a probe has seen. The two counts bracket the seller population, and the bracket is wide.
 *
 * The operator figure (#625/#672) is not published (#1264): the suffix rule has no platform alias list and no public-suffix
 * list, so shared platforms and multi-label public suffixes are mis-grouped and the count cannot be defended as an operator
 * count. Until it is fixed with both lists, the sentence omits it rather than offering a derived sellers estimate.
 */
export interface Population {
  /** Distinct hostnames in the committed listings capture. Overcounts a seller holding several domains. */
  hostnames: number;
  /** The date the listings capture was generated, YYYY-MM-DD. */
  hostnamesCapturedOn: string;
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
  // Hostnames only: a hostname count is a factual count of hosts, not a derived seller/operator estimate (#1264).
  const hostnames = new Set(
    listings
      .map((row) => row.host.trim().toLowerCase())
      .filter(Boolean),
  ).size;
  // Addresses come from the committed watchlist (the payees a probed 402 named), not from the listings rows — those carry no payee.
  const addresses = new Set(watchlist.map((row) => row.payTo.trim().toLowerCase()).filter(Boolean));
  return {
    hostnames,
    hostnamesCapturedOn,
    addresses: addresses.size,
    addressesCapturedOn,
    rankingUnit: "hostname",
    source: "committed listings capture (hostnames) · committed payTo watchlist (addresses, a floor)",
  };
}

/** One sentence, used verbatim by every surface that shows a population figure. */
export function populationSentence(p: Population = population()): string {
  return (
    `${p.hostnames.toLocaleString("en-US")} hostnames carry a 402 in the ${p.hostnamesCapturedOn} listings capture` +
    ` (a hostname count overcounts a seller holding several domains) · ` +
    `${p.addresses.toLocaleString("en-US")} payout addresses are attributed in the ${p.addressesCapturedOn} watchlist capture` +
    ` — a floor, because it undercounts: it lists only addresses a probe has seen.` +
    ` We do not publish a sellers estimate — the two counts bracket it, and the bracket is wide.`
  );
}

/** Which unit the ranking uses, and what that means for comparing it with a wallet count. */
export function rankingUnitSentence(p: Population = population()): string {
  return `The ranking counts ${p.rankingUnit}s, not wallets: one seller can hold several hostnames, so a wallet-based tracker's figure will not match this one and neither figure is wrong.`;
}

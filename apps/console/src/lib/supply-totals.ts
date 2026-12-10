/**
 * Backlog #941 — the catalogue totals as published, each with the coverage it can and cannot support.
 *
 * `CENSUS.supply.accepts` is every row read, and it is a mixed figure: 3 of those accepts are on Wanchain Testnet
 * (eip155:999) and 66 name a network no cited source could settle. The headline users see is therefore
 * `listingTotals.mainnet`, with the excluded counts beside it — never the mixed number with a footnote, because a
 * footnote is what the reader skips.
 *
 * Two figures genuinely cannot be split: PayAI's pagination total (the endpoint publishes no per-network split) and
 * the distinct-payee count (a payee is an address, not a listing, so assigning it to one network would double-count a
 * payee that advertises on both). Those say so, rather than printing a total that looks separated and is not.
 *
 * Pure and module-checked: the disclosure assertion runs when the module loads, so a page cannot import these totals
 * without them being publishable.
 */
import CENSUS from "@/lib/census.generated.json";
import {
  assertTotalDisclosure,
  excludedSentence,
  type ListingTotals,
  type PublishedTotal,
} from "@/lib/network-classification";

const supply = CENSUS.supply;
const totals = supply.listingTotals as ListingTotals;

const advertised: PublishedTotal = {
  id: "supply.advertised",
  label: "resources advertised",
  value: supply.totalAdvertised,
  basis: "all-networks-not-separable",
  note:
    "PayAI's public discovery endpoint — its pagination total across all networks. The endpoint publishes no per-network split, so this figure cannot be separated into mainnet and testnet.",
};

const accepts: PublishedTotal = {
  id: "supply.accepts",
  label: "mainnet accepts",
  value: totals.mainnet,
  basis: "mainnet-only",
  totals,
  note: `${excludedSentence(totals)} of the ${totals.all.toLocaleString("en-US")} accepts read; the headline is the mainnet-only figure.`,
};

const payees: PublishedTotal = {
  id: "supply.payees",
  label: "distinct payees",
  value: supply.payees,
  basis: "all-networks-not-separable",
  note:
    "Counted from the catalogue on all networks: a payee is an address, not a listing, so assigning it to one network would double-count an address that advertises on both. This figure cannot be separated into mainnet and testnet.",
};

/** The three catalogue totals the page publishes. Each passes the disclosure gate at import time. */
export const SUPPLY_TOTALS = { advertised, accepts, payees } as const;

for (const total of Object.values(SUPPLY_TOTALS)) assertTotalDisclosure(total);

/** The unit sentence under the mainnet tile, so the mainnet figure and its exclusions cannot drift apart. */
export const SUPPLY_ACCEPTS_DISCLOSURE = excludedSentence(totals);

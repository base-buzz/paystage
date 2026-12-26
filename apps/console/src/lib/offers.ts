/**
 * The offers each property pitches in its dashboard (#1635).
 *
 * An offer is a recorded thing a property asks a key-holder to consider: a featured slot, a plan
 * to move to, an upgrade. Three rules keep it honest:
 *
 *   1. **A listed offer is a record, not a suggestion.** Each one states what is exchanged and its
 *      price (or `free`) in the same sentence, and a seller can be featured only through one of
 *      these records.
 *   2. **An offer never moves a market number.** Nothing here is summed into a seller count, a
 *      price index or a settlement total; `OFFER_MARKET_NOTE` is printed beside every offer list.
 *   3. **A click and a conversion are counted separately**, per offer id, so "people looked" and
 *      "people took it" are never one number.
 *
 * Today the offers are the ones the properties actually have: 402board's featured slot (which is
 * the season prize, not a purchase), the free developer membership, and the paid hosted
 * evaluation. A property with nothing to sell says so rather than inventing a plan.
 */

import { DEVELOPER_PROPERTIES, type DeveloperPropertyId } from "@/lib/developer-program";

export interface PropertyOffer {
  /** Stable id, `<property>:<slug>`. A click is counted against it. */
  id: string;
  property: DeveloperPropertyId;
  title: string;
  /** What the holder gives and gets, in one sentence. */
  exchange: string;
  /** The price line. `Free` is a price, not an empty field. */
  price: string;
  /** Where a click goes, or null when the offer is information only (nothing to take). */
  href: string | null;
  /** What counts as taking it, in the words the page shows. */
  conversion: string | null;
}

export const OFFER_MARKET_NOTE =
  "An offer is not a market number: nothing here is summed into a seller count, a price index or a settlement total.";

/** The offer records, by property. An empty array is an answer: this property has nothing to sell today. */
export const PROPERTY_OFFERS: Readonly<Record<DeveloperPropertyId, readonly PropertyOffer[]>> = {
  "paystage.xyz": [
    {
      id: "paystage.xyz:membership",
      property: "paystage.xyz",
      title: "Developer membership",
      exchange: "One wallet signature joins the developer program; membership gives us a wallet to reach you about listings and allowances.",
      price: "Free",
      href: "/developers",
      conversion: "the membership row stored for the wallet",
    },
    {
      id: "paystage.xyz:hosted-evaluation",
      property: "paystage.xyz",
      title: "Hosted evaluation",
      exchange: "0.002 USDC per call over x402, after the free tier: we run the preflight on our Worker so you do not have to host anything.",
      price: "$0.002 USDC per call",
      href: "/pricing",
      conversion: "a paid call settled over x402",
    },
  ],
  "402board.com": [
    {
      id: "402board.com:featured-slot",
      property: "402board.com",
      title: "Featured slot",
      exchange: "The season's top seller takes the featured slot on the board's front page for the next season; it is won, not bought.",
      price: "Free",
      href: "https://402board.com/",
      conversion: "a season close that commits the slot holder",
    },
  ],
  "intel402.xyz": [],
  "the402pump.fun": [],
  "vouchguard.app": [],
  "mint402.xyz": [
    {
      id: "mint402.xyz:list-an-endpoint",
      property: "mint402.xyz",
      title: "List an endpoint",
      exchange: "Register one x402 endpoint with its source, price and payout address; the funnel probes it and publishes the receipt.",
      price: "Free",
      href: "/mint/register",
      conversion: "a registered endpoint with a receipt",
    },
  ],
};

/** Every offer for one property, in the recorded order. */
export function offersFor(property: DeveloperPropertyId): readonly PropertyOffer[] {
  return PROPERTY_OFFERS[property] ?? [];
}

/** Every offer across the properties, grouped in the fixed property order, empty properties kept. */
export function allOffers(): Array<{ property: (typeof DEVELOPER_PROPERTIES)[number]; offers: readonly PropertyOffer[] }> {
  return DEVELOPER_PROPERTIES.map((property) => ({ property, offers: offersFor(property.id) }));
}

/** Find one offer by id, for a click handler that must not invent an id. */
export function offerById(id: string): PropertyOffer | null {
  for (const property of DEVELOPER_PROPERTIES) {
    const found = offersFor(property.id).find((offer) => offer.id === id);
    if (found) return found;
  }
  return null;
}

/**
 * Click and conversion counts for one account, kept apart.
 *
 * They are keyed by offer id and account (`developer_offer_counters`), so one account's interest
 * never inflates another's, and the pair is never collapsed into a rate the page could quote as
 * demand. The store helpers that read and write them live in `lib/developer-store.ts`.
 */
export interface OfferCounts {
  clicks: number;
  conversions: number;
}

export const EMPTY_OFFER_COUNTS: OfferCounts = { clicks: 0, conversions: 0 };

export function countsFor(counters: Readonly<Record<string, OfferCounts>>, offerId: string): OfferCounts {
  return counters[offerId] ?? EMPTY_OFFER_COUNTS;
}

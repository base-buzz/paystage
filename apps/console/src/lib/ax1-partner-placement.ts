/**
 * sport.fun and Upshot are Base App mini apps with no x402 host/payee, not x402 sellers (#1577).
 *
 * `https://console.ax1.vc/llms.txt` (read 2026-12-17) names them among the AX1 Console's partner apps and adds
 * "Live inside Base App and Coinbase's x402 Bazaar". The first half is true at the mini-app level; the second is not
 * supported for either name: the public CDP x402 discovery index has **53,519 resources and 0 contain `sport.fun` or
 * `upshot`**, and neither has an x402 payee in x402scan, Agentic Market, x402-list, the census or the snapshot.
 *
 * What they do have is a placement:
 *  - sport.fun: `https://base.app/app/sport.fun`;
 *  - Upshot: `https://base.app/app/upshot.cards` and `https://base.app/app/upshot.xyz`, plus the AX1 partner
 *    campaign **Upshot × AX1 · Midterm Elections / Ballon d'Or** — a free pack of prediction cards claimed by code
 *    at `https://upshot.cards/sponsor/AX1`, which is not an x402 payment.
 *
 * Base App mini-app listings are not x402 seller listings. Every figure is read from the committed record
 * `ax1-partner-placement.generated.json`, copied from R556 and R549 with their sha256; nothing here is hand-typed.
 * `scripts/check-ax1-partner-placement.mjs` re-derives the record and refuses an x402-seller label for a partner
 * without a measured host and payee.
 */
import PLACEMENT_JSON from "@/lib/ax1-partner-placement.generated.json";

export type PartnerPlacement = {
  kind: "base-app-mini-app";
  label: string;
  baseAppUrls: string[];
  campaignName: string | null;
  campaignUrl: string | null;
  /** A measured x402 host for this partner, or null. sport.fun's root is a game page, not an x402 seller. */
  x402Host: string | null;
  /** A measured x402 payee for this partner, or null. */
  x402Payee: string | null;
  /** True only when the partner has a resource in the CDP x402 discovery index. */
  x402BazaarListed: boolean;
};

export type PlacedPartner = {
  name: string;
  placement: PartnerPlacement;
  sources: {
    payee: string;
    placement: string;
    directoryHits: Record<string, string | number> | null;
  };
  probedRoot?: { host: string | null; rootStatus: number | null; wellKnownX402: number | null };
  campaignNote?: string;
};

export type Ax1PartnerPlacementRecord = {
  schema: string;
  at: string;
  console: { name: string; llms: string; readAt: string; partnerListQuote: string };
  bazaar: {
    url: string;
    totalResources: number;
    partnerMatches: number;
    names: string[];
    readAt: string;
    note: string;
  };
  partners: PlacedPartner[];
  source: Array<{ what: string; path: string; sha256: string; at: string }>;
};

export const AX1_PARTNER_PLACEMENT = PLACEMENT_JSON as unknown as Ax1PartnerPlacementRecord;

/** The two partners this row places, Base App links and (for Upshot) the AX1 campaign. */
export const placedPartners: readonly PlacedPartner[] = AX1_PARTNER_PLACEMENT.partners;

/** The one partner by name, or undefined. */
export function placedPartner(name: string): PlacedPartner | undefined {
  return placedPartners.find((partner) => partner.name.toLowerCase() === name.trim().toLowerCase());
}

/**
 * One partner's placement sentence: where it lives, what campaign it has, and that it has no x402 host/payee.
 *
 * It never says the partner is an x402 seller, and it never repeats the Console's x402-Bazaar clause: the Bazaar
 * search found 0 of 53,519.
 */
export function partnerPlacementSentence(partner: PlacedPartner): string {
  const links = partner.placement.baseAppUrls.join(", ");
  const campaign = partner.placement.campaignUrl
    ? ` Its AX1 campaign is the free prediction-card pack at ${partner.placement.campaignUrl}.`
    : "";
  const noHostPayee =
    partner.placement.x402Host === null && partner.placement.x402Payee === null
      ? "no x402 host/payee"
      : "x402 host/payee unverified";
  return `${partner.name} is a Base App mini app (${links}), not an x402 seller: ${noHostPayee}, and ${
    partner.placement.x402BazaarListed ? "it is listed in Coinbase's x402 Bazaar" : "it is not listed in Coinbase's x402 Bazaar"
  } (0 of ${AX1_PARTNER_PLACEMENT.bazaar.totalResources.toLocaleString("en-US")} resources).${campaign}`;
}

/** Both placement sentences, in the Console's own order (sport.fun, then Upshot). */
export function partnerPlacementSentences(): string {
  return placedPartners.map(partnerPlacementSentence).join(" ");
}

/** The Bazaar scope, so a page can state the check behind "not listed" instead of asserting it bare. */
export function partnerBazaarScope(): Ax1PartnerPlacementRecord["bazaar"] {
  return AX1_PARTNER_PLACEMENT.bazaar;
}

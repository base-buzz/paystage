import offersJson from "@/lib/offers.generated.json";

/**
 * Property offers (#1635): a labelled, property-scoped offer panel for each property's
 * key-holder dashboard.
 *
 * The offers record is the generated mirror of `docs/state/offers.json` (ops). It is read-only
 * data: each offer states what is given, what is asked in return, its price or that it is free,
 * who it is for, and a disclosure that says what it is (paid placement / paid plan / free —
 * never editorial).
 *
 * Two rules live here and are tested:
 *   - **Featured needs a recorded offer.** A placement (or a non-null `featured` entry) must
 *     reference a recorded `featured_slot` offer on the same property and cover its price.
 *   - **Offers are their own ledger.** `ledger: "offer"` never enters the market number; clicks
 *     and conversions are counted in `public.offer_events`, per offer, never in `public.events`.
 */

export const OFFER_PROPERTIES = [
  "paystage.xyz",
  "402board.com",
  "intel402.xyz",
  "the402pump.fun",
  "vouchguard.app",
  "mint402.xyz",
] as const;

export type OfferProperty = (typeof OFFER_PROPERTIES)[number];

export function isOfferProperty(value: unknown): value is OfferProperty {
  return typeof value === "string" && (OFFER_PROPERTIES as readonly string[]).includes(value);
}

export const OFFER_KINDS = ["featured_slot", "plan", "upgrade"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];

export const OFFER_EVENT_KINDS = ["click", "conversion"] as const;
export type OfferEventKind = (typeof OFFER_EVENT_KINDS)[number];

export const OFFER_EVENTS_TABLE = "offer_events";

export interface OfferPrice {
  amountUsdc: number;
  unit: string;
  currency: "USDC";
}

export interface PropertyOffer {
  id: string;
  property: OfferProperty;
  kind: OfferKind;
  title: string;
  gives: string;
  asks: string;
  price: OfferPrice | null;
  free: boolean;
  priceLabel: string;
  audience: string;
  label: string;
  disclosure: string;
  status: "available" | "recorded" | "retired";
  recordedAt: string;
  cta: { label: string; href: string };
}

export interface OfferPlacement {
  property: OfferProperty;
  seller: string;
  offerId: string;
  recordedAt: string;
  paidAt: string;
  startsAt: string;
  endsAt: string;
  paidUsdc: number;
}

export interface OffersRecord {
  schema: string;
  row: number;
  measured_on: string;
  ledger: "offer";
  properties: readonly string[];
  offers: PropertyOffer[];
  featured: Partial<Record<OfferProperty, string | null>>;
  placements: OfferPlacement[];
  counting: { event_table: string; kinds: readonly string[]; keyed_by: string };
  market_number: {
    source: string;
    line_at: string;
    ledger: "market";
    unchanged_by_offers: boolean;
    providers: number;
    transfers7d: number;
    income7dCounted: number;
  };
}

export interface OfferEventInput {
  offerId: unknown;
  kind: unknown;
  property?: unknown;
  at?: unknown;
}

export interface OfferEvent {
  offerId: string;
  property: OfferProperty;
  kind: OfferEventKind;
  at: string;
}

export interface OfferCounts {
  offerId: string;
  property: OfferProperty;
  clicks: number;
  conversions: number;
}

/** The generated mirror of docs/state/offers.json. */
export const OFFERS_RECORD = offersJson as unknown as OffersRecord;

const ISO_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/;

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isIso(value: unknown): value is string {
  return text(value) && ISO_RE.test(value.trim()) && Number.isFinite(Date.parse(value));
}

export function formatOfferPrice(offer: Pick<PropertyOffer, "free" | "price">): string {
  if (offer.free === true) return "Free";
  const amount = offer.price?.amountUsdc;
  const unit = offer.price?.unit;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || !text(unit)) return "";
  return `$${amount} USDC / ${unit}`;
}

/** The offers for one property, in record order; an unknown property sees none. */
export function offersForProperty(property: string, record: OffersRecord = OFFERS_RECORD): PropertyOffer[] {
  if (!isOfferProperty(property)) return [];
  return record.offers.filter((offer) => offer.property === property);
}

/** Placement guard: a featured seller needs a recorded featured_slot offer on that property. */
export function placementProblems(placement: OfferPlacement, record: OffersRecord = OFFERS_RECORD): string[] {
  const problems: string[] = [];
  const where = `placement (${placement?.seller ?? "no seller"} on ${placement?.property ?? "no property"})`;
  if (!isOfferProperty(placement?.property)) problems.push(`${where} property is not one of the six`);
  if (!text(placement?.seller)) problems.push(`${where} has no seller`);
  if (!isIso(placement?.recordedAt)) problems.push(`${where} recordedAt must be an ISO date`);
  if (!isIso(placement?.paidAt)) problems.push(`${where} paidAt must be an ISO date`);
  if (!isIso(placement?.startsAt)) problems.push(`${where} startsAt must be an ISO instant`);
  if (!isIso(placement?.endsAt)) problems.push(`${where} endsAt must be an ISO instant`);
  if (isIso(placement?.startsAt) && isIso(placement?.endsAt) && Date.parse(placement.endsAt) <= Date.parse(placement.startsAt)) {
    problems.push(`${where} endsAt must be after startsAt`);
  }
  const offer = record.offers.find((entry) => entry.id === placement?.offerId);
  if (!offer) {
    problems.push(`${where} does not reference a recorded featured_slot offer: ${JSON.stringify(placement?.offerId)}`);
    return problems;
  }
  if (offer.property !== placement.property) {
    problems.push(`${where} references offer ${offer.id} on ${offer.property}, not ${placement.property}`);
  }
  if (offer.kind !== "featured_slot") {
    problems.push(`${where} references offer ${offer.id} of kind ${offer.kind}, not featured_slot`);
  }
  if (!isIso(offer.recordedAt)) {
    problems.push(`${where} references offer ${offer.id}, which has no recorded offer date`);
  }
  if (offer.free !== true) {
    const price = offer.price?.amountUsdc ?? 0;
    if (typeof placement.paidUsdc !== "number" || !Number.isFinite(placement.paidUsdc) || placement.paidUsdc < price) {
      problems.push(`${where} paidUsdc ${JSON.stringify(placement.paidUsdc)} does not cover the recorded offer price ${JSON.stringify(price)}`);
    }
  }
  return problems;
}

/** The whole record guard: copy, price/free, labels, placements and the offer ledger. */
export function validateOffersRecord(record: OffersRecord = OFFERS_RECORD): string[] {
  const problems: string[] = [];
  if (record?.ledger !== "offer") problems.push("offers record must carry ledger: offer");
  if (record?.market_number?.ledger !== "market" || record?.market_number?.unchanged_by_offers !== true) {
    problems.push("offers record must state the market number is the market ledger and unchanged by offers");
  }
  if (!Array.isArray(record?.offers) || record.offers.length === 0) {
    problems.push("offers record has no offers");
    return problems;
  }
  const ids = new Set<string>();
  for (const [index, offer] of record.offers.entries()) {
    const where = `offer ${index} (${offer?.id ?? "no id"})`;
    if (!text(offer?.id) || ids.has(offer.id)) problems.push(`${where} id is missing or duplicated`);
    ids.add(offer?.id ?? "");
    if (!isOfferProperty(offer?.property)) problems.push(`${where} property is not one of the six`);
    if (!OFFER_KINDS.includes(offer?.kind)) problems.push(`${where} kind must be featured_slot, plan or upgrade`);
    if (!text(offer?.title)) problems.push(`${where} has no title`);
    if (!text(offer?.gives)) problems.push(`${where} does not state what it gives`);
    if (!text(offer?.asks)) problems.push(`${where} does not state what is asked in return`);
    if (!text(offer?.audience)) problems.push(`${where} does not state who it is for`);
    if (!text(offer?.label) || !/^Offer\b/.test(offer.label)) problems.push(`${where} label must start with "Offer"`);
    if (!text(offer?.disclosure) || !/not editorial/i.test(offer.disclosure) || !/not part of the market number/i.test(offer.disclosure)) {
      problems.push(`${where} disclosure must say it is not editorial and never part of the market number`);
    }
    if (offer?.free === true) {
      if (offer.price !== null) problems.push(`${where} is free and must carry price: null`);
    } else if (offer?.free === false) {
      if (!offer.price || typeof offer.price.amountUsdc !== "number" || offer.price.amountUsdc <= 0 || offer.price.currency !== "USDC") {
        problems.push(`${where} is paid and must carry a positive USDC price`);
      }
    } else {
      problems.push(`${where} must say free: true or free: false`);
    }
    const expectedPrice = formatOfferPrice(offer);
    if (offer?.priceLabel !== expectedPrice) {
      problems.push(`${where} priceLabel ${JSON.stringify(offer?.priceLabel)} does not match ${JSON.stringify(expectedPrice)}`);
    }
    if (offer?.kind === "featured_slot") {
      if (offer.free !== false) problems.push(`${where} featured slot must be a paid placement`);
      if (!/paid placement/i.test(offer.label ?? "")) problems.push(`${where} featured slot label must say paid placement`);
    }
  }
  for (const property of OFFER_PROPERTIES) {
    if (!record.offers.some((offer) => offer.property === property)) problems.push(`${property} has no offers`);
  }
  const featured = record.featured ?? {};
  const placements = record.placements ?? [];
  for (const property of Object.keys(featured) as OfferProperty[]) {
    if (!isOfferProperty(property)) problems.push(`featured names an unknown property ${property}`);
    const seller = featured[property];
    if (seller === null || seller === undefined) continue;
    const valid = placements.some(
      (placement) =>
        placement.property === property &&
        placement.seller === seller &&
        placementProblems(placement, record).length === 0,
    );
    if (!valid) {
      problems.push(
        `featured seller ${String(seller)} on ${property} has no recorded featured_slot offer placement — a seller can be featured only through a recorded offer`,
      );
    }
  }
  for (const [index, placement] of placements.entries()) {
    for (const problem of placementProblems(placement, record)) problems.push(`placements[${index}]: ${problem}`);
  }
  return problems;
}

/** Validate one click/conversion event against the recorded offers. */
export function validateOfferEvent(input: OfferEventInput, record: OffersRecord = OFFERS_RECORD): string[] {
  const problems: string[] = [];
  const offer = record.offers.find((entry) => entry.id === input?.offerId);
  if (!offer) return [`offer event names an unknown offer id ${JSON.stringify(input?.offerId)}`];
  if (!OFFER_EVENT_KINDS.includes(input?.kind as OfferEventKind)) {
    problems.push(`offer event kind must be one of ${OFFER_EVENT_KINDS.join(", ")}`);
  }
  if (input.property !== undefined && input.property !== offer.property) {
    problems.push(`offer event property ${JSON.stringify(input.property)} does not match ${offer.property}`);
  }
  if (input.at !== undefined && !isIso(input.at)) {
    problems.push("offer event at must be an ISO instant");
  }
  return problems;
}

/** Normalise a validated event into the row written to public.offer_events. */
export function buildOfferEvent(
  input: OfferEventInput,
  record: OffersRecord = OFFERS_RECORD,
): { ok: true; event: OfferEvent; property: OfferProperty } | { ok: false; problems: string[] } {
  const problems = validateOfferEvent(input, record);
  if (problems.length > 0) return { ok: false, problems };
  const offer = record.offers.find((entry) => entry.id === input.offerId)!;
  return {
    ok: true,
    property: offer.property,
    event: {
      offerId: offer.id,
      property: offer.property,
      kind: input.kind as OfferEventKind,
      at: isIso(input.at) ? new Date(input.at).toISOString() : new Date().toISOString(),
    },
  };
}

/** Count click and conversion rows per offer; unknown/invalid rows never increment an offer. */
export function countOfferEvents(
  record: OffersRecord,
  events: Array<{ offerId?: unknown; offer_id?: unknown; kind?: unknown; property?: unknown }>,
): OfferCounts[] {
  const counts = new Map<string, OfferCounts>();
  for (const offer of record.offers) {
    counts.set(offer.id, { offerId: offer.id, property: offer.property, clicks: 0, conversions: 0 });
  }
  for (const event of events) {
    const offerId = (event.offerId ?? event.offer_id) as string;
    const row = counts.get(offerId);
    if (!row) continue;
    if (event.kind === "click") row.clicks += 1;
    if (event.kind === "conversion") row.conversions += 1;
  }
  return [...counts.values()];
}

/** Fold offers into a copy of the market line — the market line comes back exactly unchanged. */
export function marketNumberUnchanged<T extends object>(
  marketLine: T,
  record: OffersRecord = OFFERS_RECORD,
): { market: T; offerLedger: { ledger: "offer"; offers: number }; unchanged: boolean } {
  if (record.ledger !== "offer") throw new Error("offers must carry ledger: offer and never enter the market ledger");
  const market = JSON.parse(JSON.stringify(marketLine)) as T;
  return {
    market,
    offerLedger: { ledger: "offer", offers: record.offers.length },
    unchanged: JSON.stringify(market) === JSON.stringify(marketLine),
  };
}

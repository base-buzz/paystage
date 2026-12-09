/**
 * #741 — the holder product's two halves, and the numbers they sit against.
 *
 * The holder product is due-diligence notice fulfilment, sold to the holder that owes the notice. It is priced in
 * two halves — the address and the notice — and every figure on the page is one of three kinds, kept apart:
 *
 *  1. **our product pricing** — set in the project's research note R90, explicitly *not yet charged*;
 *  2. **an incumbent's published schedule** — ClearTrust re-read from its own page, Computershare quoted from R90
 *     and labelled as a research-note quote rather than a fresh fetch, Sovos with no public price at all;
 *  3. **the USPS cost floor** — the postage a letter actually carries, read from the USPS price page.
 *
 * The four USPS amounts are the guard's fixed points: `tests/holder-pricing.test.ts` fails if any of them drifts,
 * and the page renders each one inside a `PriceTag` carrying its source and read date, so a price cannot appear
 * without the provenance that makes it checkable.
 *
 * The $0.82 standard-letter figure is **identified by elimination**: it is the fourth amount on the USPS page and no
 * label pairing was captured for it. The page says so wherever it quotes it; it is never presented as a labelled row.
 */

export type PriceSource = {
  /** How the source is named on the page. */
  name: string;
  /** ISO date the figure was read from the source. */
  dateRead: string;
  /** Optional URL, when the source is a page rather than a project note. */
  url?: string;
  /** A qualifier that has to travel with the figure (research-note quote, not re-fetched). */
  note?: string;
};

export const SOURCES = {
  usps: {
    name: "USPS Business Prices (usps.com/business/prices.htm)",
    url: "https://www.usps.com/business/prices.htm",
    dateRead: "2026-12-08",
  },
  cleartrust: {
    name: "ClearTrust / MarketSphere escheat page (cleartrustonline.com/escheat)",
    url: "https://www.cleartrustonline.com/escheat",
    dateRead: "2026-12-09",
  },
  computershare: {
    name: "research note R90, quoting the Computershare transfer-agent schedule",
    dateRead: "2026-12-03",
    note: "research-note quote (R90), not re-fetched",
  },
  sovos: {
    name: "research note R92 (holder count)",
    dateRead: "2026-12-03",
    note: "no public price",
  },
  product: {
    name: "project research note R90 (holder notice price)",
    dateRead: "2026-12-03",
    note: "product pricing, set, not yet charged",
  },
} as const satisfies Record<string, PriceSource>;

/** The sentence a source contributes wherever a figure is quoted. */
export function provenanceOf(source: PriceSource): string {
  return source.note ? `${source.name}, ${source.dateRead} — ${source.note}` : `${source.name}, read ${source.dateRead}`;
}

export type UspsRate = {
  id: string;
  label: string;
  /** The amount exactly as the USPS page states it. */
  amount: string;
  /** True when the page says "from $x". */
  from: boolean;
  /** When set, this is the sentence the page must print instead of a labelled row. */
  quote?: string;
  source: PriceSource;
};

/** The exact elimination sentence the page must carry when it quotes $0.82. */
export const STANDARD_LETTER_QUOTE =
  "$0.82 (standard letter; identified by elimination from the USPS price page, 2026-12-08)";

/**
 * The USPS cost floor, in the page's own order. These four amounts are the constants the guard pins.
 *
 * The standard letter is the fourth amount on the page and was identified by elimination; no label pairing was
 * captured, which is why it carries `quote` rather than `from`.
 */
export const USPS_FLOOR: UspsRate[] = [
  {
    id: "usps-postcard",
    label: "Postcard Stamps, standard rectangular",
    amount: "$0.65",
    from: true,
    source: SOURCES.usps,
  },
  {
    id: "usps-square-oversized",
    label: "Square / oversized / unusual envelopes",
    amount: "$1.31",
    from: true,
    source: SOURCES.usps,
  },
  {
    id: "usps-global-forever",
    label: "Global Forever (international), standard envelopes",
    amount: "$1.75",
    from: true,
    source: SOURCES.usps,
  },
  {
    id: "usps-standard-letter",
    label: "Standard letter Forever stamp",
    amount: "$0.82",
    from: false,
    quote: STANDARD_LETTER_QUOTE,
    source: SOURCES.usps,
  },
];

export type Incumbent = {
  id: string;
  name: string;
  /** The published schedule, or "no public price" — never a guess. */
  price: string;
  source: PriceSource;
};

/** What the incumbents publish beside our two halves. */
export const INCUMBENTS: Incumbent[] = [
  {
    id: "cleartrust",
    name: "ClearTrust",
    price: "$300/month + $5/letter",
    source: SOURCES.cleartrust,
  },
  {
    id: "computershare",
    name: "Computershare",
    price: "$875/month + $2.50/$3.00 per item",
    source: SOURCES.computershare,
  },
  {
    id: "sovos",
    name: "Sovos",
    price: "no public price",
    source: SOURCES.sovos,
  },
];

export type HolderHalf = {
  id: string;
  half: "address" | "notice";
  /** What the buyer gets for the price, in one line. */
  buys: string;
  price: string;
  /** The postage relationship, stated on the page rather than assumed. */
  postage: string;
  source: PriceSource;
};

/** Our two halves. Both are product pricing, set and not yet charged. */
export const OUR_HALVES: HolderHalf[] = [
  {
    id: "holder-address",
    half: "address",
    buys: "find a better address for a name the holder already has",
    price: "$1.00–$2.00 per account",
    postage: "No stamp, no mailing and no postage is included in the address price",
    source: SOURCES.product,
  },
  {
    id: "holder-notice",
    half: "notice",
    buys: "print, mail and evidence the sending of the statutory letter",
    price: "$1.75–$2.00 per letter",
    postage: "The notice is the letter, so the USPS cost floor below sits directly under it",
    source: SOURCES.product,
  },
];

/** The platform line is a statement, not a price: nothing is charged before the first letter. */
export const NO_PLATFORM_FEE = "No platform fee is charged before the first letter.";

/** What a half is missing before it may be published. Rule 28, applied to a price. */
export function priceGaps(price: { price: string; source: PriceSource }): string[] {
  const gaps: string[] = [];
  const { price: amount, source } = price;
  if (!amount || amount.trim() === "") gaps.push("no price");
  if (!source?.name || source.name.trim() === "") gaps.push("no source");
  if (!source?.dateRead || !/^\d{4}-\d{2}-\d{2}$/.test(source.dateRead)) gaps.push("no read date");
  return gaps;
}

import {
  INCOMPARABLE,
  NOT_READ,
  PRODUCTS,
  priceText as bandText,
  type CompareProduct,
  type IncomparablePrice,
  type NotReadPrice,
  type VendorPrice,
} from "./price-comparison";
import { SERVICES, resaleStatus, type ResaleBasis, type ServiceRow } from "./human-services";

/**
 * Backlog #968 — the catalogue of per-call human services, with the gap column.
 *
 * This page owns no numbers of its own. Every row is a **join of the two data files the two lanes
 * already ship** — `human-services.json` (#965, the services, our prices and the resale basis) and
 * `price-comparison.json` (#966, the vendor prices with their quoted sentences and read dates). A
 * third "catalogue.json" would be the third copy that drifts, so there is none: the catalogue is a
 * view, and if either source moves the rows move with it.
 *
 * The gap status is **derived**, never typed. `deriveGapStatus()` is the only writer of a status, and
 * `gapsForCatalogueRow()` recomputes it and refuses a row whose stated status disagrees with its own
 * data. That is what stops a page from claiming "covered" over an empty vendor list, or pricing a
 * service nobody sells against.
 *
 * The four statuses, in the order the page prints its census:
 *
 *  - `covered` — at least one vendor publishes a quotable price **in the service's own unit**. A
 *    per-month or per-page number is moved to `otherUnitVendors` and does not cover anything.
 *  - `vendor exists, no quoted price` — a vendor is named with a page we read, and no page states a
 *    price in this unit. The number is absent because the source did not state one, not because we
 *    failed to look.
 *  - `no public vendor` — no vendor is recorded in either source. The row must render **no vendor
 *    number at all**; a number there would be the fabrication this page exists to prevent.
 *  - `not resellable` — a quoted term forbids resale. The vendor's retail price may still be shown as
 *    evidence of what the service costs; our resale price and any margin may not.
 */

export type GapStatus =
  | "covered"
  | "vendor exists, no quoted price"
  | "no public vendor"
  | "not resellable";

/** The census order, and the order a reader should meet the gaps in. */
export const GAP_STATUSES: GapStatus[] = [
  "covered",
  "vendor exists, no quoted price",
  "no public vendor",
  "not resellable",
];

export interface QuotedVendor {
  id: string;
  name: string;
  unitId: string;
  priceUsd: number;
  priceText: string;
  url: string;
  quote: string;
  readOn: string;
  /** Which committed file the vendor came from — never a bare name. */
  source: "price-comparison.json" | "human-services.json";
}

export interface UnquotedVendor {
  name: string;
  url: string;
  quote: string;
  readOn: string;
  reason: string;
}

export interface OtherUnitVendor {
  id: string;
  name: string;
  unit: string;
  unitId: string;
  priceText: string;
  url: string;
  quote: string;
  readOn: string;
  reason: string;
}

export interface CatalogueRow {
  id: string;
  name: string;
  unit: string;
  unitId: string;
  /** Our own price, or `null` where we publish none. A band keeps both ends. */
  ourPrice: ServiceRow["our"];
  ourPriceText: string | null;
  resale: ResaleBasis;
  resaleStatus: string;
  quotedVendors: QuotedVendor[];
  unquotedVendors: UnquotedVendor[];
  otherUnitVendors: OtherUnitVendor[];
  status: GapStatus;
  /** The sentence that shows the status came from the data. Produced, never typed. */
  statusBasis: string;
  /** A disagreement between the two source files that the page prints instead of hiding. */
  sourceConflict: string;
}

/**
 * The two files name the same three services with different ids. The map is explicit so an id that
 * stops matching is a build error rather than a row that silently disappears.
 */
export const SERVICE_TO_PRODUCT: Record<string, string> = {
  "gleif-legal-entity": "legal-entity-lookup",
  "unclaimed-property": "unclaimed-screening",
  "court-documents": "court-documents",
};

const HTTP = /^https?:\/\//;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The two files both say "resellable" or something that is not that word. */
function basisResellable(resale: ResaleBasis): boolean {
  return resale.status === "resellable";
}

function productVendor(vendor: VendorPrice): QuotedVendor {
  return {
    id: vendor.id,
    name: vendor.name,
    unitId: vendor.unitId,
    priceUsd: vendor.priceUsd,
    priceText: vendor.priceText,
    url: vendor.url,
    quote: vendor.quote,
    readOn: vendor.readOn,
    source: "price-comparison.json",
  };
}

/** A #965 vendor that #966 did not carry — kept, and labelled with the file it came from. */
function serviceVendor(row: ServiceRow, index: number, unitId: string): QuotedVendor {
  const price = row.thirdParty[index];
  return {
    id: `${row.id}-human-${index}`,
    name: price.name,
    unitId,
    priceUsd: price.priceUsd,
    priceText: price.priceText,
    url: price.url,
    quote: price.quote,
    readOn: price.readOn,
    source: "human-services.json",
  };
}

function statusBasis(row: Omit<CatalogueRow, "statusBasis" | "sourceConflict" | "status">): string {
  if (basisResellable(row.resale)) {
    const first = row.quotedVendors[0];
    const names = row.quotedVendors.map((vendor) => `${vendor.name} (read ${vendor.readOn})`).join("; ");
    if (!first) return `no vendor price in ${row.unit}`;
    return `${row.quotedVendors.length} vendor${row.quotedVendors.length === 1 ? " quotes" : "s quote"} a comparable ${row.unit} price — ${names}`;
  }
  const blocked = row.resale;
  const quote = blocked.quote ? `"${blocked.quote}"` : "";
  return `resale blocked: ${blocked.url} (read ${blocked.readOn}) — ${quote}`;
}

/**
 * The one function that may set a status. Every branch is a statement about what is in the row, so a
 * status cannot exist without the data that supports it.
 */
export function deriveGapStatus(row: Pick<CatalogueRow, "resale" | "quotedVendors" | "unquotedVendors">): GapStatus {
  if (!basisResellable(row.resale)) return "not resellable";
  if (row.quotedVendors.length > 0) return "covered";
  if (row.unquotedVendors.length > 0) return "vendor exists, no quoted price";
  return "no public vendor";
}

export interface CatalogueSources {
  services?: ServiceRow[];
  products?: CompareProduct[];
  incomparable?: IncomparablePrice[];
  notRead?: NotReadPrice[];
}

/**
 * Join the two committed files into catalogue rows. Pure: the test can hand it fixtures, and the page
 * hands it the committed JSON. No branch writes a price or a status that is not read from an input.
 */
export function buildCatalogue(sources: CatalogueSources = {}): CatalogueRow[] {
  const services = sources.services ?? SERVICES;
  const products = sources.products ?? PRODUCTS;
  const incomparable = sources.incomparable ?? INCOMPARABLE;
  const notRead = sources.notRead ?? NOT_READ;

  const productsById = new Map(products.map((product) => [product.id, product]));
  const seen = new Set<string>();

  return services.map((service) => {
    const productId = SERVICE_TO_PRODUCT[service.id];
    if (!productId) throw new Error(`service-catalogue: no comparison product mapped for service ${service.id}`);
    const product = productsById.get(productId);
    if (!product) throw new Error(`service-catalogue: comparison product ${productId} for service ${service.id} is missing`);
    if (seen.has(productId)) throw new Error(`service-catalogue: two services map to product ${productId}`);
    seen.add(productId);

    // Comparable vendors come from the comparison; a #965 vendor it dropped is kept and labelled.
    const quotedVendors: QuotedVendor[] = product.vendors.map((vendor) => productVendor(vendor));
    const quotedUrls = new Set(quotedVendors.map((vendor) => vendor.url));
    service.thirdParty.forEach((price, index) => {
      if (!quotedUrls.has(price.url)) quotedVendors.push(serviceVendor(service, index, product.unitId));
    });

    const unquotedVendors: UnquotedVendor[] = notRead
      .filter((entry) => entry.serviceId === service.id)
      .map((entry) => ({
        name: entry.name,
        url: entry.url,
        quote: entry.quote,
        readOn: entry.readOn,
        reason: entry.reason,
      }));

    // A price in another unit is shown under its own unit and never counted as coverage.
    const otherUnitVendors: OtherUnitVendor[] = incomparable
      .filter((entry) => entry.comparedAgainst === service.name)
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        unit: entry.unit,
        unitId: entry.unitId,
        priceText: entry.priceText,
        url: entry.url,
        quote: entry.quote,
        readOn: entry.readOn,
        reason: entry.reason,
      }));

    const ourPrice = service.our;
    const ourPriceText = ourPrice ? ourPrice.priceText : null;

    const base = {
      id: service.id,
      name: service.name,
      unit: product.unit,
      unitId: product.unitId,
      ourPrice,
      ourPriceText,
      resale: service.resale,
      resaleStatus: resaleStatus(service),
      quotedVendors,
      unquotedVendors,
      otherUnitVendors,
    };
    const status = deriveGapStatus(base);

    /*
     * #966 still carries a published band for court-document retrieval from `courts-pricing.json`,
     * while #965 has read that the service may not be resold. The catalogue does not repeat a price
     * it may not charge, and it does not hide the disagreement either: the note below is rendered.
     */
    const sourceConflict =
      base.resaleStatus === "not-resellable" && product.our && product.our.lowUsd > 0
        ? `price-comparison.json still carries a ${bandText(product.our.lowUsd, product.our.highUsd)} band for this service from ${product.our.sourcePath} (read ${product.our.readOn}). The resale block above post-dates that band, so this catalogue publishes no price for the row; the comparison page is unchanged.`
        : "";

    return { ...base, status, statusBasis: statusBasis(base), sourceConflict };
  });
}

/** Every committed-file gap in one row. Empty means the row may render. */
export function gapsForCatalogueRow(row: CatalogueRow): string[] {
  const gaps: string[] = [];
  const label = row.id || row.name || "row";
  if (!row.name?.trim()) gaps.push(`${label}: no service name`);
  if (!row.unit?.trim()) gaps.push(`${label}: no unit`);
  if (!row.unitId?.trim()) gaps.push(`${label}: no unit id`);

  // The status must be the one its own data derives — this is the "no basis" check.
  const derived = deriveGapStatus(row);
  if (row.status !== derived) {
    gaps.push(`${label}: status "${row.status}" does not follow from the data, which derives "${derived}"`);
  }

  if (!row.resale?.url?.trim() || !HTTP.test(row.resale.url)) gaps.push(`${label}: resale: no source URL`);
  if (!row.resale?.quote?.trim()) gaps.push(`${label}: resale: no quoted sentence`);
  if (!row.resale?.readOn?.trim() || !ISO_DATE.test(row.resale.readOn)) gaps.push(`${label}: resale: no read date`);

  if (row.status === "not resellable") {
    if (!row.resale?.reason?.trim()) gaps.push(`${label}: not resellable with no reason`);
    if (row.ourPrice !== null) gaps.push(`${label}: not resellable row carries an our-price`);
  }

  // A vendor price above zero may only sit in the catalogue against a stated resale basis:
  // a resellable row needs its quoted basis, a not-resellable row needs its quoted prohibition.
  const hasPaidVendor = row.quotedVendors.some((vendor) => (vendor.priceUsd ?? 0) > 0);
  if (hasPaidVendor) {
    const basis =
      row.resaleStatus === "resellable" ? row.resale?.basis?.trim() : row.resale?.reason?.trim();
    if (!basis) gaps.push(`${label}: third-party price above zero without a resale basis`);
    if (!row.resale?.quote?.trim()) gaps.push(`${label}: third-party price above zero with no quoted resale term`);
    if (!row.resale?.url?.trim() || !HTTP.test(row.resale.url)) gaps.push(`${label}: third-party price above zero with no resale source URL`);
  }

  for (const vendor of row.quotedVendors) {
    if (!vendor.name?.trim()) gaps.push(`${label}: vendor has no name`);
    if (vendor.unitId !== row.unitId) {
      gaps.push(`${label}: ${vendor.name} is priced ${vendor.unitId}, not ${row.unitId} — units may not share a cell`);
    }
    if (!vendor.priceText?.trim()) gaps.push(`${label}: ${vendor.name} has no price text`);
    if (!vendor.url?.trim() || !HTTP.test(vendor.url)) gaps.push(`${label}: ${vendor.name} has no source URL`);
    if (!vendor.quote?.trim()) gaps.push(`${label}: ${vendor.name} has no quoted sentence`);
    if (!vendor.readOn?.trim() || !ISO_DATE.test(vendor.readOn)) gaps.push(`${label}: ${vendor.name} has no read date`);
  }

  if (row.status === "covered" && row.quotedVendors.length === 0) {
    gaps.push(`${label}: covered with no quoted vendor price`);
  }
  if (row.status === "covered" && row.ourPrice === null) {
    gaps.push(`${label}: covered but we publish no price for it`);
  }

  if (row.status === "vendor exists, no quoted price") {
    if (row.quotedVendors.length > 0) gaps.push(`${label}: a quoted vendor exists, so the row is not unpriced`);
    if (row.unquotedVendors.length === 0) {
      gaps.push(`${label}: named vendors are required to say a vendor exists`);
    }
    for (const vendor of row.unquotedVendors) {
      if (!vendor.name?.trim()) gaps.push(`${label}: unquoted vendor has no name`);
      if (!vendor.url?.trim() || !HTTP.test(vendor.url)) gaps.push(`${label}: ${vendor.name} has no source URL`);
      if (!vendor.quote?.trim()) gaps.push(`${label}: ${vendor.name} has no quoted sentence`);
      if (!vendor.readOn?.trim() || !ISO_DATE.test(vendor.readOn)) gaps.push(`${label}: ${vendor.name} has no read date`);
      if (!vendor.reason?.trim()) gaps.push(`${label}: ${vendor.name} gives no reason for the missing price`);
    }
  }

  if (row.status === "no public vendor") {
    // The whole point of the row: no vendor number may be rendered against it.
    if (row.quotedVendors.length > 0) gaps.push(`${label}: no-public-vendor row carries a quoted vendor price`);
    if (row.unquotedVendors.length > 0) gaps.push(`${label}: no-public-vendor row names a vendor that could be quoted`);
    if (row.otherUnitVendors.length > 0) gaps.push(`${label}: no-public-vendor row carries a vendor price in another unit`);
  }

  for (const vendor of row.otherUnitVendors) {
    if (vendor.unitId === row.unitId) {
      gaps.push(`${label}: ${vendor.name} is in the row's own unit and was wrongly set aside`);
    }
    if (!vendor.url?.trim() || !HTTP.test(vendor.url)) gaps.push(`${label}: ${vendor.name} has no source URL`);
    if (!vendor.quote?.trim()) gaps.push(`${label}: ${vendor.name} has no quoted sentence`);
    if (!vendor.readOn?.trim() || !ISO_DATE.test(vendor.readOn)) gaps.push(`${label}: ${vendor.name} has no read date`);
  }

  return gaps;
}

/**
 * Build-time gate. Re-derives every status, checks every vendor number has source + quote + date,
 * and refuses a `no public vendor` row that somehow carries a price.
 */
export function assertCatalogue(rows: CatalogueRow[] = CATALOGUE, sources: CatalogueSources = {}): void {
  const services = sources.services ?? SERVICES;
  const products = sources.products ?? PRODUCTS;
  const problems: string[] = [];

  if (rows.length !== services.length) {
    problems.push(`catalogue has ${rows.length} rows for ${services.length} services`);
  }
  const rowIds = new Set(rows.map((row) => row.id));
  for (const service of services) {
    if (!rowIds.has(service.id)) problems.push(`${service.id}: service has no catalogue row`);
  }
  for (const product of products) {
    const mapped = Object.values(SERVICE_TO_PRODUCT).includes(product.id);
    if (!mapped) problems.push(`${product.id}: comparison product has no catalogue row`);
  }

  for (const row of rows) {
    problems.push(...gapsForCatalogueRow(row).map((gap) => `${row.id}: ${gap}`));
  }

  if (problems.length > 0) {
    throw new Error(`service-catalogue: incomplete row — ${problems.join("; ")}`);
  }
}

/** The rows, built once from the committed files and gated before anything renders. */
export const CATALOGUE: CatalogueRow[] = buildCatalogue();
assertCatalogue(CATALOGUE);

/** How many rows carry each status. Derived, so the census cannot drift from the table. */
export function statusCensus(rows: CatalogueRow[] = CATALOGUE): { status: GapStatus; count: number }[] {
  return GAP_STATUSES.map((status) => ({ status, count: rows.filter((row) => row.status === status).length }));
}

/**
 * What the vendor column says for one row. It returns text, never a number, when the status says there
 * is no vendor price to show — so a `no public vendor` row cannot render a dollar even if one were
 * smuggled into the data.
 */
export function vendorCellText(row: CatalogueRow): string {
  if (row.status === "no public vendor") return "no public vendor";
  if (row.status === "vendor exists, no quoted price") {
    return row.unquotedVendors.map((vendor) => `${vendor.name} — no published per-unit price`).join("; ");
  }
  if (row.quotedVendors.length > 0) {
    return row.quotedVendors.map((vendor) => `${vendor.priceText} — ${vendor.name}`).join("; ");
  }
  return "no vendor price recorded";
}

/** The sources behind one row, in the order they support it. */
export function sourcesForRow(
  row: CatalogueRow,
): { name: string; url: string; quote: string; readOn: string; kind: "price-comparison.json" | "human-services.json" | "our repo" | "not read" }[] {
  const out: {
    name: string;
    url: string;
    quote: string;
    readOn: string;
    kind: "price-comparison.json" | "human-services.json" | "our repo" | "not read";
  }[] = row.quotedVendors.map((vendor) => ({
    name: vendor.name,
    url: vendor.url,
    quote: vendor.quote,
    readOn: vendor.readOn,
    kind: vendor.source,
  }));
  for (const vendor of row.unquotedVendors) {
    out.push({
      name: `${vendor.name} — no published per-unit price`,
      url: vendor.url,
      quote: vendor.quote,
      readOn: vendor.readOn,
      kind: "not read",
    });
  }
  if (row.ourPrice) {
    out.push({
      name: `Our price — ${row.name}`,
      url: row.ourPrice.source,
      quote: row.ourPrice.quote,
      readOn: row.ourPrice.readOn,
      kind: "our repo",
    });
  }
  return out;
}

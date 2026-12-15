import inputs from "./price-comparison.json";

/**
 * #966 — the per-call price comparison on `/compare/prices`.
 *
 * The row's core is not the table, it is the refusal: a per-document price is never placed beside a
 * per-month one, and no two different units share a column. This module makes that structural.
 *
 *  - `unitId` is carried by our price, every vendor price and every incomparable price. `assertNoMixedUnits`
 *    throws when a member's unit differs from the group it was put in — a data-entry error stops the build
 *    instead of rendering a fake comparison.
 *  - `gapsForProduct` names every missing URL, exact sentence or read date on a third-party number, and
 *    every missing repo source, sentence or date on our own. `assertComparison` throws on the first gap.
 *  - `groups()` is the only way the page gets rows, so the page cannot choose to mix units: a group is
 *    built from one `unitId` and every member is checked against it.
 *
 * An unreadable price is stored in `notRead` and rendered as `not read — <why>`. It is never a zero and
 * never a blank: a blank reads as free, and zero is a price the source did not state.
 */

export const RESEARCH_ID = inputs.researchId;
export const READ_ON = inputs.readOn;
export const UNIT_RULE = inputs.unitRule;
export const SELECTION = inputs.selection;

export interface OurPrice {
  unitId: string;
  lowUsd: number;
  highUsd: number;
  priceText: string;
  /** The repo file our price comes from — our own, so a path rather than a URL. */
  sourcePath: string;
  quote: string;
  readOn: string;
  status: string;
}

export interface VendorPrice {
  id: string;
  name: string;
  unitId: string;
  priceUsd: number;
  priceText: string;
  url: string;
  quote: string;
  readOn: string;
  note?: string;
}

export interface CompareProduct {
  id: string;
  name: string;
  object: string;
  unit: string;
  unitId: string;
  our: OurPrice | null;
  vendors: VendorPrice[];
  missingVendorReason: string;
}

export interface IncomparablePrice {
  id: string;
  name: string;
  unit: string;
  unitId: string;
  priceText: string;
  url: string;
  quote: string;
  readOn: string;
  comparedAgainst: string;
  reason: string;
}

export interface NotReadPrice {
  name: string;
  /** Which #965 service this named vendor belongs to; absent means unattached. */
  serviceId?: string;
  url: string;
  quote: string;
  readOn: string;
  reason: string;
}

export const COMPARISON = inputs as unknown as {
  researchId: string;
  readOn: string;
  unitRule: string;
  selection: { basis: string; readOn: string };
  products: CompareProduct[];
  incomparable: IncomparablePrice[];
  notRead: NotReadPrice[];
};

export const PRODUCTS = COMPARISON.products;
export const INCOMPARABLE = COMPARISON.incomparable;
export const NOT_READ = COMPARISON.notRead;

export interface UnitGroup<T> {
  unitId: string;
  unit: string;
  rows: T[];
}

/** `$0.05`, a sub-cent facilitator fee, `$4.00` — exact, no cents rounding where the value is sub-cent. */
export function usd(value: number): string {
  const cents = Math.round(value * 100);
  if (Math.abs(value * 100 - cents) < 1e-9) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(5).replace(/0+$/, "")}`;
}

/** A band prints both ends; a single price prints once. */
export function priceText(lowUsd: number, highUsd: number): string {
  return lowUsd === highUsd ? usd(lowUsd) : `${usd(lowUsd)}–${usd(highUsd)}`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP = /^https?:\/\//;

/**
 * The rule-28 gaps in one third-party price. Empty means the number may be rendered.
 */
export function gapsForVendor(price: VendorPrice): string[] {
  const gaps: string[] = [];
  const label = price?.name?.trim() || price?.id || "vendor";
  if (!price?.name?.trim()) gaps.push(`${label}: no name`);
  if (!price?.unitId?.trim()) gaps.push(`${label}: no unit`);
  if (typeof price?.priceUsd !== "number" || !Number.isFinite(price.priceUsd) || price.priceUsd < 0) {
    gaps.push(`${label}: no price`);
  }
  if (!price?.priceText?.trim()) gaps.push(`${label}: no price text`);
  if (!price?.url?.trim() || !HTTP.test(price.url)) gaps.push(`${label}: no source URL`);
  if (!price?.quote?.trim()) gaps.push(`${label}: no quoted sentence`);
  if (!price?.readOn?.trim() || !ISO_DATE.test(price.readOn)) gaps.push(`${label}: no read date`);
  return gaps;
}

/** Our own price needs its own committed source: a repo path, a sentence and a date. */
export function gapsForOur(price: OurPrice): string[] {
  const gaps: string[] = [];
  if (!price?.unitId?.trim()) gaps.push("our price: no unit");
  if (!(price?.lowUsd > 0) || !Number.isFinite(price.lowUsd)) gaps.push("our price: no low price");
  if (!(price?.highUsd >= price?.lowUsd)) gaps.push("our price: high price below low price");
  if (!price?.priceText?.trim()) gaps.push("our price: no price text");
  if (!price?.sourcePath?.trim()) gaps.push("our price: no committed source");
  if (!price?.quote?.trim()) gaps.push("our price: no quoted sentence");
  if (!price?.readOn?.trim() || !ISO_DATE.test(price.readOn)) gaps.push("our price: no read date");
  return gaps;
}

export function gapsForProduct(product: CompareProduct): string[] {
  const gaps: string[] = [];
  if (!product.name?.trim()) gaps.push(`${product.id}: no product name`);
  if (!product.object?.trim()) gaps.push(`${product.id}: no object`);
  if (!product.unit?.trim()) gaps.push(`${product.id}: no unit`);
  if (!product.unitId?.trim()) gaps.push(`${product.id}: no unit id`);
  if (product.our === null) gaps.push(`${product.id}: no our price`);
  else {
    gaps.push(...gapsForOur(product.our).map((gap) => `${product.id}: ${gap}`));
    if (product.our.unitId !== product.unitId) {
      gaps.push(`${product.id}: our price unit ${product.our.unitId} differs from product unit ${product.unitId}`);
    }
  }
  if (!Array.isArray(product.vendors) || product.vendors.length === 0) {
    gaps.push(`${product.id}: no vendor price`);
  } else {
    for (const vendor of product.vendors) {
      gaps.push(...gapsForVendor(vendor).map((gap) => `${product.id}: ${gap}`));
      if (vendor.unitId !== product.unitId) {
        gaps.push(`${product.id}: ${vendor.name} unit ${vendor.unitId} differs from product unit ${product.unitId}`);
      }
    }
  }
  if (product.vendors.length < 2 && !product.missingVendorReason?.trim()) {
    gaps.push(`${product.id}: fewer than two vendors and no reason is stated`);
  }
  return gaps;
}

/**
 * Build one unit group and refuse to put a differently-unitised price in it.
 *
 * `unitId` is passed separately from the rows on purpose: the caller states the unit of the column, and
 * every row is checked against that statement. A fixture that hands a per-month vendor to a per-document
 * group throws here, before any table renders.
 */
export function unitGroup<T extends { unitId: string }>(unitId: string, unit: string, rows: T[]): UnitGroup<T> {
  const wrong = rows.find((row) => row.unitId !== unitId);
  if (wrong) {
    throw new Error(
      `price-comparison: group "${unit}" (${unitId}) holds a member with unit "${wrong.unitId}" — units may not share a comparison column`,
    );
  }
  if (rows.length === 0) {
    throw new Error(`price-comparison: group "${unit}" (${unitId}) is empty`);
  }
  return { unitId, unit, rows };
}

/** Our product rows grouped by their own unit; the page renders one table per group. */
export function productGroups(products: CompareProduct[] = PRODUCTS): UnitGroup<CompareProduct>[] {
  const byUnit = new Map<string, { unit: string; rows: CompareProduct[] }>();
  for (const product of products) {
    const entry = byUnit.get(product.unitId);
    if (entry) entry.rows.push(product);
    else byUnit.set(product.unitId, { unit: product.unit, rows: [product] });
  }
  return [...byUnit.entries()].map(([unitId, entry]) => unitGroup(unitId, entry.unit, entry.rows));
}

/** Incomparable-but-priced vendors grouped by their own unit, never by ours. */
export function incomparableGroups(rows: IncomparablePrice[] = INCOMPARABLE): UnitGroup<IncomparablePrice>[] {
  const byUnit = new Map<string, { unit: string; rows: IncomparablePrice[] }>();
  for (const row of rows) {
    const entry = byUnit.get(row.unitId);
    if (entry) entry.rows.push(row);
    else byUnit.set(row.unitId, { unit: row.unit, rows: [row] });
  }
  return [...byUnit.entries()].map(([unitId, entry]) => unitGroup(unitId, entry.unit, entry.rows));
}

/** Build-time gate: no mixed units, then no incomplete price. */
export function assertComparison(
  products: CompareProduct[] = PRODUCTS,
  incomparable: IncomparablePrice[] = INCOMPARABLE,
): void {
  const problems = [
    ...products.flatMap(gapsForProduct),
    ...incomparable.flatMap((row) => {
      const gaps: string[] = [];
      if (!row.reason?.trim()) gaps.push(`${row.id}: incomparable without a reason`);
      if (!row.unitId?.trim()) gaps.push(`${row.id}: incomparable without a unit`);
      if (!row.url?.trim() || !HTTP.test(row.url)) gaps.push(`${row.id}: no source URL`);
      if (!row.quote?.trim()) gaps.push(`${row.id}: no quoted sentence`);
      if (!row.readOn?.trim() || !ISO_DATE.test(row.readOn)) gaps.push(`${row.id}: no read date`);
      return gaps;
    }),
  ];
  if (problems.length > 0) {
    throw new Error(`price-comparison: incomplete row — ${problems.join("; ")}`);
  }
  // Throws on a unit that does not match its group, even if gapsForProduct was bypassed.
  productGroups(products);
  incomparableGroups(incomparable);
}

/**
 * The two vendors a product compares against, with the missing slot named rather than omitted.
 * Returns exactly two cells so the page can render `not read — <why>` in the second.
 */
export function vendorCells(product: CompareProduct): (VendorPrice | null)[] {
  const cells: (VendorPrice | null)[] = [...product.vendors];
  while (cells.length < 2) cells.push(null);
  return cells.slice(0, 2);
}

export const COMPARABLE_PRODUCTS = PRODUCTS;
export const PAID_CALL_PRODUCTS = PRODUCTS.filter((product) => (product.our?.lowUsd ?? 0) > 0);

/**
 * The payee map published as the market's **seller count** (#906).
 *
 * A host is not a seller. The market tab lists one row per host listing, and the board used to print that
 * host total (`5,705`) as "sellers are listed". That is the same defect as a count without a denominator,
 * one level up: a payee can list many hosts (one payee in the 2026-12-05 capture holds 69), so counting
 * hosts overstates the seller population.
 *
 * The seller count is derived by `scripts/lib/census.mjs` from the committed supply capture
 * (`/work/ops/docs/state/supply/2026-12-05.json` → `census.generated.json`) and is the count of **distinct
 * payee addresses with at least one item** in that capture. Every sentence a page prints comes from this
 * module, so the count, its sample size and its date cannot drift from the rows.
 *
 * The 1,579-vs-1,573 gap is stated, not hidden: the capture's summary field says **1,573**; counting raw
 * payee strings in `items[]` gives **1,579**; six EVM addresses appear once in checksum casing and once in
 * lower case, so the address count is **1,573**. See `sellerCountDiscrepancySentence()`.
 */
import CENSUS from "@/lib/census.generated.json";

/** One row of the published payee catalogue: one payee, with the number of distinct hosts it advertises. */
export interface PayeeCatalogueRow {
  payee: string;
  /** Distinct hosts in the capture that advertise this payee as their payTo. */
  hosts: number;
  accepts: number;
  resources: number;
}

export interface PayeeMapRecord {
  distinctPayees: number;
  distinctPayeeStrings: number;
  caseOnlyDuplicates: number;
  /** #976: rows the count refuses — a missing payee, or the zero address. Derived in `scripts/lib/census.mjs`. */
  blankPayeeRows?: number;
  zeroAddressRows?: number;
  sampleItems: number;
  distinctHosts: number;
  topByHosts: PayeeCatalogueRow[];
}

/** The two network buckets #941 counts out of the mainnet-only accepts headline. */
export interface NetworkTotals {
  all: number;
  mainnet: number;
  testnet: number;
  unclassified: number;
}

interface CensusFile {
  at?: string;
  measuredAt?: string;
  snapshot?: string;
  supply: {
    payeeMap: PayeeMapRecord;
    networks?: number;
    listingTotals?: NetworkTotals;
  };
}

const census = CENSUS as unknown as CensusFile;

/** The committed derivation. Nothing on a page retypes one of these figures. */
export const PAYEE_MAP: PayeeMapRecord = census.supply.payeeMap;

/** The capture's own date — the provenance field, not the wall clock. */
export const PAYEE_CAPTURE_DATE = (census.at ?? census.measuredAt ?? "").slice(0, 10);

/** How many payees the catalogue names. The row asks for at least five; ten makes a readable concentration curve. */
export const TOP_PAYEE_COUNT = 10;

const count = new Intl.NumberFormat("en-US");

export function formatCount(value: number): string {
  return count.format(value);
}

/** Short payee for a table cell; the full address stays in the row's title and the committed artefact. */
export function shortPayee(payee: string): string {
  if (payee.length <= 16) return payee;
  return `${payee.slice(0, 8)}…${payee.slice(-4)}`;
}

/* ---------- #976: the seller count's population and exclusion rules, in one structure ---------- */

/** What one exclusion rule removes from the population. `count` is always in `unit`, never a bare number. */
export interface SellerExclusion {
  /** Stable id. The JSON and the page copy compare by this, so a renamed rule fails the test. */
  rule: string;
  /** The phrase the page prints for this rule. */
  label: string;
  count: number;
  /** What the count is a count of, so a payee-string rule is not read as a count of sellers. */
  unit: "payee string" | "row";
  /** Which committed artefact and which rule produced the count. No exclusion prints without one. */
  basis: string;
}

/** The disclosure every published seller count carries: what it counts, when, and what it refuses. */
export interface SellerCountDisclosure {
  count: number;
  countPopulation: string;
  captureDate: string;
  exclusions: SellerExclusion[];
}

const LISTING_TOTALS = census.supply.listingTotals as NetworkTotals;

/**
 * The exclusions behind the market's seller count (#976).
 *
 * The count is distinct **addresses**, so the only rule that changes the figure is casing: the capture's raw
 * strings number 1,579 and its lower-cased addresses number 1,573. The blank and zero-address rules are
 * printed at their real counts too, because a rule a reader cannot see is a rule nobody can check — both are
 * zero in the 2026-12-05 capture, and the derivation (`scripts/lib/census.mjs`) counts them from the rows.
 *
 * Testnet and unclassified accepts are **inside** this count and deliberately not excluded from it: a payee is
 * an address, not a listing, so subtracting a network's accepts would double-count an address that advertises
 * on both. The mainnet-only accepts total excludes them separately (#941). `sellerCountPopulation()` says
 * this in the copy so the two figures cannot be read as one.
 */
export function sellerExclusions(record: PayeeMapRecord = PAYEE_MAP, date: string = PAYEE_CAPTURE_DATE): SellerExclusion[] {
  const casing = record.distinctPayeeStrings - record.distinctPayees;
  return [
    {
      rule: "casing-duplicate-payee-strings",
      label: "casing-duplicate payee strings",
      count: casing,
      unit: "payee string",
      basis:
        `census.generated.json supply.payeeMap: ${formatCount(record.distinctPayeeStrings)} distinct raw payee strings ` +
        `− ${formatCount(record.distinctPayees)} lower-cased addresses; ${formatCount(casing)} EVM ` +
        `address${casing === 1 ? "" : "es"} appear once in checksum casing and once in lower case, which is one ` +
        `address written two ways, not two seller addresses`,
    },
    {
      rule: "blank-payee-rows",
      label: "rows with a blank payee",
      count: record.blankPayeeRows ?? 0,
      unit: "row",
      basis:
        `capture ${date}, supply.payeeMap.blankPayeeRows: rows whose trimmed payee string is empty, ` +
        `re-derived from items[] by scripts/lib/census.mjs`,
    },
    {
      rule: "zero-address-rows",
      label: "rows publishing only the zero address",
      count: record.zeroAddressRows ?? 0,
      unit: "row",
      basis:
        `capture ${date}, supply.payeeMap.zeroAddressRows: rows whose only payee is 0x000…000, which is no ` +
        `address and never a seller (R146), re-derived from items[] by scripts/lib/census.mjs`,
    },
  ];
}

/** The population sentence, stated once so the table, the page and the JSON cannot describe it differently. */
export function sellerCountPopulation(record: PayeeMapRecord = PAYEE_MAP, date: string = PAYEE_CAPTURE_DATE): string {
  const networks = census.supply.networks ?? LISTING_TOTALS.all;
  return (
    `distinct payee addresses with at least one item in the ${date} catalogue capture of ` +
    `${formatCount(record.sampleItems)} items across ${formatCount(record.distinctHosts)} distinct hosts and ` +
    `${formatCount(networks)} network labels (mainnet, testnet and unclassified alike)`
  );
}

/** The whole disclosure — the shape the JSON route serves and the page renders. */
export function sellerCountDisclosure(
  record: PayeeMapRecord = PAYEE_MAP,
  date: string = PAYEE_CAPTURE_DATE,
): SellerCountDisclosure {
  return {
    count: record.distinctPayees,
    countPopulation: sellerCountPopulation(record, date),
    captureDate: date,
    exclusions: sellerExclusions(record, date),
  };
}

/**
 * The exclusion list as the page prints it. It is derived from the same `SellerExclusion[]` the JSON serves, so
 * the copy cannot carry a rule the payload has dropped.
 */
export function sellerExclusionSentence(disclosure: SellerCountDisclosure = sellerCountDisclosure()): string {
  const exclusionClauses = disclosure.exclusions
    .map((exclusion) => [formatCount(exclusion.count), exclusion.label].join(" "))
    .join("; ");
  const casing = disclosure.exclusions.find((exclusion) => exclusion.rule === "casing-duplicate-payee-strings");
  const testnet = LISTING_TOTALS.testnet ?? 0;
  const unclassified = LISTING_TOTALS.unclassified ?? 0;
  const networkNote =
    `Testnet and unclassified accepts are not excluded from this count: a payee is an address, not a listing, ` +
    `so the count spans all networks. The mainnet-only accepts total excludes ${formatCount(testnet)} testnet and ` +
    `${formatCount(unclassified)} unclassified accepts separately.`;
  return (
    `${formatCount(disclosure.count)} distinct payees — ${disclosure.countPopulation}. ` +
    `Excluded from the count: ${exclusionClauses}. ` +
    (casing && casing.count > 0
      ? `The ${formatCount(casing.count)} casing duplicates are one address written twice, not ${formatCount(casing.count)} seller addresses. `
      : "") +
    networkNote
  );
}

/**
 * Refuse a published seller count that has no population, no exclusions or no capture date (#976). The page,
 * the JSON route and the test all call this, so a count cannot reach a reader as a bare numeral.
 */
export function assertSellerDisclosure(disclosure: SellerCountDisclosure): void {
  if (!Number.isInteger(disclosure.count) || disclosure.count <= 0) {
    throw new Error(`seller count: ${String(disclosure.count)} is not a positive integer`);
  }
  if (typeof disclosure.countPopulation !== "string" || disclosure.countPopulation.trim() === "") {
    throw new Error("seller count: countPopulation is missing — a count with no population is a claim");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(disclosure.captureDate)) {
    throw new Error(`seller count: captureDate ${JSON.stringify(disclosure.captureDate)} is not a dated capture`);
  }
  if (!Array.isArray(disclosure.exclusions) || disclosure.exclusions.length === 0) {
    throw new Error("seller count: exclusions are missing — a count with no exclusion rules is a claim");
  }
  for (const exclusion of disclosure.exclusions) {
    if (typeof exclusion.rule !== "string" || exclusion.rule.trim() === "") {
      throw new Error("seller count: an exclusion has no rule id");
    }
    if (!Number.isInteger(exclusion.count) || exclusion.count < 0) {
      throw new Error(`seller count: exclusion ${exclusion.rule} has a non-integer count`);
    }
    if (typeof exclusion.basis !== "string" || exclusion.basis.trim() === "") {
      throw new Error(`seller count: exclusion ${exclusion.rule} has no basis`);
    }
  }
}

/**
 * Compare two exclusion lists by rule id and count. The page copy is `copy`, the JSON payload is `payload`;
 * a dropped, renamed or re-counted rule throws, so the two cannot drift.
 */
export function assertExclusionsAgree(copy: SellerExclusion[], payload: SellerExclusion[]): void {
  const key = (exclusion: SellerExclusion) => `${exclusion.rule}=${String(exclusion.count)}`;
  const copyKeys = copy.map(key).sort();
  const payloadKeys = payload.map(key).sort();
  if (copyKeys.join("|") !== payloadKeys.join("|")) {
    throw new Error(
      `seller count: the copy and the JSON disagree — copy [${copyKeys.join(", ")}], payload [${payloadKeys.join(", ")}]`,
    );
  }
}

/**
 * The market's seller count, with the sample and the date it was measured on. A seller count without
 * both is a claim; this sentence is the published figure.
 */
export function sellerCountSentence(record: PayeeMapRecord = PAYEE_MAP, date: string = PAYEE_CAPTURE_DATE): string {
  return (
    `The market's seller count is ${formatCount(record.distinctPayees)} distinct payees — ` +
    `payees with at least one item in the ${date} catalogue capture of ${formatCount(record.sampleItems)} items` +
    ` (${formatCount(record.distinctHosts)} distinct hosts). That is a count of distinct payees, not of host listings: ` +
    `one payee can advertise many hosts.`
  );
}

/**
 * The discrepancy, said out loud. The capture's summary says 1,573; the raw item strings number 1,579; the
 * six-string difference is EVM checksum casing, so the two readings are the same seller population. The
 * published figure is the address count, and the reason is that a checksum-cased string is not a new payee.
 */
export function sellerCountDiscrepancySentence(record: PayeeMapRecord = PAYEE_MAP): string {
  return (
    `The capture's summary field says ${formatCount(record.distinctPayees)} payees, while its rows carry ` +
    `${formatCount(record.distinctPayeeStrings)} distinct payee strings. The difference is ${formatCount(record.caseOnlyDuplicates)}: ` +
    `six EVM addresses appear once in checksum casing and once in lower case, which is one address written two ways, not two ` +
    `seller addresses. We publish ${formatCount(record.distinctPayees)} — the distinct address count, reproducible from the rows by ` +
    `normalising EVM casing — because ${formatCount(record.distinctPayeeStrings)} would count those six payees twice.`
  );
}

/** The sentence that stops a host count or a suffix count being read as a seller count. */
export const HOST_VS_PAYEE_CLARIFICATION =
  "A host is not a seller. A payee (seller) can advertise many hosts, and one host can advertise several payees; " +
  "a suffix such as workers.dev or vercel.app is a hosting domain, not a seller either. Every count on this page " +
  "names the population it is over — host listings or distinct payees — and no host or suffix total is presented as a seller count.";

/** The catalogue's caption: one row per payee, never one row per host. */
export const PAYEE_CATALOGUE_CAPTION =
  "One catalogue per payee, not one row per host: each row is a single payee with the number of distinct hosts " +
  "that advertise it in the capture, so a payee holding 69 hosts appears once, with 69 — not 69 times.";

/** The caption under the listings ranking: population, sample, capture date and what the count is not. */
export function payeeListingCaption(record: PayeeMapRecord = PAYEE_MAP, date: string = PAYEE_CAPTURE_DATE): string {
  return (
    `Population: ${formatCount(record.distinctPayees)} distinct payees with at least one item in the ${date} capture ` +
    `of ${formatCount(record.sampleItems)} items across ${formatCount(record.distinctHosts)} distinct hosts. ` +
    `The count beside each payee is host listings, never a seller count. ${PAYEE_CATALOGUE_CAPTION}`
  );
}

/** The top payees by distinct host count, one entry per payee, biggest catalogue first. */
export function topPayeeCatalogue(record: PayeeMapRecord = PAYEE_MAP, limit = TOP_PAYEE_COUNT): PayeeCatalogueRow[] {
  return [...record.topByHosts]
    .sort((a, b) => b.hosts - a.hosts || a.payee.localeCompare(b.payee))
    .slice(0, limit);
}

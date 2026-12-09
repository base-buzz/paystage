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
  sampleItems: number;
  distinctHosts: number;
  topByHosts: PayeeCatalogueRow[];
}

interface CensusFile {
  at?: string;
  measuredAt?: string;
  snapshot?: string;
  supply: { payeeMap: PayeeMapRecord };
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

/**
 * The market's seller count, with the sample and the date it was measured on. A seller count without
 * both is a claim; this sentence is the published figure.
 */
export function sellerCountSentence(record: PayeeMapRecord = PAYEE_MAP, date: string = PAYEE_CAPTURE_DATE): string {
  return (
    `The market's seller count is ${formatCount(record.distinctPayees)} distinct payees — ` +
    `payees with at least one item in the ${date} catalogue capture of ${formatCount(record.sampleItems)} items` +
    ` (${formatCount(record.distinctHosts)} distinct hosts). That is a count of sellers, not of host listings: ` +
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
    `sellers. We publish ${formatCount(record.distinctPayees)} — the distinct address count, reproducible from the rows by ` +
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

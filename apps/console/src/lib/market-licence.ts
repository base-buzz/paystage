import { NO_APPROVAL_SENTENCE, ROWS, hostOf, type BarrierRow, type Evidence, type Proof } from "./access-barriers";
import { SERVICES, resaleStatus, type ResaleBasis, type ServiceRow } from "./human-services";

/**
 * Backlog #973 — the licence/approval column on the market table, and the rows we cannot serve.
 *
 * The market table used to stop at "what does the access cost". That is the wrong last column, because
 * a source can be cheap and still not be ours to resell: PACER and Docket Alarm sell the document and
 * forbid redistribution, and the CourtListener commercial API exists only under a contract. #972
 * publishes those barriers. This module joins the resale terms #965 already read to those same barrier
 * rows — no second barrier source — and gives every row exactly one value from a fixed vocabulary:
 *
 *   none · registration · paid plan · contract only · not resellable · not read
 *
 * Three rules make the column checkable rather than decorative:
 *
 *  1. **`not read` is the fallback, never `none`.** A host with no barrier entry gets `not read`; a
 *     reader can tell "we looked and it is open" from "we never found a row for this seller".
 *  2. **A `none` value carries a quoted sentence.** It reuses #972's `NO_APPROVAL_SENTENCE` proof, so a
 *     free-to-read source cannot become free-to-resell by a missing quote.
 *  3. **A row we cannot serve says so in text.** `not resellable` and `contract only` are blocked, and
 *     `assertMarketLicences()` refuses to render one as servable. The marker is words, not colour.
 *
 * The join on `/access-barriers` is by barrier row id (source), not by vertical: a vertical can contain
 * both a resellable source (GLEIF, CC0) and one whose resale terms were never read (Companies House).
 * The join on the host market table is by host, and a host that matches no barrier source is `not read`.
 */

export type Licence = "none" | "registration" | "paid plan" | "contract only" | "not resellable" | "not read";

/** The complete vocabulary, in the order the census prints it. */
export const LICENCES: Licence[] = ["none", "registration", "paid plan", "contract only", "not resellable", "not read"];

export const LICENCE_LABEL: Record<Licence, string> = {
  none: "none",
  registration: "registration",
  "paid plan": "paid plan",
  "contract only": "contract only",
  "not resellable": "not resellable",
  "not read": "not read",
};

/** The only two values that mean "we cannot serve this row", and the words that must appear beside them. */
export const BLOCKED_MARKER: Partial<Record<Licence, string>> = {
  "not resellable": "cannot serve — resale blocked",
  "contract only": "cannot serve — contract required",
};

export const LICENCE_MEANING: Record<Licence, string> = {
  none: "We read a sentence showing no approval is needed to consume the data and the resale basis is quoted.",
  registration: "A self-serve account or key is required; the row gives the route and the price of registering.",
  "paid plan": "A published price buys the access. The row states the amount and the interval it buys.",
  "contract only": "Access exists only under a negotiated agreement. We cannot sell it without that contract.",
  "not resellable": "A quoted term forbids resale or redistribution. We may cite the retail price, never sell the data.",
  "not read": "We found no barrier entry for this row. It is not `none`: a licence nobody read is not an open licence.",
};

export interface LicenceSource {
  url: string;
  /** The exact sentence the value is read from. */
  quote: string;
  readOn: string;
}

export interface LicenceRecord {
  /** The barrier row id, or the market host for a host join. */
  id: string;
  label: string;
  value: Licence;
  /** Null only for `not read`, which has no source because nobody read one. */
  source: LicenceSource | null;
  /** Which fact produced the value: the access barrier, the resale term, or the absence of a row. */
  basis: string;
  blocked: boolean;
  /** Text for a blocked row; null for every other row. */
  marker: string | null;
}

/**
 * Which #965 service carries the resale terms for a barrier source. Only the rows that were actually
 * read are mapped: Companies House, OpenCorporates and CourtListener keep their barrier value and are
 * not given a resale claim nobody sourced.
 */
export const RESALE_SERVICE: Record<string, string> = {
  "gleif-legal-entity": "gleif-legal-entity",
  "wisconsin-unclaimed": "unclaimed-property",
  "pacer-court-documents": "court-documents",
  "docket-alarm-court-documents": "court-documents",
};

/** PACER's resale term is the first quote; Docket Alarm's is the second. */
const SECOND_SOURCE: Record<string, boolean> = { "docket-alarm-court-documents": true };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP = /^https?:\/\//;

function sourceOf(row: BarrierRow, proves: Proof): LicenceSource | null {
  const evidence: Evidence | undefined = row.evidence.find((entry) => entry.proves === proves);
  if (!evidence) return null;
  return { url: evidence.url, quote: evidence.quote, readOn: evidence.readOn };
}

/** The barrier value a source carries, with the sentence that proves it. */
function barrierLicence(row: BarrierRow): { value: Licence; source: LicenceSource | null; basis: string } {
  switch (row.barrier) {
    case "none":
      return { value: "none", source: sourceOf(row, "no-approval"), basis: "access barrier — no approval sentence" };
    case "registration":
      return { value: "registration", source: sourceOf(row, "registration-route"), basis: "access barrier — registration route" };
    case "paid plan":
      return { value: "paid plan", source: sourceOf(row, "paid-plan"), basis: "access barrier — paid plan" };
    case "contract only":
      return { value: "contract only", source: sourceOf(row, "contract-only"), basis: "access barrier — contract only" };
    default:
      // `manual approval` is a #972 barrier but is not in this column's vocabulary. No committed row
      // uses it; if one appears the guard marks it `not read` rather than inventing a value.
      return { value: "not read", source: null, basis: `barrier "${row.barrier}" has no licence value in this vocabulary` };
  }
}

function resaleSource(rowId: string, resale: ResaleBasis): LicenceSource | null {
  if (SECOND_SOURCE[rowId] && resale.secondUrl && resale.secondQuote && resale.secondReadOn) {
    return { url: resale.secondUrl, quote: resale.secondQuote, readOn: resale.secondReadOn };
  }
  return { url: resale.url, quote: resale.quote, readOn: resale.readOn };
}

/**
 * The licence for one barrier row. A quoted resale prohibition is stricter than the access barrier, so
 * it wins; `contract only` is next; otherwise the access barrier is the value. A row with neither a
 * value nor a source stays `not read` and the guard names it.
 */
export function licenceForBarrier(row: BarrierRow, services: ServiceRow[] = SERVICES): LicenceRecord {
  const serviceId = RESALE_SERVICE[row.id];
  const service = serviceId ? services.find((entry) => entry.id === serviceId) : undefined;

  if (service && resaleStatus(service) === "not-resellable") {
    const marker = BLOCKED_MARKER["not resellable"]!;
    return {
      id: row.id,
      label: row.source,
      value: "not resellable",
      source: resaleSource(row.id, service.resale),
      basis: "resale term — quoted prohibition",
      blocked: true,
      marker,
    };
  }

  const barrier = barrierLicence(row);
  const marker = BLOCKED_MARKER[barrier.value] ?? null;
  return {
    id: row.id,
    label: row.source,
    value: barrier.value,
    source: barrier.source,
    basis: barrier.basis,
    blocked: marker !== null,
    marker,
  };
}

/** Every barrier row as one licence record, in the table's order. */
export function licenceRecords(rows: BarrierRow[] = ROWS): LicenceRecord[] {
  return rows.map((row) => licenceForBarrier(row));
}

/** A host with no barrier entry is `not read`; a host whose hostname matches a barrier source joins it. */
export function licenceForHost(host: string, rows: BarrierRow[] = ROWS): LicenceRecord {
  const needle = host.trim().toLowerCase().replace(/^www\./, "");
  const entry = rows.find((row) => row.evidence.some((evidence) => hostOf(evidence.url) === needle));
  if (entry) {
    const record = licenceForBarrier(entry);
    return { ...record, id: needle, label: host };
  }
  return {
    id: needle,
    label: host,
    value: "not read",
    source: null,
    basis: `no barrier entry for ${host} — not read, never a guess`,
    blocked: false,
    marker: null,
  };
}

export interface LicenceCensusEntry {
  value: Licence;
  rows: number;
  ids: string[];
}

/** Counts derived from the records, never typed. A zero is printed as a zero. */
export function licenceCensus(records: LicenceRecord[]): LicenceCensusEntry[] {
  return LICENCES.map((value) => {
    const matching = records.filter((record) => record.value === value);
    return { value, rows: matching.length, ids: matching.map((record) => record.id) };
  });
}

/** What is wrong with one record before it may render. Empty means it may. */
export function gapsForLicence(record: LicenceRecord): string[] {
  const gaps: string[] = [];
  if (!record?.id?.trim()) gaps.push("no id");
  if (!LICENCES.includes(record?.value)) gaps.push(`value "${record?.value}" is not one of ${LICENCES.join(" / ")}`);

  if (record?.value === "not read") {
    if (record.source !== null) gaps.push("not read must carry no source");
    if (record.blocked) gaps.push("not read cannot be blocked");
    if (record.marker !== null) gaps.push("not read cannot carry a cannot-serve marker");
    if (!/^no barrier entry|^barrier "/.test(record.basis ?? "")) gaps.push("not read must say why it was not read");
    return gaps;
  }

  if (!record?.source) {
    gaps.push("no source");
  } else {
    if (!HTTP.test(record.source.url)) gaps.push("source URL is not http(s)");
    if (!record.source.quote?.trim()) gaps.push("no quoted sentence");
    if (!ISO_DATE.test(record.source.readOn)) gaps.push("no read date");
  }

  if (/^no barrier entry/.test(record?.basis ?? "")) {
    gaps.push(`${record.value}: a row with no barrier entry cannot claim a licence value`);
  }

  if (record?.value === "none") {
    if (!record.source) {
      gaps.push("none: no quoted sentence proving no approval is needed");
    } else if (!NO_APPROVAL_SENTENCE.test(record.source.quote)) {
      gaps.push("none: the quoted sentence does not show that no approval is needed");
    }
  }

  const marker = BLOCKED_MARKER[record.value];
  if (marker) {
    if (!record.blocked) gaps.push(`${record.value}: rendered as servable`);
    if (record.marker !== marker) gaps.push(`${record.value}: missing marker "${marker}"`);
  } else {
    if (record.blocked) gaps.push(`${record.value}: blocked but not a blocked licence`);
    if (record.marker !== null) gaps.push(`${record.value}: carries a marker it should not`);
  }

  return gaps;
}

/**
 * Build-time gate: a licence without a source, a `none` without its sentence, or a `not resellable` /
 * `contract only` row that renders as servable stops the page. This is what makes the marker a rule
 * rather than a style choice.
 */
export function assertMarketLicences(records: LicenceRecord[]): void {
  const problems = records.flatMap((record) => gapsForLicence(record).map((gap) => `${record?.id ?? "?"}: ${gap}`));
  if (problems.length > 0) {
    throw new Error(`market-licence: incomplete licence row — ${problems.join("; ")}`);
  }
}

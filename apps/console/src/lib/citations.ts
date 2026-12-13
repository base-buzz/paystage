import "server-only";

import LEDGER from "./citations.ledger.json";
import { CONVERSION_PROPERTIES } from "./property-conversions";

/**
 * The external-citations ledger (#1099).
 *
 * Row #1099 says `external_citations` is "written by the citations ledger for each new citation". There was no such
 * ledger in this repository when the row was built: `#1007` (a `/citations` page for 402board) is the row that would
 * create one, and it is not built, so `grep citation` found only drainer source citations (a source URL on a known
 * drainer, not a citation *of* a property) and legal statute citations (`notice-manifest.json`). Neither records a
 * third party citing one of our properties.
 *
 * So this file is the minimal ledger the producer reads, not a third store beside an existing one: `events` holds the
 * recorded conversion rows, and this file holds the citation evidence. One entry per citing URL. The producer writes
 * nothing for an entry already present in `events`, so re-reading the ledger is idempotent by URL.
 *
 * An entry is only usable when it names a published property, an `https` URL, a date the page was read and the
 * sentence quoted. A partial entry is reported as a problem by name rather than recorded with a blank field.
 */
export interface Citation {
  /** The property the citing page mentions: one of the seven published domains. */
  property: string;
  /** The citing page, verbatim. This is the conversion's `evidence`. */
  url: string;
  /** ISO `YYYY-MM-DD` the page was read. */
  readAt: string;
  /** The exact sentence the citing page printed. */
  quote: string;
  /** Where on our property the citation points, when the ledger records it. */
  pointsAt?: string;
}

export interface CitationLedgerRead {
  citations: Citation[];
  /** Entries that cannot be recorded, with the reason, so a malformed citation is visible instead of dropped. */
  problems: string[];
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Validate the ledger, field by field.
 *
 * No entry is silently repaired: a missing quote, date or URL is a problem with the entry's position, because the
 * whole point of the metric is that the citation can be checked. Unknown properties are rejected here rather than
 * allowed to reach the writer, where they would be refused anyway with a less specific sentence.
 */
export function readCitationLedger(raw: unknown = LEDGER): CitationLedgerRead {
  const citations: Citation[] = [];
  const problems: string[] = [];
  const container = raw !== null && typeof raw === "object" ? (raw as { citations?: unknown }) : null;
  if (container === null || !Array.isArray(container.citations)) {
    return { citations, problems: ["the ledger has no `citations` array"] };
  }

  container.citations.forEach((entry, index) => {
    const label = `citation[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      problems.push(`${label}: not an object`);
      return;
    }
    const row = entry as Record<string, unknown>;
    const property = typeof row.property === "string" ? row.property.trim().toLowerCase() : "";
    if (!CONVERSION_PROPERTIES.includes(property)) {
      problems.push(`${label}: unknown property ${JSON.stringify(row.property)}`);
      return;
    }
    if (!isHttpsUrl(row.url)) {
      problems.push(`${label}: url must be an https URL`);
      return;
    }
    if (!isDate(row.readAt)) {
      problems.push(`${label}: readAt must be an ISO date (YYYY-MM-DD)`);
      return;
    }
    if (typeof row.quote !== "string" || row.quote.trim() === "") {
      problems.push(`${label}: quote is required`);
      return;
    }
    const citation: Citation = { property, url: row.url, readAt: row.readAt, quote: row.quote.trim() };
    if (typeof row.pointsAt === "string" && row.pointsAt.trim() !== "") citation.pointsAt = row.pointsAt.trim();
    citations.push(citation);
  });

  return { citations, problems };
}

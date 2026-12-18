/**
 * The report path behind mint402's published abuse queue.
 *
 * Two promises are made public on `/mint/policy` and `/mint/report`, so they live here as constants the pages and the
 * API both read instead of as copy typed twice:
 *
 *   - **a named queue** — `ABUSE_QUEUE_NAME`, the `queue` every row is written with in `mint_reports`;
 *   - **a stated response time** — 4 hours for illegal-content reports, 3 days for everything else, recorded on the
 *     row as `response_due_at`.
 *
 * A report is not a review of the data and not a quality judgement. Illegal content is the one case where the answer
 * is to stop the endpoint, and the policy page says that plainly; quality stays the market's business.
 */
export const ABUSE_QUEUE_NAME = "mint402-abuse";

/** The published project mailbox, used as the fallback if the queue store is not reachable. */
export const ABUSE_FALLBACK_EMAIL = "basebuzz69@gmail.com";

export const REPORT_CATEGORIES = ["illegal-content", "copyright", "other"] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const REPORT_CATEGORY_LABELS: Record<ReportCategory, string> = {
  "illegal-content": "Illegal content (abuse material, stolen credentials, doxxing, threats)",
  copyright: "Copyright or licence complaint",
  other: "Something else",
};

/** Stated response windows. Illegal-content reports are the one urgent path. */
export const ILLEGAL_CONTENT_RESPONSE_HOURS = 4;
export const STANDARD_RESPONSE_HOURS = 72;

/**
 * Who makes the illegal-content decision. No personal name (the project writes as the project); the named human is
 * an allowlisted operator on the project team, reached through the named queue — not a model and not an automatic
 * scorer.
 */
export const ILLEGAL_CONTENT_DECIDER = "an allowlisted operator on the project team";

export function responseHoursFor(category: ReportCategory): number {
  return category === "illegal-content" ? ILLEGAL_CONTENT_RESPONSE_HOURS : STANDARD_RESPONSE_HOURS;
}

/** The human-readable window the policy page and the API response print. */
export function responseTimeTextFor(category: ReportCategory): string {
  return category === "illegal-content" ? "4 hours" : "3 days";
}

export function responseDueAt(category: ReportCategory, now: Date = new Date()): string {
  return new Date(now.getTime() + responseHoursFor(category) * 60 * 60 * 1000).toISOString();
}

export interface ReportInput {
  endpointRef: string;
  endpointSlug: string | null;
  category: ReportCategory;
  detail: string;
  reporterContact: string | null;
  contentHash: string | null;
}

export interface ReportRow {
  id: string;
  created_at: string;
  queue: string;
  category: ReportCategory;
  endpoint_ref: string;
  endpoint_slug: string | null;
  detail: string;
  reporter_contact: string | null;
  content_hash: string | null;
  status: "open" | "triaged" | "closed";
  response_hours: number;
  response_due_at: string;
  decision: string | null;
  decided_by: string | null;
  decided_at: string | null;
}

export type ParseReportInput =
  | { ok: true; report: ReportInput }
  | { ok: false; errors: string[] };

const SLUG_RE = /^mint-[a-z0-9-]{1,58}$/;

/** Pull a hosted slug from a slug, an `/api/hosted/<slug>` URL, or a receipt URL when the id cannot be resolved. */
export function slugFromEndpointRef(ref: string): string | null {
  const text = ref.trim();
  if (SLUG_RE.test(text)) return text;
  try {
    const url = new URL(text);
    const hosted = /^\/api\/hosted\/([a-z0-9-]{1,64})\/?$/.exec(url.pathname);
    if (hosted) return hosted[1];
  } catch {
    /* not a URL; the ref is kept verbatim */
  }
  return null;
}

/**
 * Validate a report body. Errors come together, like the hosted-endpoint form: a reporter should not have to discover
 * one missing field per submission. No field is trimmed into a lie — the detail is stored as written.
 */
export function parseReportInput(body: unknown): ParseReportInput {
  const value = (body ?? {}) as Record<string, unknown>;
  const errors: string[] = [];

  const endpointRef = typeof value.endpoint === "string" ? value.endpoint.trim() : "";
  if (!endpointRef) errors.push("endpoint must name the hosted endpoint (slug, /api/hosted/<slug> URL, or receipt URL)");
  else if (endpointRef.length > 500) errors.push("endpoint must be 500 characters or fewer");

  const categoryRaw = typeof value.category === "string" ? value.category.trim() : "";
  const category = (REPORT_CATEGORIES as readonly string[]).includes(categoryRaw)
    ? (categoryRaw as ReportCategory)
    : null;
  if (!category) errors.push(`category must be one of: ${REPORT_CATEGORIES.join(", ")}`);

  const detail = typeof value.detail === "string" ? value.detail.trim() : "";
  if (!detail) errors.push("detail is required — say what the report is about and what you want checked");
  else if (detail.length > 4000) errors.push("detail must be 4,000 characters or fewer");

  const reporterContactRaw =
    typeof value.reporterContact === "string" ? value.reporterContact.trim() : "";
  if (reporterContactRaw.length > 500) errors.push("reporterContact must be 500 characters or fewer");

  const contentHashRaw = typeof value.contentHash === "string" ? value.contentHash.trim() : "";
  let contentHash: string | null = null;
  if (contentHashRaw) {
    if (!/^[0-9a-f]{64}$/i.test(contentHashRaw)) {
      errors.push("contentHash must be a 64-character hex SHA-256 hash when supplied");
    } else {
      contentHash = contentHashRaw.toLowerCase();
    }
  }

  if (errors.length > 0 || !category) return { ok: false, errors };
  return {
    ok: true,
    report: {
      endpointRef,
      endpointSlug: slugFromEndpointRef(endpointRef),
      category,
      detail,
      reporterContact: reporterContactRaw || null,
      contentHash,
    },
  };
}

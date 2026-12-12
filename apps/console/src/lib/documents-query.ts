import "server-only";

/**
 * The loop's strategy documents, read through the host's loop API.
 *
 * `loop.documents` is not exposed through PostgREST (the `loop` schema stays unexposed — see `docs/decisions.md`), so the console reads the
 * host's API with a bearer token, exactly as `properties-query.ts` does for `/telemetry`. Two endpoints, per the contract in
 * `bin/loop-api.mjs`:
 *
 *   GET /documents?q=<text>&section=<prefix>  → { generated_at, count, documents: [{ slug, title, bytes, updated_at, revisions, section }] }
 *   GET /documents/<url-encoded slug>         → { slug, title, body, updated_at, revisions }
 *
 * `q` is matched against title and body by Postgres, and `section` is a slug prefix, so a 182-row corpus is filtered at the source rather
 * than shipped whole and narrowed in the browser. The list is metadata only; a body is fetched only when a document is opened.
 *
 * The failure mode is the one the rest of the admin refuses: a missing credential or a failed fetch is a named state, never an empty list
 * that would read as "there are no documents". The page renders each state differently — `not_configured` says what is missing,
 * `failed` carries the reason, `empty` is a real answer from the API, and `rows` is the reading surface.
 */

export const DOCUMENTS_NOT_CONFIGURED = "loop API not configured";

const LOOP_TIMEOUT_MS = 5_000;

/**
 * The store's sections, as the select offers them.
 *
 * `value` is the slug prefix the API filters on. The top-level `docs/` documents are the decisions and prose pages; the three folders are
 * the rest of the corpus. "All" sends no `section` parameter at all.
 */
export const DOCUMENT_SECTIONS = [
  { value: "", label: "All" },
  { value: "docs/", label: "Decisions" },
  { value: "docs/plan", label: "Plans" },
  { value: "docs/research", label: "Research" },
  { value: "docs/state", label: "State" },
] as const;

export type DocumentSection = (typeof DOCUMENT_SECTIONS)[number]["value"];

/** The sections the page will accept from the URL. Anything else is read as All rather than passed through as a prefix. */
const SECTION_VALUES: ReadonlySet<string> = new Set(DOCUMENT_SECTIONS.map((section) => section.value));

export function sectionPrefix(value: string | null | undefined): DocumentSection {
  const candidate = (value ?? "").trim();
  return (SECTION_VALUES.has(candidate) ? candidate : "") as DocumentSection;
}

/** One row of the index: what a reading table needs, and nothing that would make the list a 1 MB payload. */
export interface DocumentSummary {
  slug: string;
  title: string;
  /** `null` when the API omitted it — rendered as `—`, never as 0. */
  bytes: number | null;
  /** ISO timestamp, or `null` when the API omitted or malformed it. */
  updatedAt: string | null;
  revisions: number | null;
  /** The folder key as the API reports it (`research`, `plan`, …), with `.md` kept off a top-level file's name by the page. */
  section: string;
}

export type DocumentListResult =
  | { state: "rows"; generatedAt: string | null; documents: DocumentSummary[] }
  | { state: "empty"; generatedAt: string | null }
  | { state: "not_configured" }
  | { state: "failed"; reason: string };

/** One document, body included, for the reader. */
export interface DocumentDetail {
  slug: string;
  title: string;
  body: string;
  updatedAt: string | null;
  revisions: number | null;
}

export type DocumentResult =
  | { state: "found"; document: DocumentDetail }
  | { state: "not_found" }
  | { state: "not_configured" }
  | { state: "failed"; reason: string };

/** A finite, non-negative integer, or `null`. `undefined`, a string and `NaN` all mean "not reported". */
function count(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.trunc(value));
}

/** An ISO timestamp the rest of the page can format, or `null` for a missing or unparseable one. */
function isoTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * The section the API reports, falling back to the slug's second segment.
 *
 * The API's `split_part(slug, '/', 2)` is `research` for `docs/research/r1.md` and `decisions.md` for `docs/decisions.md`; a payload that
 * omits the field is not read as a missing section, because the slug already carries it.
 */
function sectionOf(slug: string, reported: unknown): string {
  if (typeof reported === "string" && reported.trim()) return reported.trim();
  return slug.split("/")[1] ?? slug;
}

function asSummary(value: unknown): DocumentSummary | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const slug = typeof row.slug === "string" ? row.slug.trim() : "";
  if (!slug) return null;
  const title = typeof row.title === "string" && row.title.trim() ? row.title.trim() : slug;
  return {
    slug,
    title,
    bytes: count(row.bytes),
    updatedAt: isoTimestamp(row.updated_at),
    revisions: count(row.revisions),
    section: sectionOf(slug, row.section),
  };
}

function endpoint(base: string, path: string): string {
  return `${base.replace(/\/+$/, "")}${path}`;
}

function credentials(): { base: string; token: string } | null {
  const base = process.env.LOOP_API_URL?.trim();
  const token = process.env.LOOP_API_TOKEN?.trim();
  return base && token ? { base, token } : null;
}

/**
 * The index, as the API returned it: updated-descending, filtered server-side by `q` and `section`.
 *
 * The one exception is the "Decisions" section: the API's `section` is a prefix, so `docs/` also matches the `plan`, `research` and
 * `state` folders. A label saying "Decisions" over 182 rows would be wrong, so after the API returns `docs/` the rows are narrowed to the
 * documents that sit directly in `docs/` rather than in a subfolder. It is one filter over one prefix, not a second query.
 *
 * Sorting is the page's job: the API returns updated-descending and the page re-sorts the 182 rows for title and bytes.
 */
export async function listDocuments(input: { q?: string | null; section?: string | null } = {}): Promise<DocumentListResult> {
  const auth = credentials();
  if (!auth) return { state: "not_configured" };

  const q = (input.q ?? "").trim();
  const section = sectionPrefix(input.section);

  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (section) params.set("section", section);
  const search = params.toString();
  const query = search ? `?${search}` : "";

  let payload: unknown;
  try {
    const response = await fetch(endpoint(auth.base, `/documents${query}`), {
      headers: {
        Authorization: `Bearer ${auth.token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (!response.ok) return { state: "failed", reason: `the document API answered HTTP ${response.status}` };
    payload = await response.json();
  } catch {
    // A missing host, a refused token, a timeout, invalid JSON — one failed state, with its reason on the page.
    return { state: "failed", reason: "the document API could not be reached or did not return JSON" };
  }

  if (!payload || typeof payload !== "object") {
    return { state: "failed", reason: "the document API returned an unexpected payload" };
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.documents)) {
    return { state: "failed", reason: "the document API returned an unexpected payload" };
  }

  let documents: DocumentSummary[] = [];
  for (const entry of record.documents) {
    const summary = asSummary(entry);
    if (summary) documents.push(summary);
  }

  // `docs/` is a prefix, so the top-level documents need the second filter the prefix cannot express.
  if (section === "docs/") {
    documents = documents.filter((document) => !document.slug.slice(section.length).includes("/"));
  }

  const generatedAt = isoTimestamp(record.generated_at);
  if (documents.length === 0) return { state: "empty", generatedAt };
  return { state: "rows", generatedAt, documents };
}

/** One document's body. `404` is its own state: a stale link should say "no such document", not "the API is down". */
export async function getDocument(slug: string): Promise<DocumentResult> {
  const auth = credentials();
  if (!auth) return { state: "not_configured" };

  const target = slug.trim();
  if (!target) return { state: "not_found" };

  let payload: unknown;
  try {
    const response = await fetch(endpoint(auth.base, `/documents/${encodeURIComponent(target)}`), {
      headers: {
        Authorization: `Bearer ${auth.token}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(LOOP_TIMEOUT_MS),
    });
    if (response.status === 404) return { state: "not_found" };
    if (!response.ok) return { state: "failed", reason: `the document API answered HTTP ${response.status}` };
    payload = await response.json();
  } catch {
    return { state: "failed", reason: "the document API could not be reached or did not return JSON" };
  }

  if (!payload || typeof payload !== "object") {
    return { state: "failed", reason: "the document API returned an unexpected payload" };
  }
  const record = payload as Record<string, unknown>;
  const body = typeof record.body === "string" ? record.body : null;
  const returnedSlug = typeof record.slug === "string" && record.slug.trim() ? record.slug.trim() : target;
  if (body === null) {
    return { state: "failed", reason: "the document API returned an unexpected payload" };
  }

  return {
    state: "found",
    document: {
      slug: returnedSlug,
      title: typeof record.title === "string" && record.title.trim() ? record.title.trim() : returnedSlug,
      body,
      updatedAt: isoTimestamp(record.updated_at),
      revisions: count(record.revisions),
    },
  };
}

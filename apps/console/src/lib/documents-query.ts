import "server-only";

import { selectRowsStrict, type SelectResult } from "@/lib/supabase";

/**
 * The strategy documents in the loop store, read from Supabase through the `public.admin_documents` view (#1639).
 *
 * `loop.documents` is not exposed through PostgREST (the `loop` schema stays unexposed — `docs/decisions.md`), so the console reads the
 * narrow read view over `loop.documents` / `loop.document_revisions`. Its DDL is `apps/console/sql/admin_documents.sql`, and it is
 * granted to `service_role` only. The Worker reaches it with the same Supabase helper the rest of the admin uses, no host tunnel.
 *
 * Two reads:
 *
 *   list:   select slug,title,bytes,updated_at,revisions [&or=(title.ilike."*q*",body.ilike."*q*")]
 *   detail: select slug,title,body,updated_at,revisions &slug=eq.<slug>
 *
 * `q` is matched against title and body by Postgres, and `section` narrows by slug. The list is metadata only; a body is fetched only
 * when a document is opened.
 *
 * The failure mode is the one the rest of the admin refuses: a missing credential or a failed read is a named state, never an empty list
 * that would read as "there are no documents". The page renders each state differently — `not_configured` says what is missing,
 * `failed` carries the reason, `empty` is a real answer from a working store, and `rows` is the reading surface.
 *
 * Everything in this module below the read path is pure: URL-param parsing, section matching, markdown-heading extraction and
 * `resolveDocLink` are functions of their arguments, so the page's rules can be tested without a database or a browser.
 */

export const DOCUMENTS_NOT_CONFIGURED = "document store not configured";

/** The public read view. The loop schema itself stays off PostgREST. */
const DOCUMENTS_VIEW = "admin_documents";
const METADATA_COLUMNS = "slug,title,bytes,updated_at,revisions";
const PAGE_SIZE = 1_000;

/**
 * The store's sections, as the filter offers them.
 *
 * `value` is the URL param (`?section=plan`) and the key every other helper uses. `prefix` is the slug prefix the API filters on; it is
 * kept here so the API's convention lives in one place. The top-level `docs/` documents are the decisions; each folder is its own
 * section. "All" sends no `section` parameter at all.
 */
export const DOCUMENT_SECTIONS = [
  { value: "", label: "All", prefix: "" },
  { value: "plan", label: "Plan", prefix: "docs/plan/" },
  { value: "research", label: "Research", prefix: "docs/research/" },
  { value: "specs", label: "Specs", prefix: "docs/specs/" },
  { value: "state", label: "State", prefix: "docs/state/" },
  // Decisions are the documents directly in docs/ (`docs/decisions.md`), not a `docs/decisions/` folder.
  { value: "decisions", label: "Decisions", prefix: "docs/" },
] as const;

export type DocumentSection = (typeof DOCUMENT_SECTIONS)[number]["value"];

/** The sorts the page accepts, in the order the controls offer them. */
export const DOCUMENT_SORTS = ["updated", "title"] as const;
export type DocumentSort = (typeof DOCUMENT_SORTS)[number];

const SECTION_VALUES: ReadonlySet<string> = new Set(DOCUMENT_SECTIONS.map((section) => section.value));

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

/**
 * A section from the URL. Anything unknown (`?section=garbage`, a repeated param, a missing param) is the All section, never a prefix
 * passed through to the API: a typo must show every document, not an empty table.
 */
export function parseSection(value: string | string[] | undefined): DocumentSection {
  const candidate = first(value).trim();
  return (SECTION_VALUES.has(candidate) ? candidate : "") as DocumentSection;
}

/** The sort from the URL. Unknown or repeated values fall back to updated-descending. */
export function parseSort(value: string | string[] | undefined): DocumentSort {
  const candidate = first(value).trim();
  return (DOCUMENT_SORTS as readonly string[]).includes(candidate) ? (candidate as DocumentSort) : "updated";
}

/** The search box's value, trimmed. Empty means "no search", not "search for whitespace". */
export function parseSearch(value: string | string[] | undefined): string {
  return first(value).trim();
}

/** The API's slug prefix for a section. Every section is a prefix query; All is no query. */
export function sectionPrefix(section: string): string {
  return DOCUMENT_SECTIONS.find((entry) => entry.value === section)?.prefix ?? "";
}

/**
 * Whether a slug belongs to a section, decided on the slug rather than on a request.
 *
 * The index fetches the corpus once so the section counts and the filtered rows come from the same answer. `decisions` is special: its
 * prefix is `docs/` but it is only the documents directly in `docs/`, not the plan/research/state/specs folders beneath it.
 */
export function matchesSection(slug: string, section: string): boolean {
  if (!section) return true;
  if (section === "decisions") {
    const rest = slug.startsWith("docs/") ? slug.slice("docs/".length) : "";
    return rest.length > 0 && !rest.includes("/");
  }
  const prefix = sectionPrefix(section);
  return prefix.length > 0 && slug.startsWith(prefix);
}

/**
 * Counts per section, from one list. A section with no rows is a real 0 here because the corpus was read; the index renders no counts at
 * all when the read failed, so an unread section is never printed as zero.
 */
export function countDocumentsBySection(documents: readonly { slug: string }[]): Record<DocumentSection, number> {
  const counts = {} as Record<DocumentSection, number>;
  for (const section of DOCUMENT_SECTIONS) counts[section.value] = 0;
  for (const document of documents) {
    for (const section of DOCUMENT_SECTIONS) {
      if (matchesSection(document.slug, section.value)) counts[section.value] += 1;
    }
  }
  return counts;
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
  /** The folder key as the API reports it (`research`, `plan`, …). */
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

/** Encode one PostgREST filter value, including the characters encodeURIComponent leaves for URL syntax. */
function encodeFilterValue(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * A quoted PostgREST ilike value. `*` is the wildcard PostgREST turns into `%`; wrapping the pattern in double quotes keeps commas,
 * parentheses and other logic-tree syntax inside a search term literal instead of breaking the `or=(…)` filter.
 */
function quoteFilterValue(value: string): string {
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return encodeURIComponent(`"${escaped}"`);
}

function searchFilter(q: string): string {
  if (!q) return "";
  const quoted = quoteFilterValue(`*${q}*`);
  return `&or=(title.ilike.${quoted},body.ilike.${quoted})`;
}

/** Map the strict Supabase read's failure to the page's two failure states. */
function storeFailure(result: Extract<SelectResult<unknown>, { ok: false }>): { state: "not_configured" } | { state: "failed"; reason: string } {
  if (result.reason === "not_configured" || result.reason === "no_service_key") return { state: "not_configured" };
  if (result.reason === "forbidden") {
    return { state: "failed", reason: `the document store refused the read (HTTP ${result.status ?? 403})` };
  }
  if (result.status === 404) {
    return { state: "failed", reason: "the document store view admin_documents is not installed (HTTP 404)" };
  }
  return {
    state: "failed",
    reason: result.status ? `the document store answered HTTP ${result.status}` : "the document store could not be reached",
  };
}

/**
 * The index, read from the `admin_documents` view: metadata only, updated-descending, optionally filtered by `q` and section.
 *
 * The page fetches the whole (search-filtered) corpus once and narrows sections with `matchesSection`, because the section labels need
 * counts and a count cannot come from a request that already excluded the other sections. That is one metadata read per page of
 * results, never one per section, and no body is shipped.
 *
 * Sorting is the page's job: the view returns updated-descending and the page re-sorts for title.
 */
export async function listDocuments(input: { q?: string | null; section?: string | null } = {}): Promise<DocumentListResult> {
  const q = (input.q ?? "").trim();
  const section = parseSection(input.section ?? "");
  const documents: DocumentSummary[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const query =
      `select=${METADATA_COLUMNS}` +
      "&order=updated_at.desc,slug.asc" +
      `&limit=${PAGE_SIZE}&offset=${offset}` +
      searchFilter(q);
    const result = await selectRowsStrict<unknown>(DOCUMENTS_VIEW, query);
    if (!result.ok) return storeFailure(result);

    for (const entry of result.rows) {
      const summary = asSummary(entry);
      if (summary && (!section || matchesSection(summary.slug, section))) documents.push(summary);
    }
    if (result.rows.length < PAGE_SIZE) break;
  }

  const generatedAt = new Date().toISOString();
  if (documents.length === 0) return { state: "empty", generatedAt };
  return { state: "rows", generatedAt, documents };
}

/** One document's body. An absent row is not_found: a stale link should say "no such document", not "the store is down". */
export async function getDocument(slug: string): Promise<DocumentResult> {
  const target = slug.trim();
  if (!target) return { state: "not_found" };

  const result = await selectRowsStrict<unknown>(
    DOCUMENTS_VIEW,
    `select=slug,title,body,updated_at,revisions&slug=eq.${encodeFilterValue(target)}&limit=1`,
  );
  if (!result.ok) return storeFailure(result);

  const row = result.rows[0];
  if (!row || typeof row !== "object") return { state: "not_found" };

  const record = row as Record<string, unknown>;
  const body = typeof record.body === "string" ? record.body : null;
  const returnedSlug = typeof record.slug === "string" && record.slug.trim() ? record.slug.trim() : target;
  if (body === null) {
    return { state: "failed", reason: "the document store returned an unexpected payload" };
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

/* ── links ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Where a markdown link points, after resolution against the document store's slug space. */
export type DocLinkTarget =
  | { kind: "external"; href: string }
  | { kind: "anchor"; href: string }
  | { kind: "document"; slug: string; fragment: string | null }
  | { kind: "unresolved"; reason: string };

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Resolve one markdown link from a document. Pure: no fetch, no store lookup — the page checks the returned slug against the index it
 * already holds, and renders a miss as text rather than a link to a 404.
 *
 * Handles the shapes the corpus actually uses:
 *   - `#heading`                       → an on-page anchor
 *   - `sibling.md`, `./sibling.md`     → a document in the same folder
 *   - `../research/r60.md#method`      → a document in a sibling folder, fragment preserved
 *   - `properties/mint402-xyz.md`      → a document in a subfolder of the current one
 *   - `/docs/specs/s.md`               → a path from the store root
 *   - `/documents/<slug>`              → an already-rewritten console link, mapped back to its slug
 *   - `https://…`, `http://…`, `mailto:` → external; the console leaves the URL alone
 *
 * A path that climbs above `docs/` (or resolves to nothing) is `unresolved`, and the page prints its text with the not-in-the-store
 * marker instead of producing a dead link.
 */
export function resolveDocLink(fromSlug: string, href: string): DocLinkTarget {
  let raw = (href ?? "").trim();
  if (!raw) return { kind: "unresolved", reason: "empty link" };

  // Markdown permits the destination in angle brackets: [text](<docs/plan/a b.md>).
  if (raw.startsWith("<") && raw.endsWith(">")) raw = raw.slice(1, -1).trim();

  const hashAt = raw.indexOf("#");
  const fragment = hashAt >= 0 ? raw.slice(hashAt + 1).trim() : "";
  const pathPart = (hashAt >= 0 ? raw.slice(0, hashAt) : raw).trim();

  // A link that is only a fragment points inside this document.
  if (!pathPart) return { kind: "anchor", href: `#${fragment}` };

  if (URL_SCHEME.test(pathPart) || pathPart.startsWith("//")) return { kind: "external", href: raw };

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return { kind: "unresolved", reason: "malformed percent-encoding" };
  }

  // A query string on a file link is not part of the slug; the store addresses documents by path.
  const queryAt = decoded.indexOf("?");
  if (queryAt >= 0) decoded = decoded.slice(0, queryAt);

  // An already-rewritten console URL carries the store slug after /documents/.
  if (decoded === "/documents" || decoded.startsWith("/documents/")) {
    decoded = decoded.slice("/documents".length);
  }

  const absolute = decoded.startsWith("/");
  const stack = absolute ? [] : fromSlug.split("/").slice(0, -1).filter(Boolean);

  for (const segment of decoded.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (stack.length === 0) return { kind: "unresolved", reason: "the link climbs above the store root" };
      stack.pop();
      continue;
    }
    stack.push(segment);
  }

  if (stack.length === 0) return { kind: "unresolved", reason: "the link resolves to the store root" };

  return { kind: "document", slug: stack.join("/"), fragment: fragment || null };
}

/* ── markdown headings and links, without a markdown renderer ──────────────────────────────────────────────────────────────────── */

/** A `## ` heading, and the line it sits on, so the body renderer can place its anchor. */
export interface DocumentHeading {
  id: string;
  text: string;
  line: number;
}

function headingAnchor(text: string): string {
  return (
    text
      .replace(/`/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\*\*|__|\*|_/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-") || "section"
  );
}

function isFence(line: string): boolean {
  return /^\s*(```|~~~)/.test(line);
}

/**
 * The table of contents: every `## ` heading outside a fenced code block, with a stable, deduplicated anchor.
 *
 * Only level two is the document's sections; `# ` is the title and `### ` is a sub-point. Duplicate headings get `-2`, `-3` so two
 * identical names still scroll to different places. No markdown renderer is involved and nothing is trusted as HTML.
 */
export function documentHeadings(body: string): DocumentHeading[] {
  const headings: DocumentHeading[] = [];
  const seen = new Map<string, number>();
  let fenced = false;

  body.split("\n").forEach((line, index) => {
    if (isFence(line)) {
      fenced = !fenced;
      return;
    }
    if (fenced) return;
    const match = /^##\s+(.+?)\s*$/.exec(line);
    if (!match) return;
    const text = match[1].replace(/\s+#+\s*$/, "").trim();
    if (!text) return;
    const base = headingAnchor(text);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    headings.push({ id: count === 1 ? base : `${base}-${count}`, text, line: index });
  });

  return headings;
}

/** One run of a line: literal text, or a link the reader may click. */
export type DocumentLinkToken = { type: "text"; text: string } | { type: "link"; text: string; href: string };

// `[text](href)` with an optional title. Images (`![alt](src)`) are not links to documents, so they stay literal text.
const MARKDOWN_LINK = /(?<!!)\[([^\]\n]*)\]\(\s*(<[^>\n]*>|[^\s)]+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;

/**
 * Split one line into literal text and markdown links. Inline code spans are left alone — a `[x](y)` inside backticks is an example,
 * not a link. The caller renders the text as React children, which escapes it; this function never produces HTML.
 */
export function splitMarkdownLinks(line: string): DocumentLinkToken[] {
  const tokens: DocumentLinkToken[] = [];

  for (const part of line.split(/(`+[^`]*`+)/)) {
    if (!part) continue;
    if (part.startsWith("`") && part.endsWith("`")) {
      tokens.push({ type: "text", text: part });
      continue;
    }

    let cursor = 0;
    MARKDOWN_LINK.lastIndex = 0;
    for (let match = MARKDOWN_LINK.exec(part); match; match = MARKDOWN_LINK.exec(part)) {
      const [whole, text, destination] = match;
      if (match.index > cursor) tokens.push({ type: "text", text: part.slice(cursor, match.index) });
      const href = destination.startsWith("<") && destination.endsWith(">") ? destination.slice(1, -1) : destination;
      tokens.push({ type: "link", text, href });
      cursor = match.index + whole.length;
    }
    if (cursor < part.length) tokens.push({ type: "text", text: part.slice(cursor) });
  }

  return tokens.length > 0 ? tokens : [{ type: "text", text: line }];
}

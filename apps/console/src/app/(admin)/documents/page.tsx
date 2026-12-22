import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";

import "../../landing.css";
import {
  DOCUMENT_SECTIONS,
  DOCUMENTS_NOT_CONFIGURED,
  countDocumentsBySection,
  listDocuments,
  matchesSection,
  parseSearch,
  parseSection,
  parseSort,
  type DocumentListResult,
  type DocumentSection,
  type DocumentSort,
  type DocumentSummary,
} from "@/lib/documents-query";

/**
 * `/documents` — the reading surface over the loop's strategy documents.
 *
 * The operator's words (2026-12-12): "surface as much as makes sense in admin so I can read search filter sort it." So the index is
 * server-rendered and every control is a link or a plain GET form: section (`section`), search (`q`) and sort (`sort`) are URL params,
 * not client state, and an unknown value is read as All rather than passed through.
 *
 * The corpus is read from the Supabase `admin_documents` view (a narrow service-role read over `loop.documents`), search-filtered by
 * Postgres; the section counts and the filtered rows come from that one answer, so a label can say "Research 180" without a request per
 * section. Metadata only — a body is fetched when a document is opened.
 *
 * The store decides what a document says (`docs/plan/doc-taxonomy.md`: a file may mirror the store, never decide it). This page reads
 * `loop.documents`; it never reads the working tree and never writes a file back, so deleting a markdown copy changes nothing here.
 *
 * Every state is named: an unconfigured deployment says so rather than rendering 0 documents, a failed read carries the reason, and an
 * empty answer from a working API is distinguished from both.
 */
export const metadata: Metadata = {
  title: "Documents",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** New Zealand local time, with the zone named (NZDT/NZST) — the operator reads every time in NZ, not UTC. */
const NZ_TIME = new Intl.DateTimeFormat("en-NZ", {
  timeZone: "Pacific/Auckland",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZoneName: "short",
});

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return NZ_TIME.format(new Date(ms));
}

function timeValue(iso: string | null): number {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(ms) ? ms : -Infinity;
}

/** Updated is newest-first; title is A–Z; `slug` breaks every tie so two reloads of one query never reorder equal rows. */
function sortDocuments(documents: readonly DocumentSummary[], sort: DocumentSort): DocumentSummary[] {
  const rows = [...documents];
  if (sort === "title") {
    rows.sort((a, b) => a.title.localeCompare(b.title, "en-NZ") || a.slug.localeCompare(b.slug, "en-NZ"));
  } else {
    rows.sort((a, b) => timeValue(b.updatedAt) - timeValue(a.updatedAt) || a.slug.localeCompare(b.slug, "en-NZ"));
  }
  return rows;
}

/** `decisions.md` is the decisions document, not a section called "decisions.md". */
const SECTION_LABELS: Readonly<Record<string, string>> = {
  decisions: "Decisions",
  plan: "Plan",
  research: "Research",
  specs: "Specs",
  state: "State",
};

function sectionLabel(section: string): string {
  const key = section.replace(/\.md$/i, "");
  return SECTION_LABELS[key] ?? (key || "Other");
}

function sectionName(section: DocumentSection): string {
  return DOCUMENT_SECTIONS.find((entry) => entry.value === section)?.label ?? "All";
}

/** One href builder for every control, so the chosen search, section and sort survive each other. */
function documentsHref(next: { q: string; section: DocumentSection; sort: DocumentSort }): string {
  const params = new URLSearchParams();
  if (next.q) params.set("q", next.q);
  if (next.section) params.set("section", next.section);
  if (next.sort !== "updated") params.set("sort", next.sort);
  const search = params.toString();
  return search ? `/documents?${search}` : "/documents";
}

function StateNote({ state, title, children }: { state: string; title: string; children: ReactNode }) {
  return (
    <section className="admin-card admin-card-pad" data-documents-state={state}>
      <h2 className="admin-section" style={{ marginTop: 0 }}>
        {title}
      </h2>
      <p className="admin-meta" style={{ marginBottom: 0 }}>
        {children}
      </p>
    </section>
  );
}

function Table({ rows, sort, q, section, generatedAt }: {
  rows: DocumentSummary[];
  sort: DocumentSort;
  q: string;
  section: DocumentSection;
  generatedAt: string | null;
}) {
  return (
    <>
      <p className="admin-meta">
        {rows.length} {rows.length === 1 ? "document" : "documents"}
        {q && (
          <>
            {" "}
            matching <strong>{q}</strong>
          </>
        )}
        {section && (
          <>
            {" "}
            in <strong>{sectionName(section)}</strong>
          </>
        )}
        {" · "}source: <code style={{ whiteSpace: "nowrap" }}>loop.documents</code> via the{" "}
        <code style={{ whiteSpace: "nowrap" }}>admin_documents</code> view
        {generatedAt && <> · index read {formatTime(generatedAt)}</>}
      </p>

      <section className="admin-card" style={{ overflowX: "auto" }}>
        <table className="admin-table" data-mobile-card>
          <caption className="visually-hidden">
            Strategy documents: title, section, size, revision count and last update. Each row opens the document.
          </caption>
          <thead>
            <tr>
              <th scope="col" aria-sort={sort === "title" ? "ascending" : "none"}>
                <Link href={documentsHref({ q, section, sort: "title" })}>Title{sort === "title" ? " ↑" : ""}</Link>
              </th>
              <th scope="col">Section</th>
              <th scope="col" className="admin-num">Bytes</th>
              <th scope="col" className="admin-num">Revisions</th>
              <th scope="col" aria-sort={sort === "updated" ? "descending" : "none"}>
                <Link href={documentsHref({ q, section, sort: "updated" })}>
                  Updated{sort === "updated" ? " ↓" : ""}
                </Link>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((document) => (
              <tr key={document.slug} className="admin-row" data-document={document.slug}>
                <td data-label="">
                  {/*
                    The stretched link: the anchor's `::after` covers the row (see `.admin-row` in globals.css), so the whole row is the
                    click target without a client-side handler. The title is the link's text, so keyboard and screen readers get one
                    predictable target.
                  */}
                  <Link className="admin-row-hit" href={`/documents/${encodeURIComponent(document.slug)}`}>
                    {document.title}
                  </Link>
                  <div className="admin-cell-sub">{document.slug}</div>
                </td>
                <td data-label="Section">{sectionLabel(document.section)}</td>
                <td className="admin-num" data-label="Bytes">{document.bytes === null ? "—" : document.bytes.toLocaleString("en-NZ")}</td>
                <td className="admin-num" data-label="Revisions">
                  {document.revisions === null ? "—" : document.revisions.toLocaleString("en-NZ")}
                </td>
                <td data-label="Updated" style={{ whiteSpace: "nowrap" }}>
                  {formatTime(document.updatedAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const q = parseSearch(params.q);
  const section = parseSection(params.section);
  const sort = parseSort(params.sort);

  // One search-filtered read: the counts and the rows must come from the same answer, or a label can disagree with the table.
  const result = await listDocuments({ q });
  const documents = result.state === "rows" ? result.documents : [];
  const counts = result.state === "rows" || result.state === "empty" ? countDocumentsBySection(documents) : null;
  const visible = sortDocuments(
    section ? documents.filter((document) => matchesSection(document.slug, section)) : documents,
    sort,
  );

  const note =
    result.state === "rows"
      ? `${result.documents.length} ${result.documents.length === 1 ? "document" : "documents"}`
      : result.state === "empty"
        ? "no matches"
        : result.state === "not_configured"
          ? DOCUMENTS_NOT_CONFIGURED
          : "read failed";

  return (
    <main>
      <h1 className="admin-title">
        Documents <span className="admin-title-note">{note}</span>
      </h1>
      <p className="admin-lead">
        The strategy documents in the loop store. Search and filter the index, sort it, then open one to read its text with its links
        resolved.
      </p>
      <p className="admin-meta">
        Source: <code style={{ whiteSpace: "nowrap" }}>loop.documents</code> through the Supabase{" "}
        <code style={{ whiteSpace: "nowrap" }}>admin_documents</code> view (service-role read) · a document&apos;s
        body is fetched only when it is opened · the reader shows the stored text as preformatted text, with headings and links added
        around it — not re-rendered markdown · the store decides the content; a markdown file in the tree is a mirror, not the source.
      </p>

      <nav aria-label="Sections" className="admin-chips">
        {DOCUMENT_SECTIONS.map((entry) => (
          <Link
            key={entry.value || "all"}
            href={documentsHref({ q, section: entry.value, sort })}
            className="admin-chip"
            aria-current={entry.value === section ? "page" : undefined}
            style={entry.value === section ? { borderColor: "var(--admin-ring)", color: "var(--text)" } : undefined}
          >
            {entry.label}
            {counts && <> {counts[entry.value].toLocaleString("en-NZ")}</>}
          </Link>
        ))}
      </nav>

      <form method="get" action="/documents" className="admin-toolbar" role="search">
        <input
          className="admin-input"
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search title and body"
          aria-label="Search title and body"
        />
        <input type="hidden" name="section" value={section} />
        <input type="hidden" name="sort" value={sort} />
        <button className="admin-button" type="submit">
          Search
        </button>
        {(q || section || sort !== "updated") && (
          <Link className="admin-button" href="/documents">
            Clear
          </Link>
        )}
      </form>

      <nav aria-label="Sort" className="admin-chips" style={{ marginBottom: "var(--admin-gap-3)" }}>
        {(
          [
            { value: "updated", label: "Newest updated" },
            { value: "title", label: "Title A–Z" },
          ] as const
        ).map((option) => (
          <Link
            key={option.value}
            href={documentsHref({ q, section, sort: option.value })}
            className="admin-chip"
            aria-current={option.value === sort ? "page" : undefined}
            style={option.value === sort ? { borderColor: "var(--admin-ring)", color: "var(--text)" } : undefined}
          >
            {option.label}
          </Link>
        ))}
      </nav>

      {result.state === "rows" && visible.length > 0 && (
        <Table rows={visible} sort={sort} q={q} section={section} generatedAt={result.generatedAt} />
      )}

      {result.state === "rows" && visible.length === 0 && (
        <StateNote state="empty" title={`No documents in ${sectionName(section)}`}>
          The store has documents, but none of them sit in <strong>{sectionName(section)}</strong>
          {q && (
            <>
              {" "}
              and match <strong>{q}</strong>
            </>
          )}
          . The section counts above come from the same read.
        </StateNote>
      )}

      {result.state === "not_configured" && (
        <StateNote state="not_configured" title={DOCUMENTS_NOT_CONFIGURED}>
          <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>SUPABASE_SERVICE_ROLE_KEY</code> must be set on this deployment, and the
          <code>admin_documents</code> view applied, before the document store can be read. This is not an empty store — nothing was read,
          and no counts or rows are shown rather than a table that would read as &ldquo;no documents&rdquo;. Nothing here was updated,
          and no update time is available.
        </StateNote>
      )}

      {result.state === "failed" && (
        <StateNote state="failed" title="The document store did not answer">
          {result.reason}. Nothing is shown rather than a table of zeros: a failed read and an empty store are different facts. No update
          time is available from this read.
        </StateNote>
      )}

      {result.state === "empty" && (
        <StateNote state="empty" title="No documents match">
          The document store answered with 0 documents
          {q && (
            <>
              {" "}
              for <strong>{q}</strong>
            </>
          )}
          {result.generatedAt ? <> at {formatTime(result.generatedAt)}</> : null}. That is an empty answer from a working store, not a
          failed read.
        </StateNote>
      )}

      <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)" }}>
        Sections: Decisions are the documents directly in <code>docs/</code>; Plan, Research, Specs and State are the{" "}
        <code>docs/plan</code>, <code>docs/research</code>, <code>docs/specs</code> and <code>docs/state</code> folders. Counts are for the
        current search.
      </p>
    </main>
  );
}

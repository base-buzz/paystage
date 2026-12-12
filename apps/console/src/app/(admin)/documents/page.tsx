import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";

import "../../landing.css";
import {
  DOCUMENT_SECTIONS,
  DOCUMENTS_NOT_CONFIGURED,
  listDocuments,
  type DocumentListResult,
  type DocumentSection,
  type DocumentSummary,
} from "@/lib/documents-query";

/**
 * `/documents` — the reading surface over the loop's strategy documents.
 *
 * The operator's words (2026-12-12): "surface as much as makes sense in admin so I can read search filter sort it." So the list is
 * server-rendered and the controls are a plain GET form: search (`q`) and section (`section`) are passed to the loop API, which does the
 * matching in Postgres, and sort (`sort`) is applied to the rows the API returns. That is the honest split — a 182-row list is small
 * enough to sort on the page, and a full body is never shipped for a table that shows titles.
 *
 * The default order is updated-descending, which is the API's own order. Title and bytes are re-sorted here. A whole row is the click
 * target (`stretched link`: the title's anchor covers the row), the same behaviour as the prospects table, so there is no rank column and
 * no pagination.
 *
 * Every state is named: an unconfigured deployment says so rather than rendering 0 documents, a failed read carries the reason, and an
 * empty answer from a working API is distinguished from both.
 */
export const metadata: Metadata = {
  title: "Documents",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const SORTS = ["updated", "title", "bytes"] as const;
type SortKey = (typeof SORTS)[number];

function parseSort(value: string | string[] | undefined): SortKey {
  const candidate = (Array.isArray(value) ? value[0] : value) ?? "";
  return (SORTS as readonly string[]).includes(candidate) ? (candidate as SortKey) : "updated";
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function parseSection(value: string | string[] | undefined): DocumentSection {
  const candidate = first(value).trim();
  return (DOCUMENT_SECTIONS.some((section) => section.value === candidate) ? candidate : "") as DocumentSection;
}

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

/**
 * The API returns updated-descending. Title is alphabetical and bytes is largest-first; `slug` breaks every tie so two reloads of the same
 * query never reorder equal rows.
 */
function sortDocuments(documents: readonly DocumentSummary[], sort: SortKey): DocumentSummary[] {
  const rows = [...documents];
  if (sort === "title") {
    rows.sort((a, b) => a.title.localeCompare(b.title, "en-NZ") || a.slug.localeCompare(b.slug, "en-NZ"));
  } else if (sort === "bytes") {
    rows.sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1) || a.slug.localeCompare(b.slug, "en-NZ"));
  } else {
    rows.sort((a, b) => timeValue(b.updatedAt) - timeValue(a.updatedAt) || a.slug.localeCompare(b.slug, "en-NZ"));
  }
  return rows;
}

/** `decisions.md` is the decisions document, not a section called "decisions.md". */
const SECTION_LABELS: Readonly<Record<string, string>> = {
  decisions: "Decisions",
  plan: "Plans",
  research: "Research",
  state: "State",
};

function sectionLabel(section: string): string {
  const key = section.replace(/\.md$/i, "");
  return SECTION_LABELS[key] ?? (key || "Other");
}

/** The select's own values are prefixes, so the filter line names the choice a reader made rather than the raw prefix. */
const SECTION_FILTER_LABELS: Readonly<Record<string, string>> = {
  "docs/": "Decisions",
  "docs/plan": "Plans",
  "docs/research": "Research",
  "docs/state": "State",
};

function filterLabel(section: DocumentSection): string {
  return SECTION_FILTER_LABELS[section] ?? section;
}

function sortHref(sort: SortKey, q: string, section: DocumentSection): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (section) params.set("section", section);
  params.set("sort", sort);
  return `/documents?${params.toString()}`;
}

function SortHeader({
  sort,
  label,
  active,
  q,
  section,
}: {
  sort: SortKey;
  label: string;
  active: SortKey;
  q: string;
  section: DocumentSection;
}) {
  const isActive = sort === active;
  // Each key has one order: updated newest-first, bytes largest-first, title A–Z. The arrow shows which way the active column runs.
  const arrow = isActive ? (sort === "title" ? " ↑" : " ↓") : "";
  return (
    <th scope="col" aria-sort={isActive ? (sort === "title" ? "ascending" : "descending") : "none"}>
      <Link href={sortHref(sort, q, section)}>{`${label}${arrow}`}</Link>
    </th>
  );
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

function Table({ result, sort, q, section }: { result: Extract<DocumentListResult, { state: "rows" }>; sort: SortKey; q: string; section: DocumentSection }) {
  const rows = sortDocuments(result.documents, sort);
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
            in <strong>{filterLabel(section)}</strong>
          </>
        )}
        {result.generatedAt && <> · index generated {formatTime(result.generatedAt)}</>}
      </p>

      <section className="admin-card" style={{ overflowX: "auto" }}>
        <table className="admin-table">
          <caption className="visually-hidden">
            Strategy documents: title, section, size, revision count and last update. Each row opens the document.
          </caption>
          <thead>
            <tr>
              <SortHeader sort="title" label="Title" active={sort} q={q} section={section} />
              <th scope="col">Section</th>
              <SortHeader sort="bytes" label="Bytes" active={sort} q={q} section={section} />
              <th scope="col">Revisions</th>
              <SortHeader sort="updated" label="Updated" active={sort} q={q} section={section} />
            </tr>
          </thead>
          <tbody>
            {rows.map((document) => (
              <tr key={document.slug} className="admin-row" data-document={document.slug}>
                <td>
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
                <td>{sectionLabel(document.section)}</td>
                <td className="admin-num">{document.bytes === null ? "—" : document.bytes.toLocaleString("en-NZ")}</td>
                <td className="admin-num">{document.revisions === null ? "—" : document.revisions.toLocaleString("en-NZ")}</td>
                <td>{formatTime(document.updatedAt)}</td>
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
  const q = first(params.q).trim();
  const section = parseSection(params.section);
  const sort = parseSort(params.sort);

  const result = await listDocuments({ q, section });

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
        The strategy documents in the loop store. Search and filter the index, sort it, then open one to read its raw text.
      </p>
      <p className="admin-meta">
        The list is metadata from the loop API; a document&apos;s body is fetched only when it is opened. The reader shows the stored text
        verbatim — preformatted, not re-rendered.
      </p>

      <form method="get" action="/documents" className="admin-toolbar" role="search">
        <input
          className="admin-input"
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search title and body"
          aria-label="Search title and body"
        />
        <select className="admin-input" name="section" defaultValue={section} aria-label="Section">
          {DOCUMENT_SECTIONS.map((option) => (
            <option key={option.value || "all"} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button className="admin-button" type="submit">
          Search
        </button>
        <input type="hidden" name="sort" value={sort} />
        {(q || section) && (
          <Link className="admin-button" href="/documents">
            Clear
          </Link>
        )}
      </form>

      {result.state === "rows" && <Table result={result} sort={sort} q={q} section={section} />}

      {result.state === "not_configured" && (
        <StateNote state="not_configured" title={DOCUMENTS_NOT_CONFIGURED}>
          <code>LOOP_API_URL</code> and <code>LOOP_API_TOKEN</code> are not set on this deployment, so the document store cannot be read.
          This is not an empty store — nothing was read, and no rows are shown rather than a table that would read as &ldquo;no
          documents&rdquo;.
        </StateNote>
      )}

      {result.state === "failed" && (
        <StateNote state="failed" title="The document API did not answer">
          {result.reason}. Nothing is shown rather than a table of zeros: a failed read and an empty store are different facts.
        </StateNote>
      )}

      {result.state === "empty" && (
        <StateNote state="empty" title="No documents match">
          The API answered with 0 documents
          {q && (
            <>
              {" "}
              for <strong>{q}</strong>
            </>
          )}
          {section && (
            <>
              {" "}
              in <strong>{filterLabel(section)}</strong>
            </>
          )}
          {result.generatedAt ? <> at {formatTime(result.generatedAt)}</> : null}. That is an empty answer from a working API, not a failed
          read.
        </StateNote>
      )}

      <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)" }}>
        Sections: Decisions are the documents directly in <code>docs/</code>; Plans, Research and State are the <code>docs/plan</code>,{" "}
        <code>docs/research</code> and <code>docs/state</code> folders.
      </p>
    </main>
  );
}

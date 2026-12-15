import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import "../../../landing.css";
import {
  DOCUMENTS_NOT_CONFIGURED,
  documentHeadings,
  getDocument,
  listDocuments,
  resolveDocLink,
  splitMarkdownLinks,
  type DocumentDetail,
  type DocumentResult,
} from "@/lib/documents-query";

/**
 * One strategy document, at its own URL.
 *
 * The body is rendered as **preformatted text**, not markdown. There is no renderer in the console and this page does not add one: the raw
 * text is the artefact, and a markdown pass would change what the operator reads while pretending to show what is stored. What this page
 * does add is navigation, and only from the text it can see:
 *
 *   - a table of contents from the `## ` headings, each with a stable anchor in the body;
 *   - markdown links resolved against the store's own slug list (`resolveDocLink`), so a relative `../research/r60.md` becomes
 *     `/documents/docs/research/r60.md` and a link to a document that is not in the store is printed as text with a "not in the
 *     store" marker, never as a dead link.
 *
 * Links are rendered as React children, so every character of the stored body is escaped; no raw HTML from a document enters the page.
 *
 * The store decides the content (`docs/plan/doc-taxonomy.md`: a file may mirror the store, never decide it). This page reads the stored
 * revision and its timestamp; it never falls back to the working tree when the API is unset, and names that state instead.
 *
 * The slug is a path (`docs/research/r1.md`), so the route is a catch-all and the link encodes the whole slug. Both spellings — one
 * `%2F`-encoded segment or several path segments — reduce to the same slug here.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Document",
  robots: { index: false, follow: false },
};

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

/**
 * The route segments are already decoded by the router in the normal case; a seg
 * that still carries `%2F` is decoded once here. A malformed sequence keeps its
 * raw form rather than throwing a 500 on a reader.
 */
function decodeSlug(segments: readonly string[]): string {
  const joined = segments.join("/");
  try {
    return decodeURIComponent(joined);
  } catch {
    return joined;
  }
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

/** The store slug's file name, for the title fallback when the body cannot be read. */
function titleFromSlug(slug: string): string {
  const name = slug.split("/").at(-1) ?? slug;
  return name.replace(/\.md$/i, "").replace(/[-_]+/g, " ");
}

/** The marker that replaces a link whose target is not a stored document. It is text, never an anchor. */
function NotInStore({ label, reason }: { label: string; reason: string }) {
  return (
    <>
      {label} <span className="admin-doc-miss" title={reason}>not in the store</span>
    </>
  );
}

/**
 * The stored body, line by line, inside one `<pre>`.
 *
 * Whitespace stays preformatted; headings get an id so the table of contents can land on them; markdown links become anchors only when
 * the target is a stored document, an external URL or an on-page fragment. A link to anything else keeps its label and loses its
 * underline: the reader is told the target is absent rather than being sent to a 404.
 */
function DocumentBody({ document, knownSlugs }: { document: DocumentDetail; knownSlugs: ReadonlySet<string> | null }) {
  const headings = new Map(documentHeadings(document.body).map((heading) => [heading.line, heading.id]));
  const lines = document.body.split("\n");

  const renderToken = (token: ReturnType<typeof splitMarkdownLinks>[number], key: string) => {
    if (token.type === "text") return <span key={key}>{token.text}</span>;

    const target = resolveDocLink(document.slug, token.href);
    if (target.kind === "external") {
      return (
        <a key={key} href={target.href} target="_blank" rel="noreferrer noopener">
          {token.text}
        </a>
      );
    }
    if (target.kind === "anchor") {
      return (
        <a key={key} href={target.href}>
          {token.text}
        </a>
      );
    }
    if (target.kind === "unresolved") {
      return (
        <NotInStore
          key={key}
          label={token.text}
          reason={`${target.reason}; the reader shows the label as text rather than a dead link`}
        />
      );
    }
    if (knownSlugs === null) {
      return (
        <NotInStore key={key} label={token.text} reason="the store index could not be read, so this link could not be checked" />
      );
    }
    if (!knownSlugs.has(target.slug)) {
      return (
        <NotInStore key={key} label={token.text} reason={`${target.slug} is not in the document store`} />
      );
    }
    const href = `/documents/${encodeURIComponent(target.slug)}${target.fragment ? `#${target.fragment}` : ""}`;
    return (
      <Link key={key} href={href}>
        {token.text}
      </Link>
    );
  };

  return (
    <pre className="admin-doc-body" data-document-body={document.slug}>
      {lines.map((line, index) => {
        const anchor = headings.get(index);
        return (
          <span key={index} className={anchor ? "admin-doc-heading-line" : undefined}>
            {anchor && <span id={anchor} className="admin-doc-anchor" aria-hidden="true" />}
            {splitMarkdownLinks(line).map((token, tokenIndex) => renderToken(token, `${index}-${tokenIndex}`))}
            {index < lines.length - 1 ? "\n" : ""}
          </span>
        );
      })}
    </pre>
  );
}

export default async function DocumentPage({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const target = decodeSlug(slug);

  // The document and the slug index together: the index is what turns a relative link into a checked target. A failed index read is not
  // "no documents" — the body still renders, and links say they could not be checked.
  const [result, index]: [DocumentResult, Awaited<ReturnType<typeof listDocuments>>] = await Promise.all([
    getDocument(target),
    listDocuments(),
  ]);
  if (result.state === "not_found") notFound();

  const knownSlugs =
    index.state === "rows" ? new Set(index.documents.map((document) => document.slug)) : index.state === "empty" ? new Set<string>() : null;
  const headings = result.state === "found" ? documentHeadings(result.document.body) : [];

  return (
    <main className="lp-wide">
      <p className="admin-meta" style={{ marginBottom: "var(--admin-gap-2)" }}>
        <Link href="/documents">← Documents</Link>
      </p>

      {result.state === "found" ? (
        <>
          <h1 className="admin-title">
            {result.document.title}
            <span className="admin-title-note">
              updated {formatTime(result.document.updatedAt)}
            </span>
          </h1>
          <p className="admin-meta">
            <code>{result.document.slug}</code> · source: <code>loop.documents</code> via the host API
            {result.document.revisions === null
              ? " · revision count not reported"
              : ` · ${result.document.revisions.toLocaleString("en-NZ")} ${
                  result.document.revisions === 1 ? "revision" : "revisions"
                }`}
            {result.document.updatedAt === null && " · the store reported no revision timestamp"}
          </p>

          {headings.length > 0 && (
            <nav aria-label="Contents" className="admin-card admin-card-pad admin-doc-toc">
              <h2 className="admin-section" style={{ marginTop: 0 }}>
                Contents
              </h2>
              <ol className="admin-doc-toc-list">
                {headings.map((heading) => (
                  <li key={heading.id}>
                    <a href={`#${heading.id}`}>{heading.text}</a>
                  </li>
                ))}
              </ol>
            </nav>
          )}

          <section className="admin-card" style={{ marginTop: "var(--admin-gap-4)", overflow: "hidden" }}>
            <div
              className="admin-card-pad"
              style={{ paddingBottom: "var(--admin-gap-2)", borderBottom: "1px solid var(--border)" }}
            >
              <h2 className="admin-section" style={{ marginTop: 0 }}>
                Document body
              </h2>
              <p className="admin-meta" style={{ margin: 0 }}>
                Stored text for <code>{result.document.slug}</code> · headings and links added in place
              </p>
            </div>
            <DocumentBody document={result.document} knownSlugs={knownSlugs} />
          </section>

          <p className="admin-meta" style={{ marginTop: "var(--admin-gap-2)" }}>
            Body shown verbatim from the store; headings and links are added around the text, not written back to it.
            {index.state === "failed" && " Link targets could not be checked: the store index did not answer."}
            {index.state === "not_configured" && " Link targets could not be checked: the loop API is not configured."}
          </p>
        </>
      ) : result.state === "not_configured" ? (
        <>
          <h1 className="admin-title">
            {titleFromSlug(target)}
            <span className="admin-title-note">no update time · API not configured</span>
          </h1>
          <StateNote state="not_configured" title={DOCUMENTS_NOT_CONFIGURED}>
            <code>LOOP_API_URL</code> and <code>LOOP_API_TOKEN</code> are not set on this deployment, so this document cannot be read and
            no update time exists to show. This page renders without a body rather than a blank that would read as an empty document.
          </StateNote>
        </>
      ) : (
        <>
          <h1 className="admin-title">
            {titleFromSlug(target)}
            <span className="admin-title-note">update time unavailable</span>
          </h1>
          <StateNote state="failed" title="The document API did not answer">
            {result.reason}. The document was not read; this is not an empty body, and no update time is available.
          </StateNote>
        </>
      )}
    </main>
  );
}

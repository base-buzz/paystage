import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import "../../../landing.css";
import { getDocument, type DocumentResult } from "@/lib/documents-query";

/**
 * One strategy document, at its own URL.
 *
 * The body is rendered as **preformatted text**, not markdown. There is no renderer in the console and this page does not add one: the raw
 * text is the artefact, and a markdown pass would change what the operator reads while pretending to show what is stored. Wrapping CSS
 * keeps long lines readable without a horizontal scrollbar.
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

export default async function DocumentPage({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const target = decodeSlug(slug);

  const result: DocumentResult = await getDocument(target);
  if (result.state === "not_found") notFound();

  return (
    <main className="lp-wide">
      <p className="admin-meta" style={{ marginBottom: "var(--admin-gap-2)" }}>
        <Link href="/documents">← Documents</Link>
      </p>

      {result.state === "found" ? (
        <>
          <h1 className="admin-title">{result.document.title}</h1>
          <p className="admin-meta">
            <code>{result.document.slug}</code> · updated {formatTime(result.document.updatedAt)} ·{" "}
            {result.document.revisions === null
              ? "revision count not reported"
              : `${result.document.revisions.toLocaleString("en-NZ")} ${result.document.revisions === 1 ? "revision" : "revisions"}`}
          </p>

          <section className="admin-card" style={{ marginTop: "var(--admin-gap-4)", overflow: "hidden" }}>
            {/* The stored text, verbatim: no markdown, no highlighting, no rewritten whitespace beyond wrapping. */}
            <pre className="admin-doc-body" data-document-body={result.document.slug}>
              {result.document.body}
            </pre>
          </section>
        </>
      ) : result.state === "not_configured" ? (
        <StateNote state="not_configured" title="loop API not configured">
          <code>LOOP_API_URL</code> and <code>LOOP_API_TOKEN</code> are not set on this deployment, so this document cannot be read. The
          body is not shown rather than a blank that would read as an empty document.
        </StateNote>
      ) : (
        <StateNote state="failed" title="The document API did not answer">
          {result.reason}. The document was not read; this is not an empty body.
        </StateNote>
      )}
    </main>
  );
}

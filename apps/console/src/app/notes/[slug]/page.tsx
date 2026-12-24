import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import "../../landing.css";
import {
  bindingHref,
  bindingLabel,
  formatNoteDate,
  getNote,
  notePath,
  notesNewestFirst,
} from "@/lib/notes";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return notesNewestFirst().map((entry) => ({ slug: entry.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const entry = getNote(slug);
  if (!entry) return { title: "Note not found" };
  return {
    title: `${entry.title} — Notes`,
    description: entry.summary,
    alternates: {
      canonical: `https://paystage.xyz${notePath(entry)}`,
      types: { "application/rss+xml": "/notes/feed.xml" },
    },
  };
}

export default async function NotePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entry = getNote(slug);
  if (!entry) notFound();

  const checklist = entry.format === "checklist";
  const others = notesNewestFirst().filter((other) => other.slug !== entry.slug);

  return (
    <main className="notes-page">
      <div className="notes-inner">
        <p className="notes-back">
          <Link href="/notes">← All notes</Link>
        </p>

        <article data-note-entry={entry.slug} data-note-date={entry.date}>
          <header className="notes-header">
            <div className="notes-card-meta">
              <span className={`notes-format notes-format-${entry.format}`}>
                {checklist ? "Checklist" : "Measurement"}
              </span>
              <time dateTime={entry.date}>{formatNoteDate(entry.date)}</time>
            </div>
            <h1>{entry.title}</h1>
            <p className="lp-lead">{entry.summary}</p>
          </header>

          {entry.sections.map((section) => (
            <section key={section.heading} className="notes-section">
              <h2>{section.heading}</h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </section>
          ))}

          <section className="notes-section" id="claims">
            <h2>{checklist ? "The checklist" : "Claims and their bindings"}</h2>
            <ol className="notes-claims">
              {entry.claims.map((claim, index) => (
                <li
                  key={claim.statement}
                  className="notes-claim-item"
                  data-claim-index={index + 1}
                  data-claim-bound-kind={claim.boundTo.kind}
                >
                  {checklist ? (
                    <span className="notes-check" aria-hidden="true">
                      ☐
                    </span>
                  ) : (
                    <span className="notes-num" aria-hidden="true">
                      {index + 1}
                    </span>
                  )}
                  <div className="notes-claim-body">
                    <p className="notes-claim-statement">{claim.statement}</p>
                    <p className="notes-binding">
                      <span className="notes-binding-kind">{bindingLabel(claim.boundTo)}</span>{" "}
                      <a href={bindingHref(claim.boundTo)} rel="noopener">
                        <code>{claim.boundTo.path}</code>
                      </a>
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </article>

        {others.length > 0 ? (
          <nav className="notes-more" aria-label="More notes">
            <h2>More notes</h2>
            <ul>
              {others.map((other) => (
                <li key={other.slug}>
                  <Link href={notePath(other)}>{other.title}</Link>
                  <time dateTime={other.date}> · {formatNoteDate(other.date)}</time>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        <p className="notes-feed-footer">
          Follow updates in <a href="/notes/feed.xml">/notes/feed.xml</a>.
        </p>
      </div>
    </main>
  );
}

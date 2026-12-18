import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";
import { formatNoteDate, notePath, notesNewestFirst } from "@/lib/notes";

export const metadata: Metadata = {
  title: "Notes",
  description:
    "Measurements and buyer checklists for x402 payments, newest first. Every entry names its date and binds each claim to a repository file or a check.",
  alternates: {
    canonical: "https://paystage.xyz/notes",
    types: { "application/rss+xml": "/notes/feed.xml" },
  },
};

/**
 * `/notes` — the project's writing surface.
 *
 * Two formats only: a measurement and a buyer checklist. Entries are ordered newest first from
 * one validated registry, so the page and `/notes/feed.xml` cannot disagree about the order or
 * about an entry's date.
 */
export default function NotesPage() {
  const entries = notesNewestFirst();
  return (
    <main className="notes-page">
      <div className="notes-inner">
        <header className="notes-header">
          <p className="lp-eyebrow">NOTES · MEASUREMENTS AND CHECKLISTS</p>
          <h1>Notes</h1>
          <p className="lp-lead">
            Measured findings and checklists a buyer can act on. Newest first. Every entry carries its date and binds each
            claim to a repository file or a check you can open.
          </p>
          <p className="notes-subscribe">
            Follow the section in <a href="/notes/feed.xml">/notes/feed.xml</a>.
          </p>
        </header>

        <ol className="notes-list" data-notes-list>
          {entries.map((entry) => (
            <li
              key={entry.slug}
              className="notes-card"
              data-note-slug={entry.slug}
              data-note-date={entry.date}
            >
              <div className="notes-card-meta">
                <span className={`notes-format notes-format-${entry.format}`}>
                  {entry.format === "checklist" ? "Checklist" : "Measurement"}
                </span>
                <time dateTime={entry.date}>{formatNoteDate(entry.date)}</time>
              </div>
              <h2>
                <Link href={notePath(entry)}>{entry.title}</Link>
              </h2>
              <p className="notes-summary">{entry.summary}</p>
              <div className="notes-card-foot">
                <span>
                  {entry.claims.length} {entry.claims.length === 1 ? "claim" : "claims"} bound to a file or a check
                </span>
                <Link className="notes-read" href={notePath(entry)}>
                  Read entry <span aria-hidden="true">→</span>
                </Link>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </main>
  );
}

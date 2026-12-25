import type { Metadata } from "next";
import Link from "next/link";

import "../../../landing.css";
import { SOURCES } from "@/lib/business-ideas";

/**
 * `/backlog/sources` — the sources table from the per-idea-pages design (2026-12-06).
 *
 * The design's `sources` register asks for `name · url · licence · use_restriction · format ·
 * approx_rows · approx_bytes · update_cadence · provenance_note · reach · checked_at`. This page
 * renders those fields for every source the committed data layer names, and nothing it does not:
 * a source with no recorded URL says so, rather than showing a guessed link.
 */
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Business-idea sources",
  description: "Every source behind the per-idea pages: what it is, where it came from, and when it was read.",
  robots: { index: false, follow: false, nocache: true },
};

function rows(value: number | null): string {
  return value === null ? "not recorded" : value.toLocaleString("en-US");
}

export default function SourcesPage() {
  return (
    <main className="lp-wrap lp-prose">
      <p>
        <Link href="/backlog">← Back to the backlog</Link>
      </p>
      <h1 className="admin-title">Business-idea sources</h1>
      <p className="admin-lead">
        The asset register behind the per-idea pages: {SOURCES.length} sources. Each row says what the
        source is, where it came from, and the date it was read. A field the record does not establish
        says <em>not recorded</em>; it is not filled in from memory.
      </p>

      <table>
        <caption>Sources behind the per-idea pages</caption>
        <thead>
          <tr>
            <th scope="col">Source</th>
            <th scope="col">What it is</th>
            <th scope="col">Where it came from</th>
            <th scope="col">Licence / use</th>
            <th scope="col">Date read</th>
          </tr>
        </thead>
        <tbody>
          {SOURCES.map((source) => (
            <tr key={source.id} id={source.id}>
              <td>
                <strong>{source.name}</strong>
                <br />
                <span className="muted">
                  {source.category} · {source.jurisdiction} · reach: {source.reach}
                </span>
              </td>
              <td>
                {source.provenanceNote}
                <br />
                <span className="muted">
                  {source.format} · approx. rows: {rows(source.approxRows)} · approx. bytes: {rows(source.approxBytes)} ·
                  update cadence: {source.updateCadence ?? "not recorded"}
                </span>
              </td>
              <td>
                {source.url ? <a href={source.url}>{source.url}</a> : <span>URL not recorded</span>}
                <br />
                <span className="muted">{source.origin}</span>
              </td>
              <td>
                Licence: {source.licence ?? "not recorded"}
                <br />
                <span className="muted">{source.useRestriction}</span>
              </td>
              <td>
                <time dateTime={source.checkedAt}>{source.checkedAt}</time>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="lp-note">
        The design this table follows is /work/ops/docs/plan/per-idea-pages.md (2026-12-06). The data is
        committed at apps/console/src/lib/business-ideas.json; nothing on this page is read at request time.
      </p>
    </main>
  );
}

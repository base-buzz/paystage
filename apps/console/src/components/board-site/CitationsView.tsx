import Link from "next/link";
import { BOARD_PAGES } from "@/lib/board-site";
import {
  assertCitations,
  citationSummary,
  citationTarget,
  type Citation,
} from "@/lib/citations";

const page = BOARD_PAGES.find((entry) => entry.path === "/citations")!;

/** The success sentence, quoted once and rendered in both the populated and the empty state. */
export const SUCCESS_SENTENCE =
  "cited by someone outside the project, refreshed every 15 seconds, with the join gap stated on the page";

/**
 * `/citations` — the evidence behind 402board's success sentence (#1007).
 *
 * The view renders the committed ledger, not a database read. One card per external citation carries the four things
 * a reader can check without trusting us: the citing URL, the date we read it, the exact sentence the page published,
 * and the board page that sentence points at. The summary count is derived from the rendered rows in the same render,
 * so a count cannot drift from the list by being typed twice.
 *
 * The empty state is not a zero. The done-when is explicit: an empty ledger says "no external citation recorded" and
 * says the success sentence is not yet true, because "0 citations" would read as a score rather than as an absence.
 *
 * It lives in a component rather than in `page.tsx` because Next's generated page type rejects any named export other
 * than the route's own; the page imports this one.
 */
export function CitationsView({ citations }: { citations: readonly Citation[] }) {
  assertCitations(citations);
  const summary = citationSummary(citations);

  return (
    <main className="board bs-page bs-citations-page">
      <header className="bs-page-head">
        <h1>{page.title}</h1>
        <p>
          402board succeeds only if someone outside the project cites it. The sentence that would make that true is{" "}
          <strong>&ldquo;{SUCCESS_SENTENCE}&rdquo;</strong>. This page is the evidence: every citation published by
          someone outside the project, with the citing URL, the date we read it, the sentence exactly as written, and
          the board page it points at.
        </p>
      </header>

      {citations.length === 0 ? (
        <section className="bs-empty" data-citations-empty aria-labelledby="empty-citations">
          <h2 id="empty-citations">no external citation recorded</h2>
          <p>
            No citation from outside the project has been recorded yet. The success sentence — &ldquo;
            {SUCCESS_SENTENCE}&rdquo; — <strong>is not yet true</strong>.
          </p>
          <p>
            A citation is recorded only when the citing page is outside the project, we opened it on the date shown,
            and the quoted sentence is copied exactly. An empty ledger is an absence of evidence, not a score; when one
            is recorded it appears here with its source.
          </p>
        </section>
      ) : (
        <section className="bs-section" aria-labelledby="citation-list">
          <p className="bs-citation-summary" data-citation-count={citations.length}>
            {summary}. Each row links the citing page and the board page the sentence points at.
          </p>
          <ol className="bs-citations">
            {citations.map((citation) => {
              const target = citationTarget(citation.pointsAt)!;
              return (
                <li className="bs-citation" key={`${citation.citingUrl}#${citation.pointsAt}`} data-citation-row>
                  <div className="bs-citation-head">
                    <a
                      className="bs-citation-url"
                      href={citation.citingUrl}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      data-citation-url
                    >
                      {citation.citingUrl}
                    </a>
                    <span className="bs-citation-date">
                      read <time dateTime={citation.dateRead}>{citation.dateRead}</time>
                    </span>
                  </div>
                  <blockquote className="bs-citation-quote" data-citation-quote>
                    {citation.quote}
                  </blockquote>
                  <p className="bs-citation-points">
                    <span>
                      Points at <Link href={target.href}>{target.label}</Link>
                    </span>
                    <span className="bs-citation-path">
                      <span>board path</span>
                      <code>{target.href}</code>
                    </span>
                  </p>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </main>
  );
}

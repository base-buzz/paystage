import type { Metadata } from "next";
import Link from "next/link";
import { ScanResultsList } from "@/components/board-site/ScanResults";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import { SCAN_CAPTURES, SCAN_KINDS, searchScan, shortPayee } from "@/lib/scan";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const page = BOARD_PAGES.find((entry) => entry.path === "/scan")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

type PageProps = {
  searchParams: Promise<{ q?: string | string[] }>;
};

function queryOf(params: { q?: string | string[] }): string {
  if (typeof params.q === "string") return params.q;
  if (Array.isArray(params.q)) return params.q[0] ?? "";
  return "";
}

/**
 * `/scan` — 402board's doorway (#1074).
 *
 * One search input over four labelled kinds. This page ranks nothing: results are ordered by how well
 * they match, and the income ranking stays on `/`. Every result prints its kind, its source and the date
 * of the capture behind it; a listing hit is labelled `listing` and never borrows the settlement label.
 */
export default async function ScanPage({ searchParams }: PageProps) {
  const query = queryOf(await searchParams).trim();
  const results = query === "" ? [] : searchScan(query);
  /** A 42-character address as a label is an orphan factory on a phone; the result card still carries it in full. */
  const queryLabel = /^0x[0-9a-f]{40}$/i.test(query) ? shortPayee(query.toLowerCase()) : query;

  return (
    <main className="board bs-page">
      <header className="bs-page-head">
        <h1>Scan the board</h1>
        <p>
          One search over the hosts, payees, providers and prices this board measures. Every answer is labelled by
          kind, with the source and date of the capture behind it. Search is ordered by match — the ranking stays on
          the <Link href="/">board</Link>.
        </p>
      </header>

      <form className="scan-form" action="/scan" method="get" role="search">
        <label htmlFor="scan-q">Search a host, a payee, a provider name or a price</label>
        <div className="scan-form-row">
          <input
            id="scan-q"
            name="q"
            type="search"
            defaultValue={query}
            placeholder="api.example.com · 0x… · ax1 · $0.002 · cheapest weather"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit">Scan</button>
        </div>
      </form>

      {query === "" ? (
        <section className="bs-section" aria-labelledby="scan-kinds-heading">
          <h2 id="scan-kinds-heading">Four kinds of answer, never mixed</h2>
          <ul className="scan-kinds">
            {SCAN_KINDS.map((entry) => (
              <li key={entry.kind}>
                <span className="scan-kind">{entry.label}</span>
                <span>{entry.meaning}</span>
              </li>
            ))}
          </ul>
          <p className="bs-prose">
            The captures behind a result are dated once on every card: the payee sweep read {SCAN_CAPTURES.sweepDate},
            the 7-day volume capture {SCAN_CAPTURES.volumeDate}, the provider detail {SCAN_CAPTURES.providerDate}.
            A field those captures do not carry reads <strong>not known</strong> or <strong>not measured</strong>,
            never <strong>0</strong>.
          </p>
        </section>
      ) : (
        <section className="bs-section" aria-labelledby="scan-results-heading">
          <div className="scan-results-head">
            <h2 id="scan-results-heading">
              {results.length === 0 ? "No matching entry" : results.length === 1 ? "1 matching entry" : `${results.length} matching entries`}
            </h2>
            <p className="scan-query">
              for <strong>{queryLabel}</strong> · ordered by match, not income
            </p>
          </div>
          {results.length === 0 ? (
            <div className="bs-callout">
              <p>
                <strong>Nothing in the captures we hold matches “{query}”.</strong> That is a coverage gap, not a
                statement that nothing exists. The searches we can answer are a host, a 0x… payee, a provider name,
                a price (<code>$0.002</code>) or <code>cheapest &lt;term&gt;</code>.
              </p>
              <p className="scan-window">
                checked against the payee sweep of {SCAN_CAPTURES.sweepDate}, the volume capture of{" "}
                {SCAN_CAPTURES.volumeDate} and the provider detail of {SCAN_CAPTURES.providerDate}.
              </p>
            </div>
          ) : (
            <ScanResultsList results={results} />
          )}
        </section>
      )}

      <p className="bs-callout">
        <strong>Search is a doorway, not a second ranking.</strong> A host or provider hit is a listing: it answered a
        payment challenge when we asked, and a listing does not mean anybody paid it. A payee hit carries the measured
        7-day figure and says so. A payee result opens a page that adds a live chain read beside the held figure, with its own block window.
      </p>
    </main>
  );
}

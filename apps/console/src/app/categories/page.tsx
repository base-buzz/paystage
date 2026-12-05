import type { Metadata } from "next";

import "../landing.css";

import {
  CATEGORY_RANKING,
  NO_IDENTIFIED_BUYER,
  NO_ROUTE,
  RANKED,
  buyerLabel,
  formatGuardedRatio,
  formatRatioParts,
  formatSampleSize,
  routeLabel,
} from "@/lib/category-ranking";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Public-record categories, ranked by how guarded their sources are",
  description:
    "R63's ranking of public-record source categories by sample size and guarded ratio, with the buyer persona and route named for each — and every category without an identified buyer labelled as such.",
  alternates: { canonical: "https://paystage.xyz/categories" },
  robots: { index: true, follow: true },
};

/**
 * `/categories` — the R63 category ranking (#702).
 *
 * The row asked for a ranking a build decision can be argued from, not a list of categories. So the page publishes the
 * four things that make the argument checkable per row — sample size, guarded ratio, buyer persona and route — and
 * keeps the buyer in the table even when there is none: `federal / other` renders `no identified buyer` rather than
 * disappearing.
 *
 * Every figure comes from `category-ranking.generated.json`, which is projected from the committed R63 transcription
 * by `scripts/gen-category-ranking.mjs`. Nothing here is typed: the ratios, the totals and the sample sizes all arrive
 * through `@/lib/category-ranking`, and the citation in the source block names the research markdown and the exact
 * table lines it was transcribed from.
 */
export default function CategoriesPage() {
  const { totals, source, nextCategory } = CATEGORY_RANKING;

  return (
    <main className="lp lp-shell">
      <div className="lp-wrap py-12">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ink/50">
          Research · {CATEGORY_RANKING.researchId} · category ranking
        </p>
        <h1 className="mt-3 text-3xl font-semibold text-ink sm:text-4xl">
          Public-record categories, ranked by what guards them
        </h1>
        <p className="mt-4 max-w-3xl text-base leading-relaxed text-ink/70">
          {formatSampleSize(totals.sourcesCounted)} across {totals.categories} categories, ranked by the share a machine
          may not read. The ranking is the inverse of the effort: the categories with the most guards are the ones with
          the most expensive path. Barrier is not value — a low guarded ratio is what makes a category reachable, not
          what makes it worth building.
        </p>

        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-3 text-sm text-ink/70">
          <div>
            <dt className="text-ink/50">Sample</dt>
            <dd className="font-medium text-ink">{formatSampleSize(totals.sourcesCounted)}</dd>
          </div>
          <div>
            <dt className="text-ink/50">Guarded overall</dt>
            <dd className="font-medium text-ink">
              {formatGuardedRatio(totals)} ({formatRatioParts(totals)})
            </dd>
          </div>
          <div>
            <dt className="text-ink/50">Categories</dt>
            <dd className="font-medium text-ink">{totals.categories}</dd>
          </div>
        </dl>

        <div className="mt-8 overflow-x-auto rounded-lg border border-ink/15">
          <table className="w-full border-collapse text-left text-sm">
            <caption className="sr-only">
              Public-record categories ranked by guarded ratio, with sample size, buyer persona and route
            </caption>
            <thead className="bg-ink/[0.04] text-xs uppercase tracking-wide text-ink/55">
              <tr>
                <th scope="col" className="px-3 py-3 font-medium">
                  Rank
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Category
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Sources counted
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Guarded ratio
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Buyer persona
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Route
                </th>
              </tr>
            </thead>
            <tbody>
              {RANKED.map((row) => {
                const buyer = buyerLabel(row);
                const missingBuyer = buyer === NO_IDENTIFIED_BUYER;
                const route = routeLabel(row);
                return (
                  <tr key={row.id} className="border-t border-ink/10 align-top">
                    <td className="px-3 py-3 text-ink/50">{row.rank}</td>
                    <td className="px-3 py-3 font-medium text-ink">
                      {row.label}
                      {row.measuredBusiness ? (
                        <span className="ml-2 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          measured business
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 text-ink/80">{formatSampleSize(row.sourcesCounted)}</td>
                    <td className="px-3 py-3 text-ink/80">
                      <span className="font-medium text-ink">{formatGuardedRatio(row)}</span>
                      <span className="ml-1 text-xs text-ink/50">({formatRatioParts(row)})</span>
                    </td>
                    <td className={`px-3 py-3 ${missingBuyer ? "italic text-ink/50" : "text-ink/80"}`}>
                      {buyer}
                      {missingBuyer ? (
                        <span className="mt-0.5 block text-[11px] not-italic text-ink/40">R63: {row.buyerStated}</span>
                      ) : null}
                    </td>
                    <td className={`px-3 py-3 ${row.route === null ? "italic text-ink/50" : "text-ink/80"}`}>{route}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          Guarded means the source did not answer a readable, robot-allowed, reuse-permitted request. Sample size is the
          number of sources probed in that category. A category with no identified buyer keeps its row and is labelled{" "}
          <strong className="font-medium text-ink/70">no identified buyer</strong>; it is not omitted. R63&apos;s table
          states whole-percent shares, so the integer numerator is the smallest count that reproduces the stated share at
          that precision, and the stated share stays beside the derived ratio in the artefact.
        </p>

        <section className="mt-10 grid gap-6 md:grid-cols-2">
          <div className="rounded-lg border border-ink/15 bg-ink/[0.02] p-5">
            <h2 className="text-lg font-semibold text-ink">Why a lower barrier is not automatically better</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">
              {RANKED.find((row) => row.measuredBusiness)?.measuredNote ??
                "R63 names the one category with a measured price, buyer and effort."}
            </p>
          </div>
          <div className="rounded-lg border border-ink/15 bg-ink/[0.02] p-5">
            <h2 className="text-lg font-semibold text-ink">Next category to research: {nextCategory.label}</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">{nextCategory.question}</p>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">{nextCategory.decidedBy}</p>
          </div>
        </section>

        <footer className="mt-10 border-t border-ink/10 pt-5 text-xs leading-relaxed text-ink/50">
          <p>
            Source: <strong className="font-medium text-ink/70">{CATEGORY_RANKING.researchId}</strong> —{" "}
            {CATEGORY_RANKING.title}, read {CATEGORY_RANKING.readAt}. Transcribed from{" "}
            <code className="break-all">{source.path}</code> lines {source.tableLines}, because R63 exists only as a
            research markdown and no machine-readable copy exists. The transcription is committed at{" "}
            <code>scripts/fixtures/category-ranking.source.json</code>; this page reads{" "}
            <code>apps/console/src/lib/category-ranking.generated.json</code>, which re-derives from it. The source
            table header is quoted in the artefact: <code className="break-words">{source.tableHeaderLine}</code>.
          </p>
          <p className="mt-2">
            R63&apos;s prose says {totals.statedSources} sources across {totals.statedCategories} categories; its table
            ranks {totals.categories} rows totalling {totals.sourcesCounted}. The gap is recorded rather than closed: no
            eighth row is invented.
          </p>
        </footer>
      </div>
    </main>
  );
}

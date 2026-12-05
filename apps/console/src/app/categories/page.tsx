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
import {
  BENCHMARK,
  COURT_LISTENER,
  DIFFERENTIAL,
  DOCUMENT_CAP_COST,
  LICENCE,
  ONE_PAGE_COST,
  PACER,
  PRICE,
  PRICE_HIGH_USD,
  PRICE_LOW_USD,
  READ_ON,
  RESEARCH_ID,
  ROWS,
  SOURCE_COSTS,
  UNIT,
  WAIVER_COST,
  cents,
  marginLabel,
  percent,
  usd,
} from "@/lib/courts-pricing";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Public-record categories, ranked by how guarded their sources are",
  description:
    "R63's ranking of public-record source categories by sample size and guarded ratio, with the buyer persona and route named for each — plus the courts band at 25 to 100 cents a document, its PACER source cost, its Docket Alarm benchmark and the margin at every price point.",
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
            <h2 className="text-lg font-semibold text-ink">R63&apos;s next category: {nextCategory.label}</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">{nextCategory.question}</p>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">{nextCategory.decidedBy}</p>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">
              R70 and R72 have since answered the price question, and the band above is #706. What remains open is the
              written redistribution answer, not another price survey.
            </p>
          </div>
        </section>

        <section id="courts" className="mt-12 scroll-mt-24 border-t border-ink/10 pt-10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ink/50">
            {RESEARCH_ID} · courts · per-document pricing
          </p>
          <h2 className="mt-3 text-2xl font-semibold text-ink sm:text-3xl">
            Courts: {cents(PRICE.lowCents)}–{cents(PRICE.highCents)} a document, against Docket Alarm&apos;s{" "}
            {usd(BENCHMARK.priceUsd)}
          </h2>
          <p className="mt-4 max-w-3xl text-base leading-relaxed text-ink/70">
            The buyer gets <strong className="font-medium text-ink">one document</strong>, delivered once: not one
            lookup, not a feed and not a subscription. The band is per document, and the source cost is PACER&apos;s
            per-page fee capped per document. {UNIT.statement}
          </p>

          <div className="mt-6 rounded-lg border border-ink/15 bg-ink/[0.02] p-5">
            <h3 className="text-lg font-semibold text-ink">The benchmark, named and measured the same way</h3>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">
              Docket Alarm charges <strong className="font-medium text-ink">{usd(BENCHMARK.priceUsd)} per document</strong>.
              This band is <strong className="font-medium text-ink">{usd(PRICE_LOW_USD)}–{usd(PRICE_HIGH_USD)} per document</strong>.
              The measure is the same on both sides — one document — so the differential is a subtraction:{" "}
              <strong className="font-medium text-ink">{usd(DIFFERENTIAL.cheaperLowUsd)}–{usd(DIFFERENTIAL.cheaperHighUsd)} cheaper</strong>,
              or <strong className="font-medium text-ink">{percent(DIFFERENTIAL.belowLowPercent, 0)}–{percent(DIFFERENTIAL.belowHighPercent, 0)} below</strong>{" "}
              Docket Alarm&apos;s price.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-ink/50">
              &ldquo;{BENCHMARK.quote}&rdquo; — {BENCHMARK.name},{" "}
              <a className="underline decoration-ink/20 underline-offset-2" href={BENCHMARK.url}>
                {BENCHMARK.url}
              </a>
              , read {BENCHMARK.readOn}. {BENCHMARK.qualifier}
            </p>
          </div>

          <h3 className="mt-10 text-lg font-semibold text-ink">What the source actually costs</h3>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/70">
            PACER is the source. It charges by the page, with a cap per document, and waives the fee while a
            quarter&apos;s charges stay low. CourtListener is the alternative, but it sells a subscription with a request
            cap, not a document, so it cannot be put in the per-document table as a number.
          </p>
          <div className="mt-4 overflow-x-auto rounded-lg border border-ink/15">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Source cost states for one court document</caption>
              <thead className="bg-ink/[0.04] text-xs uppercase tracking-wide text-ink/55">
                <tr>
                  <th scope="col" className="px-3 py-3 font-medium">source state</th>
                  <th scope="col" className="px-3 py-3 font-medium">source cost</th>
                  <th scope="col" className="px-3 py-3 font-medium">basis</th>
                </tr>
              </thead>
              <tbody>
                {SOURCE_COSTS.map((source) => (
                  <tr key={source.key} className="border-t border-ink/10 align-top">
                    <td className="px-3 py-3 font-medium text-ink">{source.label}</td>
                    <td className={`px-3 py-3 ${source.status === "verified" ? "text-ink/80" : "italic text-ink/50"}`}>
                      {source.status === "verified" && source.usd !== null ? usd(source.usd) : "unverified"}
                    </td>
                    <td className="px-3 py-3 text-ink/70">
                      {source.detail}
                      {source.key === "courtlistener-commercial" ? (
                        <span className="mt-1 block text-xs italic text-ink/45">
                          The API page says a commercial agreement exists and publishes no price for it.
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-ink/50">
            PACER: &ldquo;{PACER.perPageQuote}&rdquo; and &ldquo;{PACER.documentCapQuote}&rdquo; —{" "}
            <a className="underline decoration-ink/20 underline-offset-2" href={PACER.url}>
              {PACER.url}
            </a>
            , read {PACER.readOn}. Billing: &ldquo;{PACER.billingQuote}&rdquo; and &ldquo;{PACER.waiverQuote}&rdquo;. A
            lookup is separate: &ldquo;{PACER.searchQuote}&rdquo; — that is why this band prices one document and not a
            search.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-ink/50">
            {COURT_LISTENER.name}: &ldquo;{COURT_LISTENER.membershipQuote}&rdquo; ({COURT_LISTENER.membershipTable}) and
            &ldquo;{COURT_LISTENER.apiQuote}&rdquo; —{" "}
            <a className="underline decoration-ink/20 underline-offset-2" href={COURT_LISTENER.membershipUrl}>
              {COURT_LISTENER.membershipUrl}
            </a>{" "}
            and{" "}
            <a className="underline decoration-ink/20 underline-offset-2" href={COURT_LISTENER.apiUrl}>
              {COURT_LISTENER.apiUrl}
            </a>
            , read {READ_ON}. Their API page says only &ldquo;{COURT_LISTENER.commercial.quote}&rdquo; — with no
            published price, so the commercial per-document cost stays{" "}
            <strong className="font-medium text-ink/70">unverified</strong> and is not rendered as a number.
          </p>

          <h3 className="mt-10 text-lg font-semibold text-ink">The margin, per price point</h3>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink/70">
            Each cell is <strong className="font-medium text-ink">price minus cost</strong> at that source state, with the
            percentage of our price beside it. Negative margins are shown, not smoothed: at the document cap the band
            loses money, because PACER&apos;s cap is {usd(PACER.documentCapUsd)} and the ceiling here is {usd(PRICE_HIGH_USD)}.
          </p>
          <div className="mt-4 overflow-x-auto rounded-lg border border-ink/15">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Per-document price, source cost and gross margin for the courts band</caption>
              <thead className="bg-ink/[0.04] text-xs uppercase tracking-wide text-ink/55">
                <tr>
                  <th scope="col" className="px-3 py-3 font-medium">our price</th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    source at waiver ({WAIVER_COST.usd !== null ? usd(WAIVER_COST.usd) : "unverified"})
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">margin at waiver</th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    source at cap ({DOCUMENT_CAP_COST.usd !== null ? usd(DOCUMENT_CAP_COST.usd) : "unverified"})
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">margin at cap</th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    margin at one page ({ONE_PAGE_COST.usd !== null ? usd(ONE_PAGE_COST.usd) : "unverified"})
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">break-even pages</th>
                  <th scope="col" className="px-3 py-3 font-medium">buyer gets</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.cents} className="border-t border-ink/10 align-top">
                    <td className="px-3 py-3 font-medium text-ink">
                      {cents(row.cents)} <span className="text-xs font-normal text-ink/50">({usd(row.usd)})</span>
                    </td>
                    <td className="px-3 py-3 text-ink/70">{WAIVER_COST.usd !== null ? usd(WAIVER_COST.usd) : "unverified"}</td>
                    <td className="px-3 py-3 text-ink/80">{marginLabel(row.atWaiver)}</td>
                    <td className="px-3 py-3 text-ink/70">{DOCUMENT_CAP_COST.usd !== null ? usd(DOCUMENT_CAP_COST.usd) : "unverified"}</td>
                    <td className="px-3 py-3 text-ink/80">{marginLabel(row.atDocumentCap)}</td>
                    <td className="px-3 py-3 text-ink/80">{marginLabel(row.atOnePage)}</td>
                    <td className="px-3 py-3 text-ink/70">{row.breakEvenPages} pages</td>
                    <td className="px-3 py-3 text-ink/70">one document</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink/70">
            The band clears PACER at the waiver and at one page. It clears a paid document only while the document is
            shorter than the break-even, which is {ROWS.map((row) => `${row.breakEvenPages} pages at ${cents(row.cents)}`).join(", ")}.
            No page-count distribution is measured in this repo, so the
            share of real court documents that fit the band is <strong className="font-medium text-ink">unverified</strong>.
            That is the honest finding, not a missing footnote: a per-document margin cannot be quoted without the page
            count, and this page shows the count at which each price stops working.
          </p>

          <div className="mt-8 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-5">
            <h3 className="text-lg font-semibold text-ink">Before a record is sold: the right to redistribute is unverified</h3>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">
              The fee schedule&apos;s only redistribution sentence is a disqualifier for the free/exemption path:
              &ldquo;{LICENCE.quote}&rdquo;, and &ldquo;{LICENCE.exemptionQuote}&rdquo; —{" "}
              <a className="underline decoration-ink/20 underline-offset-2" href={LICENCE.url}>
                {LICENCE.url}
              </a>
              , read {LICENCE.readOn}.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-ink/70">
              It does not grant a paid account the right to resell what it retrieved. That permission is{" "}
              <strong className="font-medium text-ink">unverified</strong>: no clause grants it and no separate agreement
              has been read. No record is sold at this band until it is settled.
            </p>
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
          <p className="mt-2">
            The courts band above is #706. Its inputs and quotes are committed at{" "}
            <code>apps/console/src/lib/courts-pricing.json</code>; its research record is{" "}
            <code>docs/research/r706-courts-per-document.md</code>.
          </p>
        </footer>
      </div>
    </main>
  );
}

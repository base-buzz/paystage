import type { Metadata } from "next";
import Link from "next/link";
import "../landing.css";
import "./before-payload.css";
import {
  BEFORE_PAYLOAD,
  beforePayloadProblems,
  deriveBeforePayload,
  oneDecimalPercent,
  percentOf,
  twoDecimalPercent,
  wholePercent,
} from "@/lib/before-payload";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "x402 before Payload North America 2027 — a dated measurement",
  description:
    "A dated market and safety record published before x402 {payload} North America 2027 (February 8–9, 2027, San Francisco): x402stats' 30-day raw and organic volume beside our 7-day counted income and top-10 share, with sources, methods and no travel spend.",
  alternates: { canonical: "/before-payload" },
  robots: { index: true, follow: true },
};

const NUMBER = new Intl.NumberFormat("en-US");
const usdWhole = (value: number) => `$${NUMBER.format(value)}`;
const count = (value: number) => NUMBER.format(value);
const cents = (value: number) => `$${value.toFixed(2)}`;

const SOURCE_FILE_URL =
  "https://github.com/base-buzz/paystage/blob/main/apps/console/src/lib/before-payload.source.json";

/**
 * `/before-payload` (#1512) — the pre-event record for x402 {payload} North America 2027.
 *
 * The page types no figure. Both market readings are derived from `before-payload.source.json`, which carries
 * the 2026-12-16 x402stats snapshot fields and the verbatim 2026-12-16 `market-series.jsonl` row. The safety
 * figures come from the same committed record and are re-derived against `lists.generated.ts` and
 * `checked-sellers.generated.json` in the test. Every number carries its window, population, date and field
 * names so a reader can check it; the travel line is explicit and there is no countdown.
 */
export default function BeforePayloadPage() {
  const problems = beforePayloadProblems();
  if (problems.length > 0) {
    return (
      <main className="lp-wrap lp-prose before-payload-page">
        <p className="lp-eyebrow">BEFORE PAYLOAD NORTH AMERICA 2027</p>
        <h1>The record failed its guard.</h1>
        <p className="lp-lead">
          The committed source record does not pass its own checks, so this page is not publishing its figures.
        </p>
        <ul>
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      </main>
    );
  }

  const figures = deriveBeforePayload();
  const xs = figures.x402stats;
  const observatory = figures.observatory;
  const event = figures.event;
  const deny = figures.safety.denyListCoverage;
  const probe = figures.safety.checkedSellers;
  const organicShareLabel = wholePercent(xs.organicSharePercent);
  const organicShareExact = twoDecimalPercent(
    percentOf(BEFORE_PAYLOAD.x402stats.snapshot.organicVolumeUsd, BEFORE_PAYLOAD.x402stats.snapshot.volumeUsd),
  );
  const ourTop10Label = oneDecimalPercent(observatory.top10SharePercent);
  const x402Top10Label = oneDecimalPercent(xs.top10SharePercent);
  const denyCoverageLabel = oneDecimalPercent(deny.coveragePercent);
  const xsSnapshot = BEFORE_PAYLOAD.x402stats.snapshot;
  const row = BEFORE_PAYLOAD.observatory.row;
  const excluded = row.excludedProviders[0];

  return (
    <main className="lp-wrap lp-prose before-payload-page">
      <p className="lp-eyebrow">
        BEFORE x402 {"{PAYLOAD}"} NORTH AMERICA 2027 · MEASURED {figures.measuredOn}
      </p>
      <h1>The x402 market and its safety checks, dated before Payload North America 2027</h1>
      <p className="lp-lead">
        A dated record published on <time dateTime={figures.publishedOn}>{figures.publishedOn}</time>, before{" "}
        <a href={event.url} target="_blank" rel="noreferrer">
          {event.title}
        </a>{" "}
        ({event.dates}, {event.location}, hosted by the {event.host}). It quotes two independent market figures with
        their windows and methods, the safety findings that matter, and the sources a reader can check.
      </p>

      <aside className="before-payload-callout" data-no-travel-spend="true" aria-label="Attendance and travel">
        <p className="before-payload-callout-head">{figures.travel.headline}</p>
        <p>{figures.travel.statement}</p>
      </aside>

      <section className="before-payload-section" aria-labelledby="market-figures">
        <h2 id="market-figures">The two market figures</h2>
        <p>
          Two independent pipelines, measured on the same date (<time dateTime={figures.measuredOn}>{figures.measuredOn}</time>)
          over different windows and different populations. They are quoted side by side because one number invites the
          question and two answer it — and because they are not the same measure.
        </p>

        <article className="before-payload-card" data-figure="x402stats">
          <div className="before-payload-card-head">
            <h3>x402stats · 30-day window</h3>
            <p className="before-payload-card-date">
              Snapshot computed <time dateTime={xs.computedAt}>{xs.computedAt.replace("T", " ").replace(".070Z", "Z")}</time> ·
              read {BEFORE_PAYLOAD.x402stats.readAt.replace("T", " ").replace("Z", " UTC")}
            </p>
          </div>
          <dl className="before-payload-stats">
            <div>
              <dt>Raw volume · 30d</dt>
              <dd data-x402stats-raw={xs.rawUsd}>{usdWhole(xs.rawUsd)}</dd>
            </div>
            <div>
              <dt>Organic volume · 30d</dt>
              <dd data-x402stats-organic={xs.organicUsd}>{usdWhole(xs.organicUsd)}</dd>
            </div>
            <div>
              <dt>Organic share of raw</dt>
              <dd data-x402stats-organic-share={organicShareLabel}>{organicShareLabel}</dd>
            </div>
            <div>
              <dt>Organic sellers</dt>
              <dd data-x402stats-organic-sellers={xs.organicSellers}>
                {count(xs.organicSellers)} of {count(xs.sellers)}
              </dd>
            </div>
            <div>
              <dt>Median seller revenue · 30d</dt>
              <dd data-x402stats-median={xs.medianSellerRevenueUsd}>{cents(xs.medianSellerRevenueUsd)}</dd>
            </div>
            <div>
              <dt>Top-10 share · unfiltered</dt>
              <dd data-x402stats-top10={x402Top10Label}>{x402Top10Label}</dd>
            </div>
          </dl>
          <div className="before-payload-provenance">
            <p>
              <strong>Source:</strong>{" "}
              <a href={BEFORE_PAYLOAD.x402stats.sourceUrl} target="_blank" rel="noreferrer">
                {BEFORE_PAYLOAD.x402stats.sourceUrl}
              </a>{" "}
              (fields <code>snapshot.volumeUsd</code> = {xsSnapshot.volumeUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })},
              <code> snapshot.organicVolumeUsd</code> ={" "}
              {xsSnapshot.organicVolumeUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })},
              <code> snapshot.sellers</code>, <code>snapshot.organicSellers</code>,{" "}
              <code>snapshot.medianSellerRevenueUsd</code>, <code>snapshot.top10VolumeShare</code>). Whole dollars are the
              API&apos;s cents rounded; organic share is {usdWhole(xs.organicUsd)} ÷ {usdWhole(xs.rawUsd)} ={" "}
              {organicShareExact} ({organicShareLabel} rounded to a whole percent).
            </p>
            <p>
              <strong>Method:</strong> {BEFORE_PAYLOAD.x402stats.organicRule}. Methodology{" "}
              <a href={BEFORE_PAYLOAD.x402stats.methodologyUrl} target="_blank" rel="noreferrer">
                {BEFORE_PAYLOAD.x402stats.methodologyUrl}
              </a>{" "}
              (version <code>{BEFORE_PAYLOAD.x402stats.methodologyVersion}</code>). {BEFORE_PAYLOAD.x402stats.unitNote} The
              top-10 share is unfiltered and the ten wallets are unnamed in x402stats&apos; public data, so it cannot be
              read as ten identified sellers.
            </p>
            <p>
              <strong>Check it:</strong> the figures are the snapshot of{" "}
              <code>https://x402stats.io/api/stats</code> read at {BEFORE_PAYLOAD.x402stats.readAt}, with the exact fields
              stored in{" "}
              <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
                before-payload.source.json
              </a>
              .
            </p>
          </div>
        </article>

        <article className="before-payload-card" data-figure="observatory">
          <div className="before-payload-card-head">
            <h3>Our /lab observatory series · 7-day window</h3>
            <p className="before-payload-card-date">
              Capture <time dateTime={observatory.at}>{observatory.at}</time> · {observatory.window}
            </p>
          </div>
          <dl className="before-payload-stats">
            <div>
              <dt>Counted income · 7d</dt>
              <dd data-observatory-income={observatory.incomeCountedUsd}>{usdWhole(observatory.incomeCountedUsd)}</dd>
            </div>
            <div>
              <dt>Providers · 7d</dt>
              <dd data-observatory-providers={observatory.providers}>{count(observatory.providers)}</dd>
            </div>
            <div>
              <dt>Top-10 share · counted income</dt>
              <dd data-observatory-top10={ourTop10Label}>{ourTop10Label}</dd>
            </div>
          </dl>
          <div className="before-payload-provenance">
            <p>
              <strong>Source:</strong>{" "}
              <a href={observatory.sourceUrl} target="_blank" rel="noreferrer">
                {observatory.sourceUrl}
              </a>
              , the <code>at: {observatory.at}</code> row of <code>{BEFORE_PAYLOAD.observatory.sourceFile}</code>, reproduced
              verbatim in{" "}
              <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
                before-payload.source.json
              </a>{" "}
              (fields <code>providers</code> = {count(row.providers)}, <code>income7dCounted</code> ={" "}
              {usdWhole(row.income7dCounted)}, <code>concentration.top10Share</code> = {row.concentration.top10Share} →{" "}
              {ourTop10Label}).
              {typeof row.coverage?.totalUsd === "number" ? (
                <>
                  {" "}The row&apos;s coverage total is $
                  {row.coverage.totalUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}, printed here in whole
                  dollars.
                </>
              ) : null}
            </p>
            <p>
              <strong>Method:</strong> logicnodes&apos; observatory reports USDC received by provider payout addresses on
              Base over 7 days; this is the source&apos;s own <code>income7dCounted</code> definition, with{" "}
              {excluded ? (
                <>
                  the named outlier <code>{excluded.host}</code> ({usdWhole(excluded.income7dUsd)}) excluded from the
                  counted total by the outlier rule
                </>
              ) : (
                "its named outlier excluded from the counted total"
              )}
              . The naive total is {usdWhole(observatory.naiveUsd)}; the counted figure is {usdWhole(row.income7dCounted)}.
              Income is per payout address with shared addresses excluded, and the row&apos;s own definitions label its
              transfer count <code>{observatory.transferReproductionLabel ?? "source-reported"}</code> and{" "}
              <em>not an x402 call count</em>. Our population counts provider hostnames, not the seller wallets x402stats
              counts.
            </p>
            <p>
              <strong>Check it:</strong> the row&apos;s fields and the JSON source are in{" "}
              <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
                before-payload.source.json
              </a>
              ; the same series and method are on <Link href="/lab">/lab</Link>.
            </p>
          </div>
        </article>

        <p className="before-payload-warning" data-concentration-denominators="true">
          <strong>Two percentages, two measures.</strong> Our {ourTop10Label} is the top-10 share of counted income over 7
          days across {count(observatory.providers)} providers; x402stats&apos; {x402Top10Label} is the top-10 share of
          unfiltered 30-day reported volume across {count(xs.sellers)} seller wallets. They are not a trend and must not be
          read as the same measure.
        </p>
      </section>

      <section className="before-payload-section" aria-labelledby="safety-findings">
        <h2 id="safety-findings">What we found about safety</h2>
        <ul className="before-payload-findings">
          <li>
            <strong>Deny lists are a floor, not a clean bill of health.</strong> On the{" "}
            <time dateTime={deny.catalogueSnapshot}>{deny.catalogueSnapshot}</time> supply catalogue snapshot, the shipped
            lists held <strong>{count(deny.uniqueAddresses)} unique addresses</strong> across {deny.lists} lists against{" "}
            <strong>{count(deny.cataloguePayees)} distinct payees</strong> — <strong>{denyCoverageLabel}</strong> coverage. A
            zero-flagged result means only that no payee matched those addresses. See{" "}
            <Link href="/lists">/lists</Link> (coverage from <code>{deny.sourceFile}</code>, generated{" "}
            <time dateTime={deny.generatedAt}>{deny.generatedAt}</time>).
          </li>
          <li>
            <strong>A 402 is a quote, not a promise.</strong> On <time dateTime={probe.verifiedOn}>{probe.verifiedOn}</time>,
            a read-only probe of the <strong>{count(probe.topEntries)} highest-call endpoints</strong> in the Bazaar
            catalogue found <strong>{probe.correct402} returned a correct 402</strong>, {probe.no402} returned no 402 and{" "}
            {probe.error} errored; {probe.priceMatched} of {probe.priceCompared} advertised-versus-challenged price
            comparisons matched. A correct challenge says the endpoint quoted a price and a payee — it does not prove the
            service works or is honest. See{" "}
            <Link href="/lists#checked-sellers-heading">/lists#checked-sellers-heading</Link> (record in{" "}
            <code>{probe.sourceFile}</code>).
          </li>
          <li>
            <strong>The checkable unit is the payment before it signs.</strong> PayStage&apos;s preflight evaluates every
            402 accept against policy — network, asset, amount, timeout, payee shape and known-drainer checks — before a
            buyer signs anything, and returns the rule that fired. The vocabulary and endpoints are in{" "}
            <Link href="/docs">/docs</Link>.
          </li>
        </ul>
      </section>

      <section className="before-payload-section" aria-labelledby="sources-and-dates">
        <h2 id="sources-and-dates">Sources and dates</h2>
        <table className="before-payload-sources">
          <thead>
            <tr>
              <th>What it backs</th>
              <th>Source</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>x402stats raw and organic volume, sellers, median and unfiltered top-10 share</td>
              <td>
                <a href={BEFORE_PAYLOAD.x402stats.sourceUrl} target="_blank" rel="noreferrer">
                  x402stats.io/api/stats
                </a>{" "}
                ·{" "}
                <a href={BEFORE_PAYLOAD.x402stats.methodologyUrl} target="_blank" rel="noreferrer">
                  methodology
                </a>
              </td>
              <td>
                <time dateTime={figures.measuredOn}>{figures.measuredOn}</time>
              </td>
            </tr>
            <tr>
              <td>Our 7-day counted income, providers and top-10 share</td>
              <td>
                <a href={observatory.sourceUrl} target="_blank" rel="noreferrer">
                  logicnodes.io/v1/observatory/providers
                </a>{" "}
                · row <code>{observatory.at}</code> in <code>{BEFORE_PAYLOAD.observatory.sourceFile}</code>
              </td>
              <td>
                <time dateTime={observatory.at}>{observatory.at}</time>
              </td>
            </tr>
            <tr>
              <td>Deny-list coverage</td>
              <td>
                <Link href="/lists">paystage.xyz/lists</Link> · <code>{deny.sourceFile}</code>
              </td>
              <td>
                <time dateTime={deny.catalogueSnapshot}>{deny.catalogueSnapshot}</time>
              </td>
            </tr>
            <tr>
              <td>Top-100 endpoint liveness and price probe</td>
              <td>
                <Link href="/lists#checked-sellers-heading">paystage.xyz/lists#checked-sellers-heading</Link> ·{" "}
                <code>{probe.sourceFile}</code>
              </td>
              <td>
                <time dateTime={probe.verifiedOn}>{probe.verifiedOn}</time>
              </td>
            </tr>
            <tr>
              <td>The event this record precedes</td>
              <td>
                <a href={event.url} target="_blank" rel="noreferrer">
                  events.linuxfoundation.org/x402-payload-north-america
                </a>
              </td>
              <td>
                <time dateTime={event.startDate}>{event.dates}</time>
              </td>
            </tr>
          </tbody>
        </table>
        <p className="before-payload-note">
          x402 is early: a level on a date is a fact about that date, not a verdict. This page is not an attendance
          announcement and not a prediction; it is the dated record we would point a speaker or attendee to, published
          before the event. The exact bytes behind every figure are in{" "}
          <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
            before-payload.source.json
          </a>
          .
        </p>
      </section>

      <p className="lp-prose-back">
        <Link href="/">← PayStage</Link> · <Link href="/lab">Lab</Link> · <Link href="/lists">Deny lists</Link> ·{" "}
        <Link href="/state-of-x402">State of x402</Link>
      </p>
    </main>
  );
}

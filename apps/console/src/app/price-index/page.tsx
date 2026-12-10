import type { Metadata } from "next";
import Link from "next/link";

import observatory from "@/lib/market-observatory.generated.json";
import { PROVIDER_RESOURCES, PROVIDER_VERIFICATION, linkedProviders, priceLabel, underCentPercent, usdLabel } from "@/lib/provider-resources";
import { PAGE_PATH_LIVENESS, coverageSentence, namedPublisher, withheldPagePrices, withheldPriceLabel } from "@/lib/page-path-liveness";
import {
  PROVIDER_PATHS,
  challengePriceLabel,
  challengePriceRows,
  challengePriceSentence,
  disagreementLabel,
  disagreementRows,
  hostsWithoutChallenge,
  pagePriceLabel,
  providerPathsSentence,
} from "@/lib/provider-paths";
import { formatPrice } from "@/lib/price-label";
import {
  PRICE_HIGHLIGHT_RECORD,
  cheapestLabel,
  passCapCeilings,
  sourceDate,
  threeCheapest,
} from "@/lib/price-highlights";
import {
  ASSUMPTION_STATUS,
  OKLAHOMA_UNVERIFIED_ELSEWHERE,
  PILOT,
  PROVENANCE_ROWS,
  TWO_MEASUREMENTS,
  UNVERIFIED_ELSEWHERE,
  UNVERIFIED_ELSEWHERE_BASIS,
} from "@/lib/hit-rate-provenance";
import { productClass } from "@/lib/product-names";
import { coverageSentence as pricedCoverageSentence, pricedHosts, visitStateSentence } from "@/lib/priced-hosts";
import {
  LISTINGS_FRESHNESS,
  priceDateLabel,
  priceDateSentence,
  seriesPriceDateSentence,
  stalenessCounterSentence,
} from "@/lib/observatory-freshness";
import { PricedHostsTable } from "@/components/PricedHostsTable";
import { TailPopulationsPanel } from "@/components/TailPopulationsPanel";
import {
  UNVISITED_POPULATION,
  UNVISITED_PROBE,
  coverageNumbers,
  reachableToday,
  unvisitedCoverageSentence,
} from "@/lib/unvisited-probe";

/** #724: every figure in the unclaimed block is the escheated-property class, not a cheque list. */
const ESCHEATED = productClass("escheated-property");

/**
 * **The route lives at `/price-index` and `/index` 301s to it, because a folder named `index` breaks the App Router.**
 *
 * `app/index/page.tsx` builds and then fails at *runtime* with Next's `Expected clientReferenceManifest to be defined` — twice, with `force-static` and with
 * `force-dynamic` — so it is the route name, not the render mode. The redirect keeps every advertised URL working while the page lives at a name the router can
 * serve; a page that 500s is not a page, whatever it is called.
 */
export const dynamic = "force-dynamic";

/**
 * **The x402 price index** (#640, the fifth property — `docs/specs/x402-price-index.md`).
 *
 * What this page can say today, and what it cannot, stated in the page rather than discovered by a reader:
 *
 *  - **it can** publish the market's aggregate series — providers, settlements, attributed income, concentration — from the daily capture, with its capture count;
 *  - **it cannot yet** publish a *time series* of per-category percentiles, because the daily capture records totals and a concentration share, not percentiles
 *    (the observatory snapshot says so in its own `median.reason`). Per-category median and p90 exist only for the current snapshot.
 *
 * The honest version of a price index on day two is therefore: the aggregate series over time, the percentile shape for now, and a caption that separates them.
 */

export const metadata: Metadata = {
  title: "The x402 price index — what a call costs, and how that is moving",
  description:
    "Median and p90 call price by category, and the market's daily series: providers, attributed settlements and concentration. Every figure states its window and its population.",
  alternates: { canonical: "https://paystage.xyz/index" },
};

interface Capture {
  at: string;
  providers: number | null;
  withTransfer: number | null;
  incomeCountedUsd: number | null;
  incomeNaiveUsd: number | null;
  excluded: { host: string }[];
  /** Percentiles of the cheapest advertised call, captured daily since 2026-12-01 (#642). Null on captures that predate the field. */
  prices: { pricedSellers: number | null; p50Usd: number | null; p90Usd: number | null } | null;
}

const captures: Capture[] = (observatory as { history?: Capture[] }).history ?? [];

/**
 * Income in whole dollars, chain-first (#944). The measure is USDC transfers to payout addresses
 * across every network the observatory captures, so the label names that scope instead of a chain.
 */
const money = (value: number | null | undefined) =>
  value === null || value === undefined
    ? "—"
    : formatPrice({ amountUsd: value, digits: 0, group: true, asset: "USDC", chain: "all networks" });

const number = (value: number | null | undefined) => (value === null || value === undefined ? "—" : value.toLocaleString("en-US"));

export default function PriceIndexPage() {
  const row = (id: string) => PROVENANCE_ROWS.find((candidate) => candidate.id === id);
  const wisconsin = row("wi-hit-rate");
  const recall = row("ok-recall");
  const precision = row("ok-precision");
  const latest = captures.at(-1) ?? null;
  const earliest = captures[0] ?? null;
  const windowDays = (observatory as { window?: { days?: number } }).window?.days ?? 7;
  const pricesSentence = priceDateSentence();
  const incomeProvenance = (observatory as { income?: { provenance?: string | null } }).income?.provenance ?? null;

  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight text-ink">The x402 price index</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        What a call costs on x402, measured from the settlements we can attribute — and the daily series behind it. This is the fifth property: the number is free and
        the history is the asset, because a snapshot can be recomputed by anyone and **the past cannot**.
      </p>

      <p className="mt-4 text-sm leading-relaxed text-ink/70">
        <Link href="/price-index/advertised" className="text-deep hover:underline">
          Browse the advertised accepts[] blocks →
        </Link>{" "}
        — the undiscounted price each seller publishes in its own 402, parsed from real challenges and dated per row.
      </p>

      {/*
        #958: the two figures the row asks for, both derived at build time. The pass cap is the ceilings a Vouch
        pass carries — a pass is a rendering of a signed mandate, so these are the mandate's `per_payment` and
        `window_amount` — read from the committed demo pass archive. The three cheapest calls are the selector
        behind `/.well-known/x402` (#956), sorted ascending with a host tie-break, and formatted by #944's
        formatter so the chain and asset precede the `$`. Every figure names its source artefact and its date.
      */}
      <section className="mt-12" aria-labelledby="pass-and-cheapest">
        <h2 id="pass-and-cheapest" className="text-xl font-bold tracking-tight text-ink">
          The pass cap, and what the three cheapest calls cost
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          These two numbers answer different questions, and neither is typed on this page. <strong>The pass cap</strong> is what a Vouch pass
          may spend: a pass is a rendering of a signed mandate, so its ceilings are the mandate&apos;s
          per-payment and per-window limits. <strong>The three cheapest calls</strong> are what that cap buys from the open x402 market.
        </p>

        <div className="mt-6 rounded-lg border border-ink/10 p-4" data-pass-cap data-pass-cap-source={PRICE_HIGHLIGHT_RECORD.sources.passCap.file} data-pass-cap-date={PRICE_HIGHLIGHT_RECORD.sources.passCap.committedOn}>
          <h3 className="text-base font-semibold text-ink">The pass cap</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink/70">
            The ceilings on the committed demo Vouch pass <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">{PRICE_HIGHLIGHT_RECORD.passCap.pass.serial}</code>,
            denominated in <strong>{PRICE_HIGHLIGHT_RECORD.passCap.unit}</strong> — the mandate&apos;s amounts are whole units of the payment asset. Read from{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">{PRICE_HIGHLIGHT_RECORD.sources.passCap.file}</code> (the archive&apos;s own{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">pass.json</code>, checked against its SHA-1 manifest), last changed{" "}
            <strong>{sourceDate(PRICE_HIGHLIGHT_RECORD.sources.passCap.committedOn)}</strong>. The meaning of the fields is fixed in{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">packages/mandate/src/types.ts</code>: <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">scope.per_payment</code> is the
            ceiling for one payment, inclusive, and <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">scope.window_amount</code> is the ceiling for the sum of settled
            payments inside the window. This is the committed demo pass, not a record read from the running mandate service: the repository carries no
            snapshot of that store, so the page does not claim one. The store&apos;s own per-pass fields
            (<code className="rounded bg-ink/5 px-1 py-0.5 text-xs">vouchguard_passes.max_per_call_usdc</code> and <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">max_per_day_usdc</code>) are what an
            owner sets when issuing a pass; they are not reproduced here without a committed snapshot.
          </p>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            {passCapCeilings().map((ceiling) => (
              <div key={ceiling.id} className="rounded-md border border-ink/10 p-3" data-pass-cap-ceiling={ceiling.id}>
                <dt className="text-xs font-medium uppercase tracking-wide text-ink/50">{ceiling.label}</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums text-ink" data-pass-cap-amount={ceiling.amount}>
                  {ceiling.amountText} {PRICE_HIGHLIGHT_RECORD.passCap.unit}
                  {ceiling.window ? <span className="text-sm font-normal text-ink/60"> {ceiling.window}</span> : null}
                </dd>
                <dd className="mt-1 text-xs leading-relaxed text-ink/60">{ceiling.rule}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="mt-6 rounded-lg border border-ink/10 p-4" data-cheapest data-cheapest-price-date={PRICE_HIGHLIGHT_RECORD.sources.prices.detailReadOn ?? ""} data-cheapest-paypair-date={PRICE_HIGHLIGHT_RECORD.sources.payPairs.generatedAt ?? ""}>
          <h3 className="text-base font-semibold text-ink">The three cheapest endpoints</h3>
          <p className="mt-1 text-sm leading-relaxed text-ink/70">
            Ascending by the price the seller quotes in its own 402, with ties broken by host so the order is deterministic. A row appears only
            when both committed artefacts describe it: the quote from{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">{PRICE_HIGHLIGHT_RECORD.sources.prices.file}</code> (price read{" "}
            <strong>{sourceDate(PRICE_HIGHLIGHT_RECORD.sources.prices.detailReadOn)}</strong>), the chain and asset from{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">{PRICE_HIGHLIGHT_RECORD.sources.payPairs.file}</code> (captured{" "}
            <strong>{sourceDate(PRICE_HIGHLIGHT_RECORD.sources.payPairs.generatedAt)}</strong>). The same derivation produces the seller list at{" "}
            <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">/.well-known/x402</code>; there is no second selector.
          </p>
          <ol className="mt-3 space-y-2 text-sm" data-cheapest-count={threeCheapest().length}>
            {threeCheapest().map((endpoint) => (
              <li key={endpoint.host} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-ink/10 pt-2" data-cheapest-host={endpoint.host}>
                <span className="w-4 tabular-nums text-ink/40">{endpoint.rank}.</span>
                <span className="font-medium break-all text-ink">{endpoint.host}</span>
                <span className="tabular-nums text-ink" data-cheapest-price={cheapestLabel(endpoint)}>{cheapestLabel(endpoint)}</span>
                <span className="text-xs text-ink/50">price read {sourceDate(endpoint.priceAsOf)}</span>
                {endpoint.url ? (
                  <a className="text-xs text-deep hover:underline" href={endpoint.url} rel="noopener noreferrer">
                    {endpoint.method ?? "GET"} {endpoint.path ?? endpoint.url}
                  </a>
                ) : null}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-ink/50">
            These are three sellers&apos; cheapest priced endpoints, not the market&apos;s cheapest claim: the same population the price index counts is the one
            selected here, and a seller absent from either artefact is excluded rather than given an inferred chain or asset.
          </p>
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">The series</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          Captured daily from the observatory&apos;s {windowDays}-day window. <strong>{captures.length} capture{captures.length === 1 ? "" : "s"}</strong> so far
          {earliest && latest ? `, ${earliest.at} to ${latest.at}` : ""}
          {captures.length < 7 ? ` — the window is comparable after seven, so treat today's rows as a baseline rather than a trend.` : "."}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">capture</th>
                <th className="py-2 pr-4 font-normal">sellers</th>
                <th className="py-2 pr-4 font-normal">with a settlement</th>
                <th className="py-2 pr-4 font-normal">attributed income</th>
                <th className="py-2 pr-4 font-normal" title="median cheapest advertised call across the priced sellers, dated by the capture it was read in">
                  median call (priced hosts)
                </th>
                <th className="py-2 pr-4 font-normal" title="p90 cheapest advertised call across the priced sellers, dated by the capture it was read in">
                  p90 call (priced hosts)
                </th>
                <th className="py-2 font-normal">naive total</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {captures.map((capture) => (
                <tr key={capture.at} className="border-t border-ink/10">
                  <td className="py-2 pr-4">{capture.at}</td>
                  <td className="py-2 pr-4 tabular-nums">{number(capture.providers)}</td>
                  <td className="py-2 pr-4 tabular-nums">{number(capture.withTransfer)}</td>
                  <td className="py-2 pr-4 tabular-nums" data-price={money(capture.incomeCountedUsd)}>{money(capture.incomeCountedUsd)}</td>
                  <td
                    className="py-2 pr-4 tabular-nums"
                    data-price={
                      capture.prices?.p50Usd === null || capture.prices?.p50Usd === undefined
                        ? undefined
                        : formatPrice({ amountText: String(capture.prices.p50Usd), aggregate: "cheapest advertised call, all networks" })
                    }
                  >
                    {capture.prices?.p50Usd === null || capture.prices?.p50Usd === undefined ? (
                      "not captured"
                    ) : (
                      <>
                        {formatPrice({ amountText: String(capture.prices.p50Usd), aggregate: "cheapest advertised call, all networks" })}
                        <span className="block text-xs font-normal text-ink/40">{priceDateLabel(capture.at)}</span>
                      </>
                    )}
                  </td>
                  <td
                    className="py-2 pr-4 tabular-nums"
                    data-price={
                      capture.prices?.p90Usd === null || capture.prices?.p90Usd === undefined
                        ? undefined
                        : formatPrice({ amountText: String(capture.prices.p90Usd), aggregate: "cheapest advertised call, all networks" })
                    }
                  >
                    {capture.prices?.p90Usd === null || capture.prices?.p90Usd === undefined ? (
                      "not captured"
                    ) : (
                      <>
                        {formatPrice({ amountText: String(capture.prices.p90Usd), aggregate: "cheapest advertised call, all networks" })}
                        <span className="block text-xs font-normal text-ink/40">{priceDateLabel(capture.at)}</span>
                      </>
                    )}
                  </td>
                  <td className="py-2 tabular-nums opacity-70" data-price={money(capture.incomeNaiveUsd)}>{money(capture.incomeNaiveUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/70" data-series-price-date>
          <strong>{seriesPriceDateSentence()}</strong>
        </p>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          <strong>The median and p90 columns</strong> are the percentiles of the **cheapest advertised call per seller**, over the priced sellers in each capture —
          **never an average**, because one operator holds 15% of all transfers and would pull it far above the median of the same hosts — so the median is the figure shown
          and no average is published here. A capture that predates the field reads{" "}
          <em>not captured</em> rather than showing a number it did not measure.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50">
          <strong>Population:</strong> the observatory&apos;s sellers, not our probe&apos;s. <strong>Income is 7-day</strong> USDC transfers to payout addresses, counted
          where a single operator does not distort the total — the excluded host is shown as excluded, never silently dropped. It is not a count of calls and not a
          count of people.
        </p>
        {/*
          #810: the series publishes attributed income, so the population it includes belongs beside it. The
          sentence is derived from the committed artefact, and names the exclusion count rather than leaving a
          reader to assume the total is every host.
        */}
        {incomeProvenance ? (
          <p className="mt-2 text-xs leading-relaxed text-ink/60" data-income-provenance>
            <strong>Income provenance.</strong> {incomeProvenance}
          </p>
        ) : null}
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">The price, and the path it belongs to</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          A price with no resource is a number a reader cannot check. The observatory publishes each provider&apos;s{" "}
          <em>endpoint count</em> and its <em>cheapest call</em>, but not the path — so the price cannot be re-derived or
          clicked through to the thing it prices. This record adds it: <strong>{number(PROVIDER_RESOURCES.population.withPricedPath)}</strong>{" "}
          observatory providers whose own per-provider detail carried a priced endpoint, each with the exact resource URL,
          method and quoted amount. Each quoted price was read from that provider&apos;s own detail on{" "}
          {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"} — the price&apos;s field date — while the provider
          list it was joined to was captured on {PROVIDER_RESOURCES.source.capturedOn ?? "an unrecorded date"}. The
          capture date is not the price&apos;s date.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          Across those {number(PROVIDER_RESOURCES.distribution.pricedSellers)} priced hosts the <strong>median cheapest call is{" "}
          {usdLabel(PROVIDER_RESOURCES.distribution.p50Usd)}</strong>, p90 is <strong>{usdLabel(PROVIDER_RESOURCES.distribution.p90Usd)}</strong>,
          quoted on {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"}, and{" "}
          <strong>{underCentPercent()}</strong> are under a cent ({number(PROVIDER_RESOURCES.distribution.underCent)} of{" "}
          {number(PROVIDER_RESOURCES.distribution.pricedSellers)}), from {usdLabel(PROVIDER_RESOURCES.distribution.minUsd)} to{" "}
          {usdLabel(PROVIDER_RESOURCES.distribution.maxUsd)}. The percentiles are
          nearest-rank over quoted prices, so each is a price a seller actually asks, never an interpolation between two
          quotes. {number(PROVIDER_RESOURCES.population.unresolved)} providers could not be given a path — their detail
          answered a 404 or published no priced endpoint — and are counted in the record as unresolved rather than dropped.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-2 text-left text-xs text-ink/50">
              The twelve sellers with the most recorded 7-day transfers, from the same record. Every price links to the
              resource path it quotes, and each was quoted on {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"}.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">seller</th>
                <th className="py-2 pr-4 font-normal">cheapest call</th>
                <th className="py-2 pr-4 font-normal">priced resource</th>
                <th className="py-2 font-normal">method</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {linkedProviders().map((provider) => (
                <tr key={provider.host} className="border-t border-ink/10">
                  <td className="py-2 pr-4">{provider.host}</td>
                  <td className="py-2 pr-4 tabular-nums" data-price={priceLabel(provider)}>
                    {priceLabel(provider)}
                  </td>
                  <td className="py-2 pr-4 break-all">
                    <a className="text-deep hover:underline" href={provider.url} rel="noopener noreferrer">
                      {provider.path}
                    </a>
                    {provider.tiedPathCount > 1 ? <span className="text-ink/40"> (+{provider.tiedPathCount - 1} at this price)</span> : null}
                  </td>
                  <td className="py-2">{provider.method}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          <strong>The full record is downloadable:</strong>{" "}
          <a className="text-deep hover:underline" href="/api/provider-resources">
            /api/provider-resources
          </a>{" "}
          carries every provider row and the unresolved list, so a reader can re-derive the distribution above and call any
          path themselves. On {PROVIDER_VERIFICATION.checkedOn}, {PROVIDER_VERIFICATION.matched} of{" "}
          {PROVIDER_VERIFICATION.checked} sampled paths were re-fetched and quoted the recorded amount; that check is separate
          from CI because the endpoints belong to other people.
        </p>
      </section>

      <TailPopulationsPanel />

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">The unclaimed hit rate, and the file and date behind every figure</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The pilot starts in <strong>{PILOT.state}</strong>, which is the first and so far only state in the pilot:{" "}
          {PILOT.why} That makes it a measurement, not a template — and every figure below names the state it was
          measured in, the file it came from and the date it was read.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-2 text-left text-xs text-ink/50">
              Each row is one figure with its own state, file and date. The percentages are computed from their own
              numerator and denominator, never typed here.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">figure</th>
                <th className="py-2 pr-4 font-normal">value · source file · date read</th>
                <th className="py-2 font-normal">state</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {PROVENANCE_ROWS.map((row) => (
                <tr key={row.id} className="border-t border-ink/10">
                  <td className="py-2 pr-4">{row.figure}</td>
                  <td className="py-2 pr-4">
                    <strong className="tabular-nums">{row.valueDisplay}</strong> · {row.file} · read {row.dateRead}
                  </td>
                  <td className="py-2">{row.state}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-ink/70">
          <strong>{UNVERIFIED_ELSEWHERE}.</strong> {UNVERIFIED_ELSEWHERE_BASIS} The Oklahoma figures carry the same
          discipline: <strong>{OKLAHOMA_UNVERIFIED_ELSEWHERE}.</strong>
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">{TWO_MEASUREMENTS}</p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          <strong>Which class every figure here is.</strong> Both rows are <strong>{ESCHEATED.name}</strong> — the state-held
          list sold as {ESCHEATED.soldAs} — where the file lists owners and amounts. They are not an{" "}
          <strong>uncashed cheques</strong> list, which names the payees of cheques a county issued but nobody cashed, and
          not a <strong>name lookup</strong> index, which carries no amounts. The three names and their definitions are on{" "}
          <Link href="/history">the history page</Link>.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50">
          <strong>The rate is one state&rsquo;s, and the denominators differ.</strong> Wisconsin&rsquo;s share divides{" "}
          {number(wisconsin?.numerator)} owners by an approximate population of {number(wisconsin?.denominator)}, a
          denominator that was not verified when the file was read. Oklahoma&rsquo;s recall divides{" "}
          {number(recall?.numerator)} matches by the {number(recall?.denominator)} names screened; its precision divides{" "}
          {number(precision?.numerator)} plausible matches by the {number(precision?.denominator)} matches sampled.{" "}
          {ASSUMPTION_STATUS} A second state&rsquo;s file would be the next observation, and R82 found none published — so
          no figure here is presented as national.
        </p>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">A page price only counts while its path answers</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          A page can list a path that has moved, and a host can disappear while its page is still in a
          directory. Those are different faults, so the page-derived sample ({PAGE_PATH_LIVENESS.population.sampled}{" "}
          pages) is classified into three states: <strong>answered</strong> (the path answered),{" "}
          <strong>stale path</strong> (the host answered, the path 404s) and <strong>dead host</strong> (nothing
          answered). {coverageSentence()} Only the rows whose path answered are prices; the other two are never averaged in.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-provider-paths>
          {providerPathsSentence()}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          {namedPublisher() ? (
            <>
              The stale-path cluster belongs to one publisher, <strong>{namedPublisher()?.publisher}</strong> (
              {namedPublisher()?.stalePathCount} listed paths that 404 while the host answers). The same publisher&apos;s
              pages also say{" "}
              <strong>
                {formatPrice({
                  amountText: String(namedPublisher()?.pageChallengeDisagreement?.pageUsd ?? ""),
                  aggregate: "publisher page price, chain not recorded",
                })}
              </strong>{" "}
              against a{" "}
              <strong>
                {formatPrice({
                  amountText: String(namedPublisher()?.pageChallengeDisagreement?.challengeUsd ?? ""),
                  aggregate: "publisher 402 price, chain not recorded",
                })}
              </strong>{" "}
              challenge (R130) — the
              challenge is the authority, and the disagreement is named rather than averaged into one “wrong” rate.
            </>
          ) : (
            "No publisher carries more than one stale path in this sample."
          )}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-2 text-left text-xs text-ink/50">
              Every withheld page price, with its cause. A stale path is a page defect; a dead host is an
              availability finding.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">host</th>
                <th className="py-2 pr-4 font-normal">page price</th>
                <th className="py-2 pr-4 font-normal">state</th>
                <th className="py-2 font-normal">why withheld</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {withheldPagePrices().map((row) => (
                <tr key={row.url} className="border-t border-ink/10">
                  <td className="py-2 pr-4 break-all">{row.host}</td>
                  <td className="py-2 pr-4 tabular-nums" data-price={withheldPriceLabel(row)}>
                    {withheldPriceLabel(row)}
                  </td>
                  <td className="py-2 pr-4">{row.stateLabel}</td>
                  <td className="py-2">{row.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          The record also keeps what R133 published beside the correction the raw probe bytes force: R133
          reported 3 stale and 3 dead from a six-row table, but its seventh 404 is a fourth stale path and
          the unreachable path is a fourth dead host. Counts are derived from the committed probes, never
          typed on this page.
        </p>
      </section>

      <section className="mt-12" data-challenge-price-section>
        <h2 className="text-xl font-bold tracking-tight text-ink">The price is the 402, not the page</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-challenge-price-sentence>
          {challengePriceSentence()}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          Each figure in the <strong>402 price</strong> column below was decoded from the challenge that path
          actually returned — the response body, or the base64 <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">PAYMENT-REQUIRED</code>{" "}
          header — with the method the provider page lists, and dated by the same fetch. The page&apos;s dollar
          figure sits beside it as an <strong>aid only</strong>: where the two disagree the row is flagged, and
          the page&apos;s number is never promoted into the price.
        </p>
        {disagreementRows().length > 0 ? (
          <p className="mt-3 rounded border border-amber-500/50 bg-amber-500/10 p-3 text-sm leading-relaxed text-ink/80" data-page-challenge-disagreement>
            <strong>
              {disagreementRows().length} page figure{disagreementRows().length === 1 ? "" : "s"} disagree with the 402.
            </strong>{" "}
            They are flagged in the table below rather than averaged away:{" "}
            {disagreementRows()
              .slice(0, 4)
              .map((row) => `${row.host} (${disagreementLabel(row)})`)
              .join("; ")}
            {disagreementRows().length > 4 ? `; and ${disagreementRows().length - 4} more.` : "."}
          </p>
        ) : (
          <p className="mt-3 text-sm leading-relaxed text-ink/70" data-page-challenge-disagreement="none">
            Every readable 402 agrees with its page figure in this sample.
          </p>
        )}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm" data-challenge-price-table>
            <caption className="pb-2 text-left text-xs text-ink/50">
              One row per listed path whose 402 carried an amount, dated {PROVIDER_PATHS.sampledOn}. The 402
              price is the figure; the page&apos;s number is shown only for comparison.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">host</th>
                <th className="py-2 pr-4 font-normal">resource</th>
                <th className="py-2 pr-4 font-normal">402 price</th>
                <th className="py-2 pr-4 font-normal">page says (aid only)</th>
                <th className="py-2 pr-4 font-normal">read</th>
                <th className="py-2 font-normal">page vs 402</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {challengePriceRows().map((row) => (
                <tr key={`${row.method} ${row.url}`} className="border-t border-ink/10">
                  <td className="py-2 pr-4 break-all">{row.host}</td>
                  <td className="py-2 pr-4 break-all">
                    <a className="text-deep hover:underline" href={row.url} rel="noopener noreferrer">
                      {row.method} {row.path}
                    </a>
                  </td>
                  <td
                    className="py-2 pr-4 tabular-nums font-semibold"
                    data-challenge-price
                    data-price={challengePriceLabel(row)}
                  >
                    {challengePriceLabel(row)}
                  </td>
                  <td
                    className="py-2 pr-4 tabular-nums text-ink/50"
                    data-page-price-aid
                    data-price={pagePriceLabel(row) ?? undefined}
                  >
                    {pagePriceLabel(row) ?? "—"}
                  </td>
                  <td className="py-2 pr-4 tabular-nums">{row.readOn}</td>
                  <td className="py-2" data-page-challenge-verdict={row.disagree ? "disagrees" : "agrees"}>
                    {row.disagree ? (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold text-amber-700">
                        {disagreementLabel(row)}
                      </span>
                    ) : row.pagePriceText ? (
                      "agrees"
                    ) : (
                      "no page figure"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-6" data-challenge-unreadable>
          <h3 className="text-base font-semibold tracking-tight text-ink">Hosts whose challenge could not be decoded</h3>
          <p className="mt-1 text-xs leading-relaxed text-ink/60">
            An unreadable host is a finding, not a zero. These hosts are named with the statuses their paths
            returned and carry no price anywhere on this page.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-ink/75">
            {hostsWithoutChallenge().map((provider) => (
              <li key={provider.host} className="break-all">
                <strong>{provider.host}</strong> — {provider.challengeNote ?? provider.challengeState}
              </li>
            ))}
          </ul>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          The commonest case is a page whose challenge lives only in the header:{" "}
          {PROVIDER_PATHS.population.challengeFromHeader} of {PROVIDER_PATHS.population.pricedPaths} prices here were
          read from <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">PAYMENT-REQUIRED</code> rather than the
          body. A capture that read only the body would have called those paths unpriced.
        </p>
      </section>

      <section className="mt-12" data-unvisited-coverage>
        <h2 className="text-xl font-bold tracking-tight text-ink">
          The unmeasured tail, measured once: three numbers, each with its method and its probe date
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-coverage-sentence>
          {unvisitedCoverageSentence()} A host is in exactly one bucket, so the three sum to the{" "}
          {UNVISITED_PROBE.coverage.total.toLocaleString("en-US")} priced hosts that carry a listed path — no host
          appears twice and none is dropped. The {UNVISITED_POPULATION.probed.toLocaleString("en-US")} hosts that had
          never been checked were fetched once each at their listed path on {UNVISITED_PROBE.probeDate} (NZDT);
          {" "}{UNVISITED_PROBE.probeSummary.answered402.toLocaleString("en-US")} answered a 402. A probe that failed
          keeps its status in the committed artefact and is counted as checked-not-reachable, not silently removed.
        </p>
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          {coverageNumbers().map((item) => (
            <div
              key={item.bucket}
              data-coverage-bucket={item.bucket}
              className="rounded border border-ink/10 bg-ink/[0.02] p-4"
            >
              <dt className="text-xs uppercase tracking-wide text-ink/50">{item.label}</dt>
              <dd className="mt-1 text-3xl font-bold tabular-nums text-ink">{number(item.value)}</dd>
              <dd className="mt-2 text-xs leading-relaxed text-ink/60">{item.method}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm leading-relaxed text-ink/70">
          Reachable today is <strong>{number(reachableToday())}</strong> — priced plus sampled-reachable, a derived
          sum rather than a fourth bucket. This is not one &quot;alive&quot; percentage: the priced number is a
          recorded answer, the sampled number is a 402 seen on {UNVISITED_PROBE.probeDate}, and the
          checked-not-reachable number is every remaining host with its status on file. Of the{" "}
          {UNVISITED_POPULATION.pricedHosts.toLocaleString("en-US")} priced hosts in the capture,{" "}
          {UNVISITED_POPULATION.excludedWithoutListedPath.toLocaleString("en-US")} carry no listed path in the provider
          record, so they are outside this denominator and named here rather than silently dropped.
        </p>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">Every priced host, its three-state visit record and the last status seen</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          <strong>{pricedCoverageSentence()}</strong>
        </p>
        <p className="mt-3 rounded border border-sky-500/40 bg-sky-500/5 p-4 text-sm leading-relaxed text-ink/80" data-price-date>
          <strong>{pricesSentence}</strong>
        </p>
        <p className="mt-3 text-sm leading-relaxed text-ink/70" data-staleness-counter>
          {stalenessCounterSentence()}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-visit-states>
          {visitStateSentence()} The table below carries every priced row in the committed listings capture —{" "}
          <strong>nothing is filtered for its visit state</strong> — because a host that was visited at a listed path and
          answered without a price is still a seller while its price is on the page, and a host with no visit is a gap in
          the record rather than a verdict on the seller. The checked column is the observatory&apos;s own record date, not
          today, and the price in the same row is dated by the capture that observed it, not by that check: a price beside
          an older visit is history, and the page says so rather than dropping the row.
        </p>
        <PricedHostsTable rows={pricedHosts()} />
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">What this page cannot say yet, and why</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The percentile columns above are the **market's**, over every priced host. The split **by category** is the part still missing: the upstream feed carries no
          category, and ours is derived in the repository from resource paths that feed does not publish, so the split waits on a host→category map rather than being
          guessed here — and a number invented to fill the column is the exact defect this project keeps fixing.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The fix is to capture percentiles in the daily row — one field per category — and the series becomes a real index the day after. Until then this page shows
          what is measured rather than a chart labelled with what is not.
        </p>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">Audit it yourself</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          A number nobody can check is a claim. Every transfer this index counts is downloadable:{" "}
          <a className="text-deep hover:underline" href="/api/index-transfers">
            /api/index-transfers
          </a>{" "}
          returns a CSV with one row per counted transfer — <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">tx_hash</code>,{" "}
          <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">settled_at</code>, network, amount, payee — so any single row can be checked on Basescan and the
          total re-derived from the file.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50">
          <strong>The rule the file follows:</strong> Base mainnet only, one row per USDC transfer to a recorded payee, over a 7-day window stated in the response
          headers so a saved copy carries its own date. Transfers we could not attribute to a payee are <em>not</em> in the file, and the page says how many were
          dropped rather than letting the total look complete. A database failure returns a named 503, never an empty file.
        </p>
      </section>

      <p className="mt-12 text-sm text-ink/60">
        How the numbers are built: <Link href="/board/method" className="text-deep hover:underline">the method page</Link> · Ask a question about one seller:{" "}
        <Link href="/directory" className="text-deep hover:underline">the directory</Link>
      </p>
    </main>
  );
}

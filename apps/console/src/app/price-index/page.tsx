import type { Metadata } from "next";
import Link from "next/link";

import observatory from "@/lib/market-observatory.generated.json";
import pricing from "@/lib/pricing.generated.json";
import { PROVIDER_RESOURCES, PROVIDER_VERIFICATION, linkedProviders, underCentPercent } from "@/lib/provider-resources";
import { priceLabelWithSettlement, usdLabelWithSettlement } from "@/lib/settlement-cost";
import { SettlementCostSource } from "@/components/SettlementCostSource";
import {
  FACILITATOR_COSTS,
  MULTIPLIERS,
  breakEvenUsd,
  feeUsd,
  freeTierUsd,
  marginTable,
  percentOne,
  providersBelowBreakEven,
  usdAmount,
} from "@/lib/facilitator-costs";
import { PAGE_PATH_LIVENESS, coverageSentence, namedPublisher, withheldPagePrices } from "@/lib/page-path-liveness";
import { PROVIDER_PATHS, challengePriceRows, challengePriceSentence, disagreementRows, hostsWithoutChallenge, providerPathsSentence } from "@/lib/provider-paths";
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
import { TRANSFERS_INDEX_NOTE } from "@/lib/transfers-index";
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

const money = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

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
  /**
   * #1097: the facilitator cost is derived from the dated inputs on every render. The one figure the page states as
   * a correction — the fee as a share of a 2¢ call — is computed here rather than typed, so a gas or ETH move updates
   * the sentence and cannot leave a stale "30%" behind.
   */
  const facilitatorOne = feeUsd(FACILITATOR_COSTS, { percentile: 50, multiplier: 1 });
  const facilitatorShareOfTwoCents = (facilitatorOne / 0.02) * 100;
  const facilitatorBelow = providersBelowBreakEven(FACILITATOR_COSTS);
  const facilitatorMargins = marginTable(FACILITATOR_COSTS);
  /** Counts are formatted on the page, not in a lib module, so the hostile-reader count registry stays honest. */
  const wei = (value: number) => `${value.toLocaleString("en-US")} wei`;
  /** A fixed-width money cell: the decimal point must not move down a column when a trailing zero is dropped. */
  const usdFixed = (value: number, digits: number) =>
    `${value < 0 ? "-" : ""}$${Math.abs(value).toFixed(digits)}`;
  const incomeProvenance = (observatory as { income7dUsd?: { provenance?: string | null } }).income7dUsd?.provenance ?? null;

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
                <th
                  className="py-2 pr-4 font-normal"
                  title="The observatory's provider population in this capture — host listings, not distinct payees. The capture date is the row's own date."
                >
                  providers (host listings)
                </th>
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
                  <td className="py-2 pr-4 tabular-nums">{money(capture.incomeCountedUsd)}</td>
                  <td className="py-2 pr-4 tabular-nums">
                    {capture.prices?.p50Usd === null || capture.prices?.p50Usd === undefined ? (
                      "not captured"
                    ) : (
                      <>
                        {usdLabelWithSettlement(capture.prices.p50Usd)}
                        <span className="block text-xs font-normal text-ink/40">{priceDateLabel(capture.at)}</span>
                      </>
                    )}
                  </td>
                  <td className="py-2 pr-4 tabular-nums">
                    {capture.prices?.p90Usd === null || capture.prices?.p90Usd === undefined ? (
                      "not captured"
                    ) : (
                      <>
                        {usdLabelWithSettlement(capture.prices.p90Usd)}
                        <span className="block text-xs font-normal text-ink/40">{priceDateLabel(capture.at)}</span>
                      </>
                    )}
                  </td>
                  <td className="py-2 tabular-nums opacity-70">{money(capture.incomeNaiveUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50" data-series-count-population>
          <strong>Each row is one dated observatory capture.</strong> Its provider count is a count of host listings —
          each provider is one host in the observatory&apos;s capture — not a count of distinct payees, and the date in the
          row is the date that capture was taken.
        </p>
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
          <strong>Population:</strong> the observatory&apos;s providers (host listings), not our probe&apos;s distinct payees. <strong>Income is 7-day</strong> USDC transfers to payout addresses, counted
          where a single operator does not distort the total — the excluded host is shown as excluded, never silently dropped. It is not a count of calls and not a
          count of people.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50" data-transfers-index-note>
          {TRANSFERS_INDEX_NOTE}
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
          {usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.p50Usd)}</strong>, p90 is <strong>{usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.p90Usd)}</strong>,
          quoted on {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"}, and{" "}
          <strong>{underCentPercent()}</strong> are under a cent ({number(PROVIDER_RESOURCES.distribution.underCent)} of{" "}
          {number(PROVIDER_RESOURCES.distribution.pricedSellers)}), from {usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.minUsd)} to{" "}
          {usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.maxUsd)}. The percentiles are
          nearest-rank over quoted prices, so each is a price a seller actually asks, never an interpolation between two
          quotes. {number(PROVIDER_RESOURCES.population.unresolved)} providers could not be given a path — their detail
          answered a 404 or published no priced endpoint — and are counted in the record as unresolved rather than dropped.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-2 text-left text-xs text-ink/50">
              The twelve host listings with the most recorded 7-day transfers, from the same record — a{" "}
              <strong>relative index</strong>, not settled value (R169). Every price links to the
              resource path it quotes, and each was quoted on {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"}.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">host listing</th>
                <th className="py-2 pr-4 font-normal">cheapest call</th>
                <th className="py-2 pr-4 font-normal">priced resource</th>
                <th className="py-2 font-normal">method</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {linkedProviders().map((provider) => (
                <tr key={provider.host} className="border-t border-ink/10">
                  <td className="py-2 pr-4">{provider.host}</td>
                  <td className="py-2 pr-4 tabular-nums">{priceLabelWithSettlement(provider)}</td>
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
        <SettlementCostSource className="mt-2 text-xs leading-relaxed text-ink/50" />
      </section>

      {/*
        #958: the cheapest calls and the cap they run against. Every figure here comes from
        `pricing.generated.json`, emitted from `apps/hosted/src/routes/openapi.ts` and the committed
        demo `.pkpass` — nothing below is typed into this file, and `tests/price-cap.test.ts` fails when
        the committed copy drifts from either source.
      */}
      <section className="mt-12" data-price-cap-section>
        <h2 className="text-xl font-bold tracking-tight text-ink">The cheapest calls, and the cap of the pass that pays them</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-pricing-population>
          <strong>{pricing.pricedEndpointCount}</strong> paid endpoints declare a per-call price in the committed route table.{" "}
          {pricing.pricedEndpointCount < pricing.cheapestTarget ? (
            <>
              There are fewer than {pricing.cheapestTarget}, so this section lists <strong>{pricing.cheapest.length}</strong> row
              {pricing.cheapest.length === 1 ? "" : "s"} rather than inventing one to fill the gap.
            </>
          ) : (
            <>
              The <strong>{pricing.cheapest.length}</strong> cheapest are below, each with the amount its own operation declares in{" "}
              <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">x-payment-info</code>; every other paid endpoint costs more.
            </>
          )}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm" data-cheapest-prices>
            <caption className="pb-2 text-left text-xs text-ink/50">
              Sorted by the price each operation declares in the committed OpenAPI document; ties are ordered by path. The
              price is per call, in USDC, exactly as the source writes it.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">method</th>
                <th className="py-2 pr-4 font-normal">endpoint</th>
                <th className="py-2 font-normal">price per call</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {pricing.cheapest.map((endpoint) => (
                <tr key={endpoint.path} className="border-t border-ink/10" data-cheapest-endpoint={endpoint.path}>
                  <td className="py-2 pr-4 uppercase">{endpoint.method}</td>
                  <td className="py-2 pr-4 break-all">
                    {endpoint.path}
                    <span className="block text-xs text-ink/40">{endpoint.summary}</span>
                  </td>
                  <td className="py-2 tabular-nums font-semibold">{endpoint.priceText}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 rounded border border-ink/10 bg-ink/[0.02] p-4 text-sm leading-relaxed text-ink/80" data-pass-cap>
          <strong>Pass cap.</strong> The demo pass authorises <strong>{pricing.passCap.perPaymentText}</strong> per payment and{" "}
          <strong>{pricing.passCap.windowAmountText}</strong> per {pricing.passCap.windowLabel}. {pricing.passCap.provenanceLine}
        </p>
      </section>

      <section className="mt-12" data-facilitator-costs>
        <h2 className="text-xl font-bold tracking-tight text-ink">
          What the facilitator charges: gas &times; 1.3, never 30% of the call
        </h2>
        {FACILITATOR_COSTS.unverified ? (
          <p className="mt-3 rounded border border-amber-500/50 bg-amber-500/10 p-3 text-sm leading-relaxed text-ink/80" data-facilitator-unverified>
            <strong>Unverified.</strong> This block was generated from fixtures because the network was unavailable when
            it was built. The inputs are labelled with their intended sources and dates, but they were not re-fetched.
          </p>
        ) : null}
        <p className="mt-2 rounded border border-ink/10 bg-ink/[0.02] p-4 text-sm leading-relaxed text-ink/80" data-facilitator-correction>
          <strong>Correction.</strong> An earlier reading in this record described the facilitator&apos;s 30% as a share of
          the call price. It is a share of the <strong>on-chain gas</strong>. At the inputs below the fee is{" "}
          <strong>{usdAmount(facilitatorOne)}</strong> per settlement — <strong>{percentOne(facilitatorShareOfTwoCents)}</strong>{" "}
          of a 2&cent; call, not 30%. The sentence says it plainly: <em>gas plus 30%</em>, so the fee is gas &times; 1.3.
        </p>
        <figure className="mt-4 border-l-2 border-ink/20 pl-4">
          <blockquote className="text-sm italic leading-relaxed text-ink/80" data-facilitator-quote>
            &ldquo;{FACILITATOR_COSTS.quote.text}&rdquo;
          </blockquote>
          <figcaption className="mt-2 text-xs leading-relaxed text-ink/50">
            Quoted verbatim from{" "}
            <a className="text-deep hover:underline" href={FACILITATOR_COSTS.quote.url} rel="noopener noreferrer">
              {FACILITATOR_COSTS.quote.url}
            </a>{" "}
            and read on {FACILITATOR_COSTS.quote.readOn}. The generator asserts this sentence and exits 10 when it changes.
          </figcaption>
        </figure>

        <p className="mt-4 text-sm leading-relaxed text-ink/70">
          <strong>The formula.</strong>{" "}
          <code className="rounded bg-ink/5 px-1 py-0.5 text-xs">
            fee = gasUsed &times; gasPriceWei &times; ETH/USD &times; 1.3
          </code>
          . The first <strong>{FACILITATOR_COSTS.feeFormula.freeSettlementsPerReceivingWallet.toLocaleString("en-US")}</strong>{" "}
          settlements per receiving wallet are free — worth <strong>{usdAmount(freeTierUsd())}</strong> at $
          {FACILITATOR_COSTS.feeFormula.creditUsd} per credit, where $1 buys{" "}
          {FACILITATOR_COSTS.feeFormula.creditsPerUsd.toLocaleString("en-US")} credits. The 30% is applied to the gas cost,
          not to the amount the API charges.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[52rem] border-collapse text-sm [&_td]:align-top [&_th]:align-top" data-facilitator-inputs>
            <caption className="pb-2 text-left text-xs text-ink/70">
              Every input carries the URL it was read from and the date it was read. No constant enters this block without
              both; <code>scripts/gen-facilitator-costs.mjs --check</code> fails the record if one loses either. On a narrow
              screen the table scrolls horizontally so a URL is not broken across lines.
            </caption>
            <thead>
              <tr className="text-left text-ink/70">
                <th className="py-2 pr-4 font-normal">input</th>
                <th className="py-2 pr-4 font-normal">value</th>
                <th className="py-2 pr-4 font-normal">source</th>
                <th className="py-2 pl-4 font-normal">date read</th>
              </tr>
            </thead>
            <tbody className="text-ink/90">
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">facilitator sentence</td>
                <td className="py-2 pr-4">verbatim above</td>
                <td className="py-2 pr-4 break-words">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.quote.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.quote.url}
                  </a>
                </td>
                <td className="whitespace-nowrap py-2 pl-4">{FACILITATOR_COSTS.quote.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">Base gas price, spot (<code className="rounded bg-ink/5 px-1 py-0.5 text-xs">eth_gasPrice</code>)</td>
                <td className="py-2 pr-4 tabular-nums">{wei(FACILITATOR_COSTS.gas.spotWei)}</td>
                <td className="py-2 pr-4 break-words">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.gas.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.gas.url}
                  </a>
                </td>
                <td className="whitespace-nowrap py-2 pl-4">{FACILITATOR_COSTS.gas.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">
                  Base gas price, p50 / p95 (<code className="rounded bg-ink/5 px-1 py-0.5 text-xs">eth_feeHistory</code>, {FACILITATOR_COSTS.gas.blocksSampled.toLocaleString("en-US")}{" "}
                  blocks)
                </td>
                <td className="py-2 pr-4 tabular-nums">
                  {wei(FACILITATOR_COSTS.gas.p50Wei)} / {wei(FACILITATOR_COSTS.gas.p95Wei)}
                </td>
                <td className="py-2 pr-4 break-words">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.gas.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.gas.url}
                  </a>
                </td>
                <td className="whitespace-nowrap py-2 pl-4">{FACILITATOR_COSTS.gas.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">ETH/USD, spot</td>
                <td className="py-2 pr-4 tabular-nums">${FACILITATOR_COSTS.ethUsd.value.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 break-words">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.ethUsd.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.ethUsd.url}
                  </a>
                </td>
                <td className="whitespace-nowrap py-2 pl-4">{FACILITATOR_COSTS.ethUsd.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">gas per settlement (planning figure)</td>
                <td className="py-2 pr-4 tabular-nums">
                  {FACILITATOR_COSTS.gasPerSettlement.value.toLocaleString("en-US")} gas
                  <span className="block text-xs text-ink/70">
                    rounded up from {FACILITATOR_COSTS.gasPerSettlement.measuredGasUsed.toLocaleString("en-US")} gas measured
                  </span>
                </td>
                <td className="py-2 pr-4 break-words">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.gasPerSettlement.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.gasPerSettlement.url}
                  </a>
                  <a
                    className="block text-xs text-deep hover:underline"
                    href={`https://basescan.org/tx/${FACILITATOR_COSTS.gasPerSettlement.sampleTxHash}`}
                    rel="noopener noreferrer"
                  >
                    sample tx {FACILITATOR_COSTS.gasPerSettlement.sampleTxHash}
                  </a>
                </td>
                <td className="whitespace-nowrap py-2 pl-4">{FACILITATOR_COSTS.gasPerSettlement.readOn}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 className="mt-8 text-lg font-bold tracking-tight text-ink">Break-even, with the percentile and multiplier named</h3>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The break-even price is the fee itself: a call priced there returns zero before any provider margin. At the{" "}
          <strong>p50</strong> of the {FACILITATOR_COSTS.gas.blocksSampled.toLocaleString("en-US")}-block sample and a{" "}
          <strong>1&times;</strong> multiplier, it is <strong>{usdAmount(breakEvenUsd(FACILITATOR_COSTS, { percentile: 50, multiplier: 1 }))}</strong>.
          The p95 of the same sample is {wei(FACILITATOR_COSTS.gas.p95Wei)}, a break-even of{" "}
          <strong>{usdAmount(breakEvenUsd(FACILITATOR_COSTS, { percentile: 95, multiplier: 1 }))}</strong> at 1&times;. The
          multipliers below are stress cases, not a spot quote: the model carries the percentile and the multiplier so a
          later gas spike cannot be mistaken for the fee.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[46rem] border-collapse text-sm [&_td]:align-top [&_th]:align-top" data-facilitator-break-even>
            <caption className="pb-2 text-left text-xs text-ink/70">
              Break-even at the p50 of the same sample under four multipliers. “Providers below” compares the{" "}
              {facilitatorBelow.rows[0]?.total.toLocaleString("en-US")} priced providers quoted on{" "}
              {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"} — a dated price population, not a current
              claim about who is losing money. Scroll horizontally on a narrow screen.
            </caption>
            <thead>
              <tr className="text-left text-ink/70">
                <th className="py-2 pr-4 font-normal">percentile</th>
                <th className="py-2 pr-4 text-right font-normal">multiplier</th>
                <th className="py-2 pr-4 text-right font-normal">gas price</th>
                <th className="py-2 pr-4 text-right font-normal">break-even price</th>
                <th className="py-2 pl-4 pr-2 text-right font-normal">priced providers below</th>
              </tr>
            </thead>
            <tbody className="text-ink/90">
              {facilitatorBelow.rows.map((row) => (
                <tr key={row.multiplier} className="border-t border-ink/10">
                  <td className="py-2 pr-4">p50</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{row.multiplier}&times;</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{wei(FACILITATOR_COSTS.gas.p50Wei)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums font-semibold">{usdFixed(row.threshold, 6)}</td>
                  <td className="py-2 pl-4 pr-2 text-right tabular-nums">
                    {row.below.toLocaleString("en-US")} of {row.total.toLocaleString("en-US")} (
                    {row.share === null ? "—" : `${(row.share * 100).toFixed(2)}%`})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="mt-8 text-lg font-bold tracking-tight text-ink">The fee against the call, 0.1&cent; to 5&cent;</h3>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          Margin is the call price minus the fee at the p50 gas price. A negative margin means the fee is larger than the
          call. The <strong>1&times;</strong> column is the quoted fee; <strong>10&times;</strong>, <strong>30&times;</strong>{" "}
          and <strong>100&times;</strong> are the same gas move applied, which is why the low end of the price index turns
          negative first.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[44rem] border-collapse text-sm [&_td]:align-top [&_th]:align-top" data-facilitator-margin-table>
            <caption className="pb-2 text-left text-xs text-ink/70">
              Rows are call prices from 0.1&cent; to 5&cent;; columns are the margin at each multiplier. All values derive
              from the inputs above, rounded for display. All 50 rows are shown; scroll horizontally on a narrow screen.
            </caption>
            <thead>
              <tr className="text-left text-ink/70">
                <th className="py-2 pr-4 text-right font-normal">call price</th>
                <th className="py-2 pr-4 text-right font-normal">fee at 1&times;</th>
                <th className="py-2 pr-4 text-right font-normal">margin at 1&times;</th>
                <th className="py-2 pr-4 text-right font-normal">margin at 10&times;</th>
                <th className="py-2 pr-4 text-right font-normal">margin at 30&times;</th>
                <th className="py-2 pl-4 pr-2 text-right font-normal">margin at 100&times;</th>
              </tr>
            </thead>
            <tbody className="text-ink/90">
              {facilitatorMargins.map((row) => (
                <tr key={row.priceUsd} className="border-t border-ink/10">
                  <td className="py-1.5 pr-4 text-right tabular-nums">{usdFixed(row.priceUsd, 4)}</td>
                  <td className="py-1.5 pr-4 text-right tabular-nums">{usdFixed(row.feeOne, 6)}</td>
                  <td className="py-1.5 pr-4 text-right tabular-nums">{usdFixed(row.marginOne, 6)}</td>
                  <td className="py-1.5 pr-4 text-right tabular-nums">{usdFixed(row.marginTen, 6)}</td>
                  <td className="py-1.5 pr-4 text-right tabular-nums">{usdFixed(row.marginThirty, 6)}</td>
                  <td className="py-1.5 pl-4 pr-2 text-right tabular-nums">{usdFixed(row.marginHundred, 6)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/70">
          <strong>The correction is the point.</strong> The same arithmetic at 2&cent; gives a fee of{" "}
          {usdAmount(facilitatorOne)} — {percentOne(facilitatorShareOfTwoCents)} of the call. A model that applied the 30% to the call price
          would read {usdAmount(0.006)} and would be wrong by roughly an order of magnitude; the 30% belongs to gas.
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
              pages also say <strong>${namedPublisher()?.pageChallengeDisagreement?.pageUsd}</strong> against a{" "}
              <strong>${namedPublisher()?.pageChallengeDisagreement?.challengeUsd}</strong> challenge (R130) — the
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
                  <td className="py-2 pr-4 tabular-nums">{row.priceText}</td>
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
              .map((row) => `${row.host} (${row.disagreementText})`)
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
                  <td className="py-2 pr-4 tabular-nums font-semibold" data-challenge-price>
                    {row.challengePriceText}
                  </td>
                  <td className="py-2 pr-4 tabular-nums text-ink/50" data-page-price-aid>
                    {row.pagePriceText ?? "—"}
                  </td>
                  <td className="py-2 pr-4 tabular-nums">{row.readOn}</td>
                  <td className="py-2" data-page-challenge-verdict={row.disagree ? "disagrees" : "agrees"}>
                    {row.disagree ? (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-semibold text-amber-700">
                        {row.disagreementText}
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

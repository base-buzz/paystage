import type { Metadata } from "next";
import Link from "next/link";

import observatory from "@/lib/market-observatory.generated.json";
import { formatWindowSeconds } from "@/lib/market-organic";
import pricing from "@/lib/pricing.generated.json";
import {
  HOST_LISTING_DISTRIBUTION,
  HOST_LISTINGS_LABEL,
  PAYEE_GROUP_DISTRIBUTION,
  PAYEE_GROUPS_LABEL,
  PAYEE_PROXY_NOTE,
  PRICE_DISTRIBUTIONS,
  PRICE_TIERS,
  PRICE_TIER_ACTIVE_DEFINITION,
  PROVIDER_PAYEE_GROUPS,
  PROVIDER_RESOURCES,
  PROVIDER_VERIFICATION,
  countText as tierCountText,
  distributionPopulation,
  largestSharedActivityGroups,
  linkedActivityGroups,
  sharePercent,
  underCentPercent,
  usdLabel,
} from "@/lib/provider-resources";
import { priceLabelWithSettlement, settlementCostNote, usdLabelWithSettlement } from "@/lib/settlement-cost";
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
  OPEN_DATA_ROUTE_UNMEASURED,
  PILOT,
  PROVENANCE_ROWS,
  TWO_MEASUREMENTS,
  UNVERIFIED_ELSEWHERE,
  UNVERIFIED_ELSEWHERE_BASIS,
} from "@/lib/hit-rate-provenance";
import { productClass } from "@/lib/product-names";
import { MarketCountsPanel } from "@/components/MarketCountsPanel";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { TRANSFERS_DEFINITION_CORE, TRANSFERS_INDEX_NOTE } from "@/lib/transfers-index";
import { INFLOW_CAVEAT, INFLOW_LABEL } from "@/lib/market-inflow";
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
  displayDate,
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
 *  - **it can** publish the market's aggregate series — hostnames (providers), settlements, attributed income, concentration — from the daily capture, with its capture count;
 *  - **it cannot yet** publish a *time series* of per-category percentiles, because the daily capture records totals and a concentration share, not percentiles
 *    (the observatory snapshot says so in its own `median.reason`). Per-category median and p90 exist only for the current snapshot.
 *
 * The honest version of a price index on day two is therefore: the aggregate series over time, the percentile shape for now, and a caption that separates them.
 */

export const metadata: Metadata = {
  title: "The x402 price index — what a call costs, and how that is moving",
  description:
    "Median and p90 call price by category over priced host listings, and the market's daily series: hostnames (providers), attributed settlements and concentration. Every figure states its window and its population.",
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

/** Percentile prices keep three decimals below a cent and two at or above it, so p95 reads $0.10 not $0.1. */
const percentileMoney = (value: number | null | undefined) =>
  value === null || value === undefined
    ? "not recorded"
    : `$${(value >= 0.01 ? value.toFixed(2) : value.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""))}`;

export default function PriceIndexPage() {
  const row = (id: string) => PROVENANCE_ROWS.find((candidate) => candidate.id === id);
  const wisconsin = row("wi-hit-rate");
  const recall = row("ok-recall");
  const precision = row("ok-precision");
  const latest = captures.at(-1) ?? null;
  const earliest = captures[0] ?? null;
  const windowSeconds = (observatory as { window_seconds?: unknown }).window_seconds;
  const windowPhrase =
    typeof windowSeconds === "number" && Number.isFinite(windowSeconds) && windowSeconds > 0
      ? formatWindowSeconds(windowSeconds)
      : "window unknown";
  const pricesSentence = priceDateSentence();
  /**
   * #1097: the facilitator cost is derived from the dated inputs on every render. The one figure the page states as
   * a correction — the fee as a share of a 2¢ call — is computed here rather than typed, so a gas or ETH move updates
   * the sentence and cannot leave a stale "30%" behind.
   */
  const facilitatorOne = feeUsd(FACILITATOR_COSTS, { gasPercentile: 50, multiplier: 1 });
  const facilitatorShareOfTwoCents = (facilitatorOne / 0.02) * 100;
  const facilitatorBelow = providersBelowBreakEven(FACILITATOR_COSTS);
  const facilitatorMargins = marginTable(FACILITATOR_COSTS);
  /** Counts are formatted on the page, not in a lib module, so the hostile-reader count registry stays honest. */
  const wei = (value: number) => `${value.toLocaleString("en-US")} wei`;
  const incomeProvenance = (observatory as { income7dUsd?: { provenance?: string | null } }).income7dUsd?.provenance ?? null;

  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight text-ink">The x402 price index</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">
        What a call costs on x402, measured from the settlements we can attribute — and the daily series behind it. This is the fifth property: the number is free and
        the history is the asset, because a snapshot can be recomputed by anyone and <strong>the past cannot</strong>.
      </p>

      <p className="mt-4 text-sm leading-relaxed text-ink/70">
        <Link href="/price-index/advertised" className="text-deep hover:underline">
          Browse the advertised accepts[] blocks →
        </Link>{" "}
        — the undiscounted price each seller publishes in its own 402, parsed from real challenges and dated per row.
      </p>

      <MarketCountsPanel className="mt-10" />

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">The series</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          Captured daily from the observatory, whose measurement window is {windowPhrase}. <strong>{captures.length} capture{captures.length === 1 ? "" : "s"}</strong> so far
          {earliest && latest ? `, ${earliest.at} to ${latest.at}` : ""}
          {captures.length < 7 ? ` — the window is comparable after seven, so treat today's rows as a baseline rather than a trend.` : "."}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal align-top">capture</th>
                <th
                  className="py-2 pr-4 font-normal align-top"
                  title="The observatory's provider population in this capture — one row per hostname (provider), not distinct payees. The capture date is the row's own date."
                >
                  hostnames (providers)
                </th>
                <th className="py-2 pr-4 font-normal align-top">with a settlement</th>
                <th className="py-2 pr-4 font-normal align-top">attributed USDC inflow</th>
                <th
                  className="py-2 pr-4 font-normal align-top"
                  data-population="priced host listings in each dated capture"
                  title="median (p50) cheapest advertised call across the priced host listings, dated by the capture it was read in"
                >
                  median call (priced host listings)
                </th>
                <th
                  className="py-2 pr-4 font-normal align-top"
                  data-population="priced host listings in each dated capture"
                  title="p90 cheapest advertised call across the priced host listings, dated by the capture it was read in"
                >
                  p90 call (priced host listings)
                </th>
                <th className="py-2 font-normal align-top">naive USDC inflow total</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {captures.map((capture) => (
                <tr key={capture.at} className="border-t border-ink/10">
                  <td className="whitespace-nowrap py-2 pr-4">{capture.at}</td>
                  <td className="py-2 pr-4 tabular-nums">{number(capture.providers)}</td>
                  <td className="py-2 pr-4 tabular-nums">{number(capture.withTransfer)}</td>
                  <td className="py-2 pr-4 tabular-nums">{money(capture.incomeCountedUsd)}</td>
                  <td className="py-2 pr-4 tabular-nums">
                    {capture.prices?.p50Usd === null || capture.prices?.p50Usd === undefined ? (
                      "not captured"
                    ) : (
                      <span
                        data-percentile="p50"
                        data-population={`priced sellers in the ${capture.at} capture (${number(capture.prices?.pricedSellers)})`}
                      >
                        {usdLabelWithSettlement(capture.prices.p50Usd)}
                        <span className="block text-xs font-normal text-ink/40">{priceDateLabel(capture.at)}</span>
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-4 tabular-nums">
                    {capture.prices?.p90Usd === null || capture.prices?.p90Usd === undefined ? (
                      "not captured"
                    ) : (
                      <span
                        data-percentile="p90"
                        data-population={`priced sellers in the ${capture.at} capture (${number(capture.prices?.pricedSellers)})`}
                      >
                        {usdLabelWithSettlement(capture.prices.p90Usd)}
                        <span className="block text-xs font-normal text-ink/40">{priceDateLabel(capture.at)}</span>
                      </span>
                    )}
                  </td>
                  <td className="py-2 tabular-nums opacity-70">{money(capture.incomeNaiveUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50" data-series-count-population>
          <strong>Each row is one dated observatory capture.</strong> Its provider count is a count of hostnames —
          each provider is one hostname (host) in the observatory&apos;s capture — not a count of distinct payees, and the date in the
          row is the date that capture was taken.
        </p>
        <p className="mt-3 text-xs leading-relaxed text-ink/50" data-income-per-transfer>
          <strong>Per-transfer average: not measured.</strong> The series capture publishes no 7-day transfer count for
          the market total, so this page does not divide one by it. The per-host band on the market tab shows the
          measured per-transfer figure beside the host&apos;s own advertised price.
        </p>
        <p
          className="mt-3 text-xs leading-relaxed text-ink/70"
          data-series-price-date
          data-population="priced sellers (priced hosts) in each dated capture"
        >
          <strong>{seriesPriceDateSentence()}</strong>
        </p>
        <p className="mt-3 text-xs leading-relaxed text-ink/50" data-population="priced host listings in each dated capture">
          <strong>The median and p90 columns</strong> are the percentiles of the{" "}
          <strong>cheapest advertised call per host listing</strong>, over the priced host listings in each capture —
          <strong>never an average</strong>, because one operator holds 15% of all transfers and would pull it far above the median of the same hosts — so the median is the figure shown
          and no average is published here. A capture that predates the field reads{" "}
          <em>not captured</em> rather than showing a number it did not measure.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50" data-inflow-caveat>
          <strong>Population:</strong> the observatory&apos;s hostnames (its providers, one hostname per provider), not our probe&apos;s distinct payees. <strong>{INFLOW_LABEL} is 7-day</strong> USDC transfers to payout addresses, counted
          where a single operator does not distort the total — the excluded host is shown as excluded, never silently dropped. It is not a count of calls and not a
          count of people. {INFLOW_CAVEAT}.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50" data-income-repeat-sentence>
          <strong>Income is per payee.</strong> {INCOME_REPEAT_WARNING}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50" data-transfers-index-note>
          {TRANSFERS_INDEX_NOTE}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50" data-transfers-definition>
          {TRANSFERS_DEFINITION_CORE}
        </p>
        {/*
          #810: the series publishes attributed income, so the population it includes belongs beside it. The
          sentence is derived from the committed artefact, and names the exclusion count rather than leaving a
          reader to assume the total is every host.
        */}
        {incomeProvenance ? (
          <p className="mt-2 text-xs leading-relaxed text-ink/60" data-income-provenance>
            <strong>USDC inflow provenance.</strong> {incomeProvenance}
          </p>
        ) : null}
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-bold tracking-tight text-ink">The price, and the path it belongs to</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          A price with no resource is a number a reader cannot check. The observatory publishes each provider&apos;s{" "}
          <em>endpoint count</em> and its <em>cheapest call</em>, but not the path — so the price cannot be re-derived or
          clicked through to the thing it prices. This record adds it: <strong>{number(PROVIDER_RESOURCES.population.withPricedPath)} hostnames (providers)</strong>{" "}
          whose own per-provider detail carried a priced endpoint, each with the exact resource URL,
          method and quoted amount. Each quoted price was read from that provider&apos;s own detail on{" "}
          {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"} — the price&apos;s field date — while the provider
          list it was joined to was captured on {PROVIDER_RESOURCES.source.capturedOn ?? "an unrecorded date"}. The
          capture date is not the price&apos;s date.
        </p>
        <div className="mt-6" data-price-distribution>
          <h3 className="text-base font-semibold tracking-tight text-ink">The price distribution, over both populations</h3>
          <p
            className="mt-2 text-sm leading-relaxed text-ink/70 text-pretty"
            data-distribution-sentence
            data-population="host listings and payee groups (identical-figures proxy)"
          >
            <strong>host listings {number(HOST_LISTING_DISTRIBUTION.population)} · payee groups{" "}
            {number(PAYEE_GROUP_DISTRIBUTION.population)} · p50/p90/p95 for each</strong>. The host-listing distribution counts
            every priced provider host; the payee-group distribution collapses hosts that report identical 7-day figures to
            one group, which is a <strong>proxy</strong>, not a payout-address census. Both use the prices quoted on{" "}
            {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"}; the payee grouping joins them to the{" "}
            {PROVIDER_PAYEE_GROUPS.source.capturedOn ?? "dated"} snapshot figures.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table
              className="w-full table-fixed border-collapse text-xs sm:text-sm"
              data-percentile-table
              data-population="host listings and payee groups (identical-figures proxy)"
            >
              <caption
                className="pb-2 text-left text-xs text-ink/50"
                data-population="host listings and payee groups (identical-figures proxy)"
              >
                Each row states its population and count; every percentile names the population it describes. Percentiles are
                nearest-rank over quoted prices, so each is a price a seller actually asks, never an interpolation between two quotes.
              </caption>
              <colgroup>
                <col style={{ width: "36%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "17%" }} />
                <col style={{ width: "16%" }} />
                <col style={{ width: "17%" }} />
              </colgroup>
              <thead>
                <tr className="border-b border-ink/10 text-left text-ink/50">
                  <th className="whitespace-nowrap py-2 pr-2 font-normal sm:pr-4">population</th>
                  <th className="whitespace-nowrap py-2 pr-2 text-right font-normal sm:pr-4">count</th>
                  <th className="whitespace-nowrap py-2 pr-2 text-right font-normal sm:pr-4"><span className="sr-only">host listings and payee groups </span>p50</th>
                  <th className="whitespace-nowrap py-2 pr-2 text-right font-normal sm:pr-4"><span className="sr-only">host listings and payee groups </span>p90</th>
                  <th className="whitespace-nowrap py-2 pr-2 text-right font-normal sm:pr-4"><span className="sr-only">host listings and payee groups </span>p95</th>
                </tr>
              </thead>
              <tbody className="text-ink/75">
                {PRICE_DISTRIBUTIONS.map((distribution) => {
                  const population = distributionPopulation(distribution);
                  return (
                    <tr
                      key={distribution.label}
                      data-distribution={distribution.proxy ? "payee-groups" : "host-listings"}
                      data-population={population}
                    >
                      <td className="py-2 pr-2 sm:pr-4">{distribution.proxy ? "payee groups" : distribution.label}</td>
                      <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:pr-4">
                        {number(distribution.population)}
                      </td>
                      {(["p50Usd", "p90Usd", "p95Usd"] as const).map((key) => (
                        <td
                          key={key}
                          className="whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:pr-4"
                          data-percentile={key.replace("Usd", "")}
                          data-population={population}
                        >
                          {percentileMoney(distribution[key])}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p
            className="mt-3 text-xs leading-relaxed text-ink/50 text-pretty"
            data-settlement-cost-note
            data-population="host listings and payee groups (identical-figures proxy)"
          >
            <strong>Both p50 percentiles are sub-cent</strong> (host listings {usdLabel(HOST_LISTING_DISTRIBUTION.p50Usd)},
            payee groups {usdLabel(PAYEE_GROUP_DISTRIBUTION.p50Usd)}): {settlementCostNote(HOST_LISTING_DISTRIBUTION.p50Usd)}. The
            dated settlement-cost source line is below.
          </p>
          <p
            className="mt-2 text-xs leading-6 text-ink/50 text-pretty"
            data-payee-group-detail
            data-population="identical-figures proxy"
          >
            <strong>Proxy, not an address census.</strong> {PAYEE_PROXY_NOTE}
          </p>
          <p
            className="mt-3 text-xs leading-6 text-ink/50 text-pretty"
            data-payee-group-counts
            data-population="identical-figures proxy"
          >
            {number(PROVIDER_PAYEE_GROUPS.payeeGroups.matchedHosts)} of{" "}
            {number(HOST_LISTING_DISTRIBUTION.population)} host listings matched the {PROVIDER_PAYEE_GROUPS.source.capturedOn ?? "dated"}{" "}
            snapshot; {number(PROVIDER_PAYEE_GROUPS.payeeGroups.unmatchedHosts)} unmatched hosts are kept as singleton groups, never
            dropped. The grouping collapses {number(PROVIDER_PAYEE_GROUPS.payeeGroups.hostsSharingFigures)} hosts across{" "}
            {number(PROVIDER_PAYEE_GROUPS.payeeGroups.multiHostGroups)} multi-host groups. In the snapshot,{" "}
            {number(PROVIDER_PAYEE_GROUPS.payeeGroups.payoutAddressSharedHosts)} matched hosts (
            {((PROVIDER_PAYEE_GROUPS.payeeGroups.payoutAddressSharedShare ?? 0) * 100).toFixed(1)}%) carry the{" "}
            <span className="whitespace-nowrap font-medium">payoutAddressShared: true</span> flag, which corroborates that the proxy is
            finding shared payouts rather than only coincidences.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink/70" data-population="host listings (4,723)">
            Across those {number(PROVIDER_RESOURCES.distribution.pricedSellers)} host listings the <strong>median cheapest call is{" "}
            {usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.p50Usd)}</strong>, p90 is <strong>{usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.p90Usd)}</strong>,
            quoted on {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"}, and{" "}
            <strong>{underCentPercent()}</strong> are under a cent ({number(PROVIDER_RESOURCES.distribution.underCent)} of{" "}
            {number(PROVIDER_RESOURCES.distribution.pricedSellers)}), from {usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.minUsd)} to{" "}
            {usdLabelWithSettlement(PROVIDER_RESOURCES.distribution.maxUsd)}. The percentiles are
            nearest-rank over quoted prices, so each is a price a seller actually asks, never an interpolation between two
            quotes. {number(PROVIDER_RESOURCES.population.unresolved)} providers could not be given a path — their detail
            answered a 404 or published no priced endpoint — and are counted in the record as unresolved rather than dropped.
          </p>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50" data-activity-population>
          <strong>Population:</strong> {number(PROVIDER_RESOURCES.providers.length)} {HOST_LISTINGS_LABEL}, collapsed by
          identical 7-day figures into {number(PROVIDER_PAYEE_GROUPS.payeeGroups.population)} payee groups — the
          identical-figures proxy for a shared payee, not a payee census. The table ranks groups by recorded 7-day
          transfers; a group of two or more host listings is one row, and its figure is a payee total.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-2 text-left text-xs text-ink/50">
              The twelve activity groups with the most recorded 7-day transfers, from the same record — a{" "}
              <strong>relative index</strong>, not settled value (R169). Host listings with identical recorded figures
              are collapsed to one row and labelled as a payee total, with "possibly one payee" where the capture does
              not ground a shared payout address. Every price links to the resource path it quotes, and each was quoted
              on {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"}.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="whitespace-nowrap py-2 pr-4 font-normal align-top">host listing</th>
                <th className="whitespace-nowrap py-2 pr-4 font-normal align-top">7-day activity</th>
                <th className="whitespace-nowrap py-2 pr-4 font-normal align-top">cheapest call</th>
                <th className="whitespace-nowrap py-2 pr-4 font-normal align-top">priced resource</th>
                <th className="whitespace-nowrap py-2 font-normal align-top">method</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {linkedActivityGroups().map((group) => (
                <tr
                  key={group.key}
                  data-activity-row="true"
                  data-shared-payee={group.hostListings > 1 ? group.hostListings : undefined}
                  className="border-t border-ink/10"
                >
                  <td className="py-2 pr-4 align-top">
                    {group.provider.host}
                    {group.hostListings > 1 ? (
                      <span className="block text-xs text-ink/40">
                        +{number(group.hostListings - 1)} more host listings in this group
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-4 align-top tabular-nums" data-activity-label>
                    {group.label}
                  </td>
                  <td className="py-2 pr-4 align-top tabular-nums">{priceLabelWithSettlement(group.provider)}</td>
                  <td className="py-2 pr-4 align-top break-words">
                    <a className="text-deep hover:underline" href={group.provider.url} rel="noopener noreferrer">
                      {group.provider.path}
                    </a>
                    {group.provider.tiedPathCount > 1 ? (
                      <span className="text-ink/40"> (+{group.provider.tiedPathCount - 1} at this price)</span>
                    ) : null}
                  </td>
                  <td className="py-2 align-top">{group.provider.method}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-6" data-shared-activity-groups>
          <h3 className="text-base font-semibold tracking-tight text-ink">The largest shared-figure groups</h3>
          <p className="mt-2 text-xs leading-relaxed text-ink/60" data-shared-activity-population>
            <strong>Population:</strong> {number(PROVIDER_PAYEE_GROUPS.payeeGroups.hostsSharingFigures)}{" "}
            {HOST_LISTINGS_LABEL} sit in {number(PROVIDER_PAYEE_GROUPS.payeeGroups.multiHostGroups)} multi-host
            identical-figure groups. The ten below have the most host listings and at least one recorded transfer;
            each row is one group, and its figure is a payee total.
          </p>
          <ul className="mt-3 space-y-2 text-sm text-ink/75">
            {largestSharedActivityGroups().map((group) => (
              <li
                key={group.key}
                data-activity-row="true"
                data-shared-payee={group.hostListings}
                className="flex flex-col gap-1 border-t border-ink/10 pt-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <span className="tabular-nums" data-activity-label>
                  {group.label}
                </span>
                <span className="text-xs text-ink/50">
                  {group.provider.host} — cheapest priced listing in the group
                </span>
              </li>
            ))}
          </ul>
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

      <section className="mt-12" data-price-tier-histogram>
        <h2 className="text-xl font-bold tracking-tight text-ink">The price-tier histogram, with activity</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The same {tierCountText(PRICE_TIERS.population.pricedHostListings)} priced host listings, split into {PRICE_TIERS.tiers.length} price tiers.
          Every tier counts two populations <strong>separately</strong>: <strong>{HOST_LISTINGS_LABEL}</strong> — one row per priced host
          listing in the provider record, never de-duplicated — and <strong>{PAYEE_GROUPS_LABEL}</strong> — matched host listings
          de-duplicated by identical 7-day figures (an identical-figure proxy for a shared payee, a lower bound on sharing and
          not a seller count). Across the five tiers the populations close to {tierCountText(PRICE_TIERS.population.pricedHostListings)}{" "}
          {HOST_LISTINGS_LABEL} and {tierCountText(PRICE_TIERS.population.payeeGroups)} {PAYEE_GROUPS_LABEL}.
        </p>
        <p className="mt-2 rounded border border-sky-500/40 bg-sky-500/5 p-3 text-sm leading-relaxed text-ink/80">
          <strong data-active-definition>{PRICE_TIER_ACTIVE_DEFINITION}</strong> — the active share below is the share of payee groups
          with at least one transfer in the 7-day window. It measures breadth, not depth: one transfer and a thousand both count
          as active.
        </p>
        <ul className="mt-4 space-y-3" data-price-tier-rows>
          {PRICE_TIERS.tiers.map((tier) => {
            const maxHost = Math.max(...PRICE_TIERS.tiers.map((row) => row.hostListings));
            const maxGroups = Math.max(...PRICE_TIERS.tiers.map((row) => row.payeeGroups));
            const hostWidth = maxHost > 0 ? (tier.hostListings / maxHost) * 100 : 0;
            const groupWidth = maxGroups > 0 ? (tier.payeeGroups / maxGroups) * 100 : 0;
            return (
              <li
                key={tier.id}
                data-price-tier-row
                data-price-tier={tier.id}
                className="rounded border border-ink/10 bg-ink/[0.02] p-4"
              >
                <div className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)] sm:items-start">
                  <div className="col-span-2 sm:col-span-1">
                    <div className="text-sm font-semibold text-ink">{tier.label}</div>
                    <div className="mt-0.5 text-xs text-ink/50">{tier.range}</div>
                  </div>
                  <div data-host-listings={tier.hostListings} className="min-w-0">
                    <div className="text-xs uppercase tracking-wide text-ink/50">{HOST_LISTINGS_LABEL}</div>
                    <div className="mt-1 text-2xl font-bold leading-none tabular-nums text-ink">{tierCountText(tier.hostListings)}</div>
                    <div className="mt-1 text-xs text-ink/50">{sharePercent(tier.hostListingShare)} of listings</div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-500/20" aria-hidden="true">
                      <div
                        className="h-full rounded-full bg-sky-500/70"
                        style={{ width: `${hostWidth.toFixed(1)}%`, minWidth: tier.hostListings > 0 ? "6px" : 0 }}
                      />
                    </div>
                  </div>
                  <div data-payee-groups={tier.payeeGroups} className="min-w-0">
                    <div className="text-xs uppercase tracking-wide text-ink/50">{PAYEE_GROUPS_LABEL}</div>
                    <div className="mt-1 text-2xl font-bold leading-none tabular-nums text-ink">{tierCountText(tier.payeeGroups)}</div>
                    <div className="mt-1 text-xs text-ink/50">{sharePercent(tier.payeeGroupShare)} of groups</div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-500/20" aria-hidden="true">
                      <div
                        className="h-full rounded-full bg-amber-500/70"
                        style={{ width: `${groupWidth.toFixed(1)}%`, minWidth: tier.payeeGroups > 0 ? "6px" : 0 }}
                      />
                    </div>
                  </div>
                  <div
                    data-active-payee-groups={tier.activePayeeGroups}
                    data-active-share={tier.activeShare === null ? "n/a" : String(tier.activeShare)}
                    className="col-span-2 min-w-0 sm:col-span-1"
                  >
                    <div className="text-xs uppercase tracking-wide text-ink/50">active share</div>
                    <div className="mt-1 text-2xl font-bold leading-none tabular-nums text-ink">{sharePercent(tier.activeShare)}</div>
                    <div className="mt-1 text-xs leading-relaxed text-ink/60">
                      {tierCountText(tier.activePayeeGroups)} of {tierCountText(tier.payeeGroups)} {PAYEE_GROUPS_LABEL} active
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-ink/50" data-price-tier-method>
          <strong>Method and dates.</strong> {PRICE_TIERS.method.join} {PRICE_TIERS.method.grouping} {PRICE_TIERS.method.unmatched}{" "}
          In this join {tierCountText(PRICE_TIERS.population.matchedHostListings)} of {tierCountText(PRICE_TIERS.population.pricedHostListings)}{" "}
          host listings matched the {PRICE_TIERS.source.snapshotDate} capture ({tierCountText(PRICE_TIERS.population.unmatchedHostListings)} unmatched,
          kept as {tierCountText(PRICE_TIERS.population.unmatchedPayeeGroups)} inactive singleton groups; {tierCountText(PRICE_TIERS.population.matchedHostListings)}{" "}
          matched listings collapse into {tierCountText(PRICE_TIERS.population.matchedPayeeGroups)} identical-figure groups). Prices are the cheapest
          priced endpoint per host listing from the provider record captured {PRICE_TIERS.source.providerCaptureDate} and read{" "}
          {PRICE_TIERS.source.priceDetailReadOn}; activity is from the {PRICE_TIERS.source.snapshotDate} capture. The two dates are shown
          separately rather than calling price and activity one snapshot.
        </p>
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
                <th className="py-2 pr-4 font-normal align-top">method</th>
                <th className="py-2 pr-4 font-normal align-top">endpoint</th>
                <th className="py-2 font-normal align-top">price per call</th>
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
          <table className="w-full border-collapse text-sm" data-facilitator-inputs>
            <caption className="pb-2 text-left text-xs text-ink/50">
              Every input carries the URL it was read from and the date it was read. No constant enters this block without
              both; <code>scripts/gen-facilitator-costs.mjs --check</code> fails the record if one loses either.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">input</th>
                <th className="py-2 pr-4 font-normal">value</th>
                <th className="py-2 pr-4 font-normal">source</th>
                <th className="py-2 font-normal">date read</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">facilitator sentence</td>
                <td className="py-2 pr-4">verbatim above</td>
                <td className="py-2 pr-4 break-all">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.quote.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.quote.url}
                  </a>
                </td>
                <td className="py-2">{FACILITATOR_COSTS.quote.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">Base gas price, spot (<code className="rounded bg-ink/5 px-1 py-0.5 text-xs">eth_gasPrice</code>)</td>
                <td className="py-2 pr-4 tabular-nums">{wei(FACILITATOR_COSTS.gas.spotWei)}</td>
                <td className="py-2 pr-4 break-all">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.gas.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.gas.url}
                  </a>
                </td>
                <td className="py-2">{FACILITATOR_COSTS.gas.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4" data-population="blocks sampled">
                  Base gas price, p50 / p95 (<code className="rounded bg-ink/5 px-1 py-0.5 text-xs">eth_feeHistory</code>, {FACILITATOR_COSTS.gas.blocksSampled.toLocaleString("en-US")}{" "}
                  blocks)
                </td>
                <td className="py-2 pr-4 tabular-nums">
                  {wei(FACILITATOR_COSTS.gas.p50Wei)} / {wei(FACILITATOR_COSTS.gas.p95Wei)}
                </td>
                <td className="py-2 pr-4 break-all">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.gas.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.gas.url}
                  </a>
                </td>
                <td className="py-2">{FACILITATOR_COSTS.gas.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">ETH/USD, spot</td>
                <td className="py-2 pr-4 tabular-nums">${FACILITATOR_COSTS.ethUsd.value.toLocaleString("en-US")}</td>
                <td className="py-2 pr-4 break-all">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.ethUsd.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.ethUsd.url}
                  </a>
                </td>
                <td className="py-2">{FACILITATOR_COSTS.ethUsd.readOn}</td>
              </tr>
              <tr className="border-t border-ink/10">
                <td className="py-2 pr-4">gas per settlement (planning figure)</td>
                <td className="py-2 pr-4 tabular-nums">
                  {FACILITATOR_COSTS.gasPerSettlement.value.toLocaleString("en-US")} gas
                  <span className="block text-xs text-ink/40">
                    rounded up from {FACILITATOR_COSTS.gasPerSettlement.measuredGasUsed.toLocaleString("en-US")} gas measured
                    in a USDC transfer
                  </span>
                </td>
                <td className="py-2 pr-4 break-all">
                  <a className="text-deep hover:underline" href={FACILITATOR_COSTS.gasPerSettlement.url} rel="noopener noreferrer">
                    {FACILITATOR_COSTS.gasPerSettlement.url}
                  </a>
                  <a
                    className="block text-xs text-deep hover:underline"
                    href={`https://basescan.org/tx/${FACILITATOR_COSTS.gasPerSettlement.sampleTxHash}`}
                    rel="noopener noreferrer"
                  >
                    sample tx {FACILITATOR_COSTS.gasPerSettlement.sampleTxHash.slice(0, 10)}&hellip;
                  </a>
                </td>
                <td className="py-2">{FACILITATOR_COSTS.gasPerSettlement.readOn}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <h3 className="mt-8 text-lg font-bold tracking-tight text-ink">Break-even over the sampled blocks, with the percentile and multiplier named</h3>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-population="blocks sampled">
          The break-even price is the fee itself: a call priced there returns zero before any provider margin. At the{" "}
          <strong>p50</strong> of the {FACILITATOR_COSTS.gas.blocksSampled.toLocaleString("en-US")}-block sample and a{" "}
          <strong>1&times;</strong> multiplier, it is <strong>{usdAmount(breakEvenUsd(FACILITATOR_COSTS, { gasPercentile: 50, multiplier: 1 }))}</strong>.
          The p95 of the same {FACILITATOR_COSTS.gas.blocksSampled.toLocaleString("en-US")}-block sample is {wei(FACILITATOR_COSTS.gas.p95Wei)}, a break-even of{" "}
          <strong>{usdAmount(breakEvenUsd(FACILITATOR_COSTS, { gasPercentile: 95, multiplier: 1 }))}</strong> at 1&times;. The
          multipliers below are stress cases, not a spot quote: the model carries the percentile of the sampled blocks and the multiplier so a
          later gas spike cannot be mistaken for the fee.
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm" data-facilitator-break-even>
            <caption className="pb-2 text-left text-xs text-ink/50" data-population="blocks sampled">
              Break-even at the p50 of the same {FACILITATOR_COSTS.gas.blocksSampled.toLocaleString("en-US")}-block sample under four multipliers. “Providers below” compares the{" "}
              {facilitatorBelow.rows[0]?.total.toLocaleString("en-US")} priced providers quoted on{" "}
              {PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date"} — a dated price population, not a current
              claim about who is losing money.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">percentile of the sampled blocks</th>
                <th className="py-2 pr-4 font-normal">multiplier</th>
                <th className="py-2 pr-4 font-normal">gas price</th>
                <th className="py-2 pr-4 font-normal">break-even price</th>
                <th className="py-2 font-normal">priced providers below</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {facilitatorBelow.rows.map((row) => (
                <tr key={row.multiplier} className="border-t border-ink/10" data-population="blocks sampled">
                  <td className="py-2 pr-4">p50</td>
                  <td className="py-2 pr-4 tabular-nums">{row.multiplier}&times;</td>
                  <td className="py-2 pr-4 tabular-nums">{wei(FACILITATOR_COSTS.gas.p50Wei)}</td>
                  <td className="py-2 pr-4 tabular-nums font-semibold">{usdAmount(row.threshold)}</td>
                  <td className="py-2 tabular-nums">
                    {row.below.toLocaleString("en-US")} of {row.total.toLocaleString("en-US")} (
                    {row.share === null ? "—" : `${(row.share * 100).toFixed(2)}%`})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="mt-8 text-lg font-bold tracking-tight text-ink">The fee against the call, 0.1&cent; to 5&cent;</h3>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-population="blocks sampled">
          Margin is the call price minus the fee at the p50 gas price. A negative margin means the fee is larger than the
          call. The <strong>1&times;</strong> column is the quoted fee; <strong>10&times;</strong>, <strong>30&times;</strong>{" "}
          and <strong>100&times;</strong> are the same gas move applied, which is why the low end of the price index turns
          negative first.
        </p>
        <div className="mt-4 max-h-[32rem] overflow-auto">
          <table className="w-full border-collapse text-sm" data-facilitator-margin-table>
            <caption className="pb-2 text-left text-xs text-ink/50">
              Rows are call prices from 0.1&cent; to 5&cent;; columns are the margin at each multiplier. All values derive
              from the inputs above, rounded for display.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">call price</th>
                <th className="py-2 pr-4 font-normal">fee at 1&times;</th>
                <th className="py-2 pr-4 font-normal">margin at 1&times;</th>
                <th className="py-2 pr-4 font-normal">margin at 10&times;</th>
                <th className="py-2 pr-4 font-normal">margin at 30&times;</th>
                <th className="py-2 font-normal">margin at 100&times;</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {facilitatorMargins.map((row) => (
                <tr key={row.priceUsd} className="border-t border-ink/10">
                  <td className="py-1.5 pr-4 tabular-nums">{usdAmount(row.priceUsd, 4)}</td>
                  <td className="py-1.5 pr-4 tabular-nums">{usdAmount(row.feeOne)}</td>
                  <td className="py-1.5 pr-4 tabular-nums">{usdAmount(row.marginOne)}</td>
                  <td className="py-1.5 pr-4 tabular-nums">{usdAmount(row.marginTen)}</td>
                  <td className="py-1.5 pr-4 tabular-nums">{usdAmount(row.marginThirty)}</td>
                  <td className="py-1.5 tabular-nums">{usdAmount(row.marginHundred)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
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
                <th className="py-2 pr-4 font-normal align-top">figure</th>
                <th className="py-2 pr-4 font-normal align-top">value · source file · date read</th>
                <th className="py-2 font-normal align-top">state</th>
              </tr>
            </thead>
            <tbody className="text-ink/75">
              {PROVENANCE_ROWS.map((row) => (
                <tr key={row.id} className="border-t border-ink/10" data-population={row.basis}>
                  <td className="py-2 pr-4 align-top">{row.figure}</td>
                  <td className="py-2 pr-4 align-top">
                    <strong className="tabular-nums">{row.valueDisplay}</strong> · {row.file} ·{" "}
                    <span className="whitespace-nowrap">read {row.dateRead}</span>
                  </td>
                  <td className="py-2 align-top">{row.state}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-ink/70">
          <strong>{UNVERIFIED_ELSEWHERE}.</strong> {UNVERIFIED_ELSEWHERE_BASIS} The Oklahoma figures carry the same
          discipline: <strong>{OKLAHOMA_UNVERIFIED_ELSEWHERE}.</strong>
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70" data-open-data-route>
          <strong>Why there is no second state here.</strong> {OPEN_DATA_ROUTE_UNMEASURED}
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
                <th className="py-2 pr-4 font-normal align-top">host</th>
                <th className="py-2 pr-4 font-normal align-top">page price</th>
                <th className="py-2 pr-4 font-normal align-top">state</th>
                <th className="py-2 font-normal align-top">why withheld</th>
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
                <th className="py-2 pr-4 font-normal align-top">host</th>
                <th className="py-2 pr-4 font-normal align-top">resource</th>
                <th className="py-2 pr-4 font-normal align-top">402 price</th>
                <th className="py-2 pr-4 font-normal align-top">page says (aid only)</th>
                <th className="py-2 pr-4 font-normal align-top">read</th>
                <th className="py-2 font-normal align-top">page vs 402</th>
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
          never been checked were fetched once each at their listed path on {displayDate(UNVISITED_PROBE.probeDate)} (NZDT);
          {" "}{UNVISITED_PROBE.probeSummary.answered402.toLocaleString("en-US")} answered a 402 in total
          {UNVISITED_PROBE.reprobe
            ? `, including ${UNVISITED_PROBE.reprobe.answered.toLocaleString("en-US")} of the ${UNVISITED_PROBE.reprobe.rowsProbed.toLocaleString("en-US")} no-answer rows re-probed on ${displayDate(UNVISITED_PROBE.reprobe.on)} with a 2\u2011second per-address budget`
            : ""}
          . A probe that failed keeps its status in the committed artefact and is counted as checked-not-reachable,
          not silently removed; a host with no HTTP answer is labelled &quot;no answer on {displayDate(UNVISITED_PROBE.probeSummary.noAnswerOn)}&quot;.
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
          recorded answer, the sampled number is a 402 seen on {displayDate(UNVISITED_PROBE.probeDate)}, and the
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
          The percentile columns above are the <strong>market&apos;s</strong>, over every priced host listing. The split{" "}
          <strong>by category</strong> is the part still missing: the upstream feed carries no
          category, and ours is derived in the repository from resource paths that feed does not publish, so the split waits on a host→category map rather than being
          guessed here — and a number invented to fill the column is the exact defect this project keeps fixing.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink/70">
          The fix is to capture per-category percentiles over priced host listings in the daily row — one field per category — and the series becomes a real index the day after. Until then this page shows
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

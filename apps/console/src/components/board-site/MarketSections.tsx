import Link from "next/link";
import {
  PROBE_SNAPSHOT_DATE,
  formatAgo,
  formatUtc,
  formatValuePerTransfer,
  type MarketRow,
  type MarketView,
} from "@/lib/board-model";
import { marketHostOperatorHeader, OPERATOR_RULE_DISCLOSURE } from "@/lib/market-operators";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import { MARKET, MARKET_NOTE, marketCounts, marketSources } from "@/lib/listings";
import MARKET_HEADER from "@/lib/market-header.generated.json";
import CENSUS from "@/lib/census.generated.json";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import { MARKET_LIVENESS, marketLivenessSentences } from "@/lib/market-liveness";
import {
  liveFlag,
  liveFlagLabel,
  liveFlagSentence,
  livenessLabel,
  livenessVerdict,
  staleCohortShort,
  type LivenessVerdict,
} from "@/lib/observatory-freshness";
import R152_COVERAGE from "@/lib/r152-coverage.json";
import { organicForCommittedCapture, type OrganicFigures } from "@/lib/market-organic";
import { ReportedOrganicFigures } from "@/components/MarketObservatoryPanel";
import { hasRouteHost } from "@/lib/board-route-hosts";
import { routeHostPath } from "@/lib/board-site";
import { discoveryIndexScaleSentence } from "@/lib/discovery-index";
import { X402ShareFigure } from "@/components/X402ShareFigure";
import { X402ShareSeries } from "@/components/X402ShareSeries";
import { X402StatsParityPanel } from "@/components/X402StatsParityPanel";
import { CoverageLabel } from "@/components/CoverageLabel";
import { HostPayeeCensusPanel } from "@/components/board-site/HostPayeeCensusPanel";
import { DiscoveryIndexPanel } from "@/components/board-site/DiscoveryIndexPanel";
import { CoverageLine } from "@/components/board-site/CoverageLine";
import { PaidFreePanel } from "@/components/board-site/PaidFreePanel";
import { DirectoryIncomeTable } from "@/components/board-site/DirectoryIncomeTable";
import { MarketShapeCurve } from "@/components/board-site/MarketShapeCurve";
import { MarketRankings } from "@/components/board-site/MarketRankings";
import { PayerOverlapTop8 } from "@/components/board-site/PayerOverlapTop8";
import { MarketTrendPanel } from "@/components/board-site/MarketTrendPanel";
import { NonFleetBuyerClassPanel } from "@/components/board-site/NonFleetBuyerClassPanel";
import { DemandGapsSection } from "@/components/board-site/DemandGapsSection";
import { OperatorPayeeViewPanel } from "@/components/board-site/OperatorPayeeViewPanel";
import { FacilitatorSettlingPanel } from "@/components/FacilitatorSettlingPanel";
import { SourceLegend } from "@/components/board-site/SourceLegend";
import { OBSERVATORY_CAPTURE_DATE, marketSourceLegend } from "@/lib/board-source";
import { MppOfferPanel } from "@/components/board-site/MppOfferPanel";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { InflowBandPanel } from "@/components/board-site/InflowBandPanel";
import { REPEAT_SOURCE, formatRepeatShare, payerMixForHost } from "@/lib/market-repeat-payers";
import { INFLOW_CAVEAT, INFLOW_LABEL } from "@/lib/market-inflow";
import {
  COMMITTED_OBSERVATORY_COVERAGE,
  OBSERVATORY_INCOME_SOURCE_SENTENCE,
  OBSERVATORY_UNREAD_CHAINS_LABEL,
  indexPathCoverage,
  sellerCoverage,
} from "@/lib/network-coverage";
import { HostCoveragePanel } from "@/components/board-site/HostCoveragePanel";

/**
 * **#1093: the market tab's complete content, legend first.**
 *
 * Every figure on this tab is either the observatory's reported capture or our own Base-mainnet settlements index;
 * `SourceLegend` sits above the first figure so a reader (and the board-source-labels test) can see which. The page
 * renders this component, not a second copy of the list, so the legend cannot drift away from the tab.
 */
export function MarketTabContent({
  market,
  testnetSettled,
  order = "settlements",
}: {
  market: MarketView;
  testnetSettled?: number | null;
  order?: "settlements" | "networks";
}) {
  return (
    <>
      <SourceLegend
        tab="market"
        source="observatory"
        text={marketSourceLegend(market.source.capturedOn)}
        capturedAt={OBSERVATORY_CAPTURE_DATE}
      />
      <MarketMethodNote market={market} testnetSettled={testnetSettled} />
      {/* #1273 / rule 48 — the dated trend beside the level, before the ranking tables. */}
      <MarketTrendPanel />
      <DiscoveryIndexPanel />
      <CoverageLine />
      {/* #1535: the declared free list stays beside the paid resources[], never folded into it. */}
      <PaidFreePanel />
      <MarketRankings />
      <InflowBandPanel />
      <PayerOverlapTop8 />
      <MarketShapeCurve />
      <LastHourStrip market={market} />
      <RaceStrip market={market} />
      <MarketTable market={market} order={order} />
      <DirectoryIncomeTable />
      {/* #1851 / R810: the non-fleet buyers as a market class — multi-seller buyers, not a fleet or one-off. */}
      <NonFleetBuyerClassPanel />
      <FacilitatorSettlingPanel methodHref="/method" />
      <DemandGapsSection />
      <MarketCoverage market={market} />
    </>
  );
}
import { censusEndpointCountFor, publishedRoutesSentence } from "@/lib/published-routes";
import { partnerAppRelationSentence } from "@/lib/partner-apps";

/** `$24,831.12` — income as the observatory publishes it, with its own source beside it. */
function money(value: number | null): string {
  if (value === null) return "unknown";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function count(value: number | null): string {
  if (value === null) return "unknown";
  return value.toLocaleString("en-US");
}

/** A share of a whole, to one decimal. A missing denominator is "not measured", never 0.0%. */
function share(part: number, whole: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return "not measured";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

/**
 * **#926: the R152 coverage sweep, quoted rather than recomputed.**
 *
 * The sweep ran once on 2026-12-06 and counted the whole set — the operator's `docs/research/r152-the-full-sweep-and-the-prefix-bias.md`,
 * with the row counts in `docs/state/host-sweep-2026-12-06.json` (`sourceTotal`, `fetched`, `complete`). Those counts live in
 * `@/lib/r152-coverage.json` with that provenance, not in this file, because a count typed into board copy is the
 * failure `scripts/check-board-numbers.mjs` exists to catch (#board-traceable).
 *
 * The `5,113` is also the observatory `providers` figure in the capture this tab dates 2026-12-06, so the two dates agree.
 * The prefix samples R145/R150 estimated 1,450 and 1,130 sellers from the first 300 and 1,404 rows; the full set says
 * 2,361, because the list is ordered by operator size. That is why the block says "not a sample".
 */

/**
 * The market tab's default table (#598). Every figure comes from the committed listings snapshot; the last column is
 * the only one joined to our own `events` index, and it says `unknown` when no payee is known rather than `0`.
 */
/**
 * Two orders, both stated (#609). The default is the ranking fact — settlements in the window. The second is **networks**, which is an *association* and never
 * advice: a seller that accepts on five networks is not a better seller, it is a seller that accepts on five networks. The caption changes with the order so a
 * reader cannot mistake one for the other.
 */
/**
 * The three-second answer (#605): **has anything settled in the last hour?**
 *
 * Two states, never a spinner: "something did" names the sellers and when, and "nothing did" says so with the time of the check. An empty strip that means
 * silence is the failure this exists to prevent — a visitor must be able to tell quiet from broken.
 */
export function LastHourStrip({ market }: { market: MarketView }) {
  const { settledLastHour, hot } = market.summary;
  if (settledLastHour === 0) {
    return (
      <div className="board-last-hour board-last-hour-quiet" data-source="settlements-index" data-captured-at={formatUtc(market.now).slice(0, 10)}>
        <strong>Nothing settled in the last hour</strong>
        <span>
          — in the settlements we can attribute, checked {new Date(market.now).toISOString().replace("T", " ").slice(0, 16)} UTC. Hosts we cannot attribute
          are not counted here, and that is a gap in our join, not a quiet market.
        </span>
      </div>
    );
  }
  return (
    <div className="board-last-hour" data-source="settlements-index" data-captured-at={formatUtc(market.now).slice(0, 10)}>
      <strong>
        {settledLastHour} host{settledLastHour === 1 ? "" : "s"} settled in the last hour
      </strong>
      <span>
        {hot.map((seller) => (
          <span key={seller.host} className="board-last-hour-item">
            {hasRouteHost(seller.host) ? (
              <a href={routeHostPath(seller.host)}>{seller.host}</a>
            ) : (
              <a href={`https://${seller.host}`} rel="nofollow noopener">
                {seller.host}
              </a>
            )}
            {seller.lastAt ? ` · ${new Date(seller.lastAt).toISOString().slice(11, 16)} UTC` : ""}
          </span>
        ))}
      </span>
    </div>
  );
}

/**
 * **The race, stated as a race** (#631).
 *
 * A leaderboard without a leader is a table. This names who holds the last hour, by how much, and when their run began — the three things a seller needs to know
 * what passing them would take. When nobody has settled, it says that instead of rendering an empty crown, and it names the join's limitation every time.
 */
export function RaceStrip({ market }: { market: MarketView }) {
  const king = market.summary.king;
  if (!king) {
    return (
      <div className="board-race board-race-quiet" data-source="settlements-index" data-captured-at={formatUtc(market.now).slice(0, 10)}>
        <strong>No leader</strong>
        <span>
          — nobody we can attribute has settled in the last hour, checked {new Date(market.now).toISOString().replace("T", " ").slice(0, 16)} UTC. A host whose payee
          we never recorded cannot take the lead here, which is a gap in our join rather than a quiet market.
        </span>
      </div>
    );
  }
  return (
    <div className="board-race" data-source="settlements-index" data-captured-at={formatUtc(market.now).slice(0, 10)}>
      <strong>
        Leading:{" "}
        {hasRouteHost(king.host) ? (
          <a href={routeHostPath(king.host)}>{king.host}</a>
        ) : (
          <a href={`https://${king.host}`} rel="nofollow noopener">
            {king.host}
          </a>
        )}
      </strong>
      <span>
        {king.settlementsLastHour} settlement{king.settlementsLastHour === 1 ? "" : "s"} in the last hour
        {king.runnerUp ? `, ${king.gap} ahead of ${king.runnerUp}` : ", with no runner-up"}
        {king.since ? ` · run began ${new Date(king.since).toISOString().slice(11, 16)} UTC` : ""}
      </span>
    </div>
  );
}

/**
 * The page's reported/organic pair, read from the committed capture — never fetched at request time (#671).
 * The cut needs the typed window in seconds; a snapshot missing it renders "window unknown" (#1059).
 */
const SNAPSHOT_WINDOW_SECONDS = (SNAPSHOT as { window_seconds?: unknown }).window_seconds;
const COMMITTED_ORGANIC: OrganicFigures | null =
  typeof SNAPSHOT_WINDOW_SECONDS === "number" && Number.isFinite(SNAPSHOT_WINDOW_SECONDS) && SNAPSHOT_WINDOW_SECONDS > 0
    ? organicForCommittedCapture((SNAPSHOT as { income7dUsd: { countedUsd: number } }).income7dUsd.countedUsd, SNAPSHOT_WINDOW_SECONDS)
    : null;

export function MarketTable({
  market,
  order = "settlements",
  captureDate = MARKET.generatedAt.slice(0, 10),
}: {
  market: MarketView;
  order?: "settlements" | "networks";
  /** The listings capture the live flags are read against. */
  captureDate?: string;
}) {
  const rows =
    order === "networks"
      ? [...market.rows].sort((a, b) => b.networks.length - a.networks.length || (b.settlements7d ?? 0) - (a.settlements7d ?? 0)).slice(0, 25)
      : market.rows.slice(0, 25);
  /** The request-time read date for our settlements join — not an observatory capture. */
  const readOn = formatUtc(market.now).slice(0, 10);
  const liveFlags = market.rows.map((row) => liveFlag(row.live, row.checkedAt, captureDate));
  /**
   * **The pair is printed together, or not at all (#1083).** `marketHostOperatorHeader` returns `null` when the operator count is missing, so the header can
   * never fall back to a host count alone — a number that reads as a seller count on its own, which is the defect #625 fixed one level up.
   */
  const operatorSummary = market.summary.operatorSummary;
  const operatorHeader = marketHostOperatorHeader(operatorSummary);
  return (
    <section className="board-section" aria-labelledby="market-heading">
      <div className="board-section-head">
        <h2 id="market-heading">The full host-listing table — ranked by each host&apos;s reported transfers</h2>
        {/*
          #1092 / R299: the total is a sum over per-host windows. Print the spread beside it, from the same
          generated artifact the total comes from; never substitute a row count for the stale share.
        */}
        <span className="board-section-sub" data-market-window-spread style={{ display: "block" }}>
          {MARKET_HEADER.header}
        </span>
        {operatorHeader && operatorSummary ? (
          <span className="board-section-sub" style={{ display: "block" }} data-source="observatory" data-captured-at={market.source.capturedOn}>
            <strong>{operatorHeader.text}</strong> — {OPERATOR_RULE_DISCLOSURE}; <strong>or</strong> two hostnames with identical{" "}
            <code title={TRANSFERS_INDEX_LABEL}>transfers7d</code> and <code>income7dUsd</code> and a shared payee or hostname stem. Largest:{" "}
            {operatorSummary.top.map((o, i) => (
              <span key={o.operator}>
                {i > 0 ? " · " : ""}
                <code style={{ fontSize: 12 }}>{o.operator}</code> {o.hostnames} hostname{o.hostnames === 1 ? "" : "s"}
              </span>
            ))}
          </span>
        ) : null}
        <span
          className="board-section-sub"
          data-network-coverage="board.settlements"
          data-coverage-kind={COMMITTED_OBSERVATORY_COVERAGE.kind}
          data-source="observatory"
          data-captured-at={market.source.capturedOn}
        >
          {order === "networks" ? (
            <>
              sorted by networks accepted — an association, not advice · {market.summary.marketSellers.toLocaleString("en-US")} settled host listings
            </>
          ) : (
            <>
              ranked by each host&apos;s reported transfers · capture {market.source.capturedOn} ·{" "}
              <span data-figure="board.settledListings">{market.summary.marketSellers.toLocaleString("en-US")} settled host listings</span>
              {market.summary.excludedFromRanking ? (
                <>
                  {" "}
                  · {market.summary.excludedFromRanking} host listing{market.summary.excludedFromRanking === 1 ? "" : "s"} kept out of the ranking as a facilitator
                  settlement address
                </>
              ) : null}
            </>
          )}
        </span>
      </div>
      <p className="board-note" data-discovery-index-scale>
        {discoveryIndexScaleSentence(marketCounts().total)}
      </p>
      <p className="board-note">
        <strong>Network coverage.</strong> Settlements, addresses and income in this table are{" "}
        <strong>{COMMITTED_OBSERVATORY_COVERAGE.label}</strong> — {COMMITTED_OBSERVATORY_COVERAGE.statement}. The{" "}
        <strong>Networks</strong> column is what each host advertises, not the chain the transfers landed on; the{" "}
        <strong>Our index 7d</strong> column is <strong>{indexPathCoverage().label}</strong>. No figure in this table is
        a chain-complete market total. <strong>Addresses 7d</strong> is a count of the distinct addresses that paid the
        seller, not buyers: R81 traced ax1&apos;s top addresses on-chain: every one sent only to ax1, and none of the
        top four had received any USDC in the 24 hours before that read — pre-funded single-purpose addresses, which
        is why the column counts addresses. <strong>Address concentration</strong> is a different window and a
        different denominator: it is the top-1 and top-10 address share of transfers in the committed 6-hour
        on-chain sample, and a host outside that sample reads <strong>not measured</strong>, never 0.
      </p>
      <p className="board-note" data-income-repeat-sentence>
        <strong>Income is per payee, not per host.</strong> {INCOME_REPEAT_WARNING}
      </p>
      <p className="board-note" data-live-check-age data-check-age-not-risk>
        <strong>Read the flag with the age of its check.</strong> {liveFlagSentence(liveFlags, captureDate)}
      </p>
      <p className="board-note" data-value-per-transfer>
        <strong>USDC inflow per transfer is not size.</strong> It is USDC inflow ÷ transfers for the same host listing. Ranking by
        transfers rewards the cheapest price tier — the three cheapest hosts price at exactly <strong>$0.001 a call</strong>{" "}
        — so the top of this table can be a metered utility rather than a large business. <strong>$0.001</strong> is a
        metered utility, <strong>$0.02</strong> a normal API, <strong>$1.15</strong> a product; the column says which kind
        of business a row looks like, not how big it is. APIs and hosts are different units — a host's price is what one
        caller pays per request, and a host count is how many sellers we probed; they are not the same measure. A row with
        no transfers has no inflow per transfer and says <strong>unknown</strong> rather than <strong>$0.00</strong>.
      </p>
      <p className="board-note" data-inflow-caveat>
        <strong>{INFLOW_LABEL}, not x402 revenue.</strong> {INFLOW_CAVEAT}.
      </p>
      <ReportedOrganicFigures figures={COMMITTED_ORGANIC} />
      <X402ShareFigure />
      <X402ShareSeries />
      <X402StatsParityPanel />
      <p className="board-table-scroll-hint">Scroll the table sideways to see every column →</p>
      <div className="board-table-wrap">
        <table className="board-table">
          <thead>
            <tr>
              <th scope="col" data-source="observatory" data-captured-at={market.source.capturedOn}>#</th>
              <th scope="col">Host listing</th>
              <th scope="col" data-figure="board.settlements7d" title="The observatory's source-reported 7-day transfer field, chain undocumented — no per-chain split.">
                Settlements 7d
              </th>
              <th scope="col" data-figure="board.addresses7d" title="Distinct addresses that paid the seller in the observatory's source-reported, chain-undocumented 7-day window; an address is not a buyer.">
                Addresses 7d
              </th>
              <th
                scope="col"
                data-figure="board.addressConcentration"
                style={{ whiteSpace: "normal", minWidth: "18ch" }}
                title="Top-1 and top-10 address share of the seller's transfers in the committed 6-hour eth_getLogs sample. A host outside the sample reads not measured, never 0; an address is not a buyer."
              >
                Address concentration · 6 hours
                <span style={{ display: "block", fontSize: 10.5, fontWeight: 400, lineHeight: 1.5, color: "#b6bdcb" }}>
                  top-1 / top-10 address share of transfers
                  <span style={{ display: "block" }}>6-hour sample to {REPEAT_SOURCE.captureDate}</span>
                </span>
              </th>
              <th scope="col" data-figure="board.income7d" title="The payee's own 7-day USDC inflow, repeated on every host that shares the payee — one payee's inflow shown per host, not one figure per host and not a chain-complete market total." data-network-coverage="board.income" data-coverage-kind={COMMITTED_OBSERVATORY_COVERAGE.kind}>
                Payee&apos;s {INFLOW_LABEL} 7d
              </th>
              <th
                scope="col"
                title="USDC inflow 7d ÷ transfers 7d for the same host listing. A price-shaped figure, not a size measure: $0.001 is a metered utility, $0.02 a normal API, $1.15 a product. Above the advertised price, the inflow is larger than x402 payments at that price. unknown when there were no transfers."
              >
                {INFLOW_LABEL} / transfer
              </th>
              <th scope="col" title="The networks the observatory reports for this host listing. Base mainnet is highlighted.">
                Networks
              </th>
              <th
                scope="col"
                title="Settlements in our own Base-mainnet events index in the same 7 days, joined by lower-cased payee. unknown means we have no payee for this host."
                data-figure="board.index7d"
                data-network-coverage="board.index"
                data-coverage-kind="base-only"
              >
                Our index 7d · Base only
              </th>
              <th
                scope="col"
                title={`The observatory's live flag at its last check, with the age of that check. ${staleCohortShort()} It is not a prediction of what the host answers now; a check older than 7 days is a stale confidence marker, never a down state. Down is only a failed probe or a 5xx last check.`}
              >
                Live · checked
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <MarketRowView
                key={row.host}
                row={row}
                now={market.now}
                capturedOn={market.source.capturedOn}
                readOn={readOn}
                liveCaptureDate={captureDate}
              />
            ))}
          </tbody>
        </table>
      </div>
      <p className="board-note">{MARKET_NOTE}</p>
      {market.summary.sellerCohorts ? (
        <p className="board-note" data-partner-apps>
          <strong>Seller cohorts.</strong> {market.summary.sellerCohorts.hostListings.toLocaleString("en-US")} settled host
          listings = {market.summary.sellerCohorts.cohorts.toLocaleString("en-US")} independent seller cohorts — partner
          apps count in their Console&apos;s cohort once, not as a second independent seller. {partnerAppRelationSentence()}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The seller's top-1 and top-10 address share (#1100), from the committed six-hour sample.
 *
 * The window is the sample's own label, never the table's 7-day window: `payers7d` is a 7-day count,
 * while these two shares are a 6-hour eth_getLogs measurement of *transfers*. A host outside the
 * sample says `not measured`, never 0%; a measured host with no transfers says so instead of
 * pretending its shares are 0. An address is not a buyer.
 */
function AddressShareCell({ host }: { host: string }) {
  const mix = payerMixForHost(host);
  const windowLabel = REPEAT_SOURCE.windowLabel;
  if (!mix || mix.status !== "measured") {
    return (
      <span
        className="board-route"
        data-address-share="not measured"
        style={{ display: "block", fontSize: 10.5, lineHeight: 1.5 }}
        title={mix?.reason ?? "this host is not in the committed per-address sample"}
      >
        not measured
      </span>
    );
  }
  if (mix.distinctPayers === 0 || mix.topPayerShare === null || mix.topTenShare === null) {
    return (
      <span
        className="board-route"
        data-address-share="measured-no-transfers"
        data-address-share-window={windowLabel}
        style={{ display: "block", fontSize: 10.5, lineHeight: 1.5 }}
        title={`the ${windowLabel} scan ran on this host and found no transfer from a paying address — not a claim of zero customers`}
      >
        no transfers in {windowLabel}
      </span>
    );
  }
  return (
    <span
      className="board-route"
      data-address-share="measured"
      data-address-share-window={windowLabel}
      data-address-share-top-1={mix.topPayerShare.toFixed(4)}
      data-address-share-top-10={mix.topTenShare.toFixed(4)}
      style={{ display: "block", fontSize: 10.5, lineHeight: 1.5 }}
      title={`${windowLabel} sample ending ${REPEAT_SOURCE.windowToIso}: the top address took ${formatRepeatShare(mix.topPayerShare)} of the seller's transfers and the top 10 addresses took ${formatRepeatShare(mix.topTenShare)}; ${(mix.distinctPayers as number).toLocaleString("en-US")} distinct addresses in the sample. An address is not a buyer; this is ${windowLabel}, not the 7-day count.`}
    >
      <span style={{ display: "block" }}>top-1 address share of transfers {formatRepeatShare(mix.topPayerShare)}</span>
      <span style={{ display: "block" }}>top-10 address share of transfers {formatRepeatShare(mix.topTenShare)}</span>
      <span style={{ display: "block" }}>
        {windowLabel} to {REPEAT_SOURCE.captureDate}
      </span>
    </span>
  );
}

/**
 * The address mix beside the income (#1813): one-off vs repeat and transfers per address, from the
 * committed six-hour sample. The top-1 and top-10 concentration shares live in the Address
 * concentration column (#1100), so the same measurement is not published under two labels. A host
 * the sample did not measure says so with its reason instead of printing a zero, and the reading line
 * stops a small address count from reading as a customer count.
 */
function AddressMixCell({ host }: { host: string }) {
  const mix = payerMixForHost(host);
  const windowLabel = REPEAT_SOURCE.windowLabel;
  if (!mix) {
    return (
      <span className="board-route" data-address-mix="absent" style={{ display: "block", fontSize: 10.5 }}>
        address mix not measured
      </span>
    );
  }
  if (mix.status !== "measured") {
    return (
      <span className="board-route" data-address-mix="not measured" style={{ display: "block", fontSize: 10.5 }} title={mix.reason ?? undefined}>
        address mix not measured
      </span>
    );
  }
  if (mix.distinctPayers === 0) {
    return (
      <span className="board-route" data-address-mix="measured" data-address-mix-addresses="0" style={{ display: "block", fontSize: 10.5 }}>
        address mix: no paying address in {windowLabel} · {REPEAT_SOURCE.captureDate}
      </span>
    );
  }
  return (
    <span
      className="board-route"
      data-address-mix="measured"
      data-address-mix-addresses={mix.distinctPayers ?? undefined}
      data-address-mix-transfers-per-address={mix.transfersPerPayer?.toFixed(1)}
      data-address-mix-window={windowLabel}
      data-address-mix-date={REPEAT_SOURCE.captureDate}
      style={{ display: "block", fontSize: 10.5 }}
      title={`${windowLabel} sample ending ${REPEAT_SOURCE.windowToIso}: ${mix.distinctPayers} paying addresses, ${(mix.transfersPerPayer as number).toFixed(1)} transfers per address. An address is not a buyer; top-1 and top-10 shares are in the Address concentration column.`}
    >
      address mix: {formatRepeatShare(mix.oneOffShare)} one-off · {(mix.transfersPerPayer as number).toFixed(1)} tx/address ·{" "}
      {windowLabel} to {REPEAT_SOURCE.captureDate}
    </span>
  );
}

/**
 * The live flag with the age of its check, stacked so the column stays narrow (#1912 / R819,
 * #1916 / R878).
 *
 * The flag is never printed alone. Three short lines share one cell: the verdict, the check date
 * with its age in days, and a `stale check` badge when the check is older than seven days. A stale
 * check is a **confidence marker**: `live (checked 30d ago)` is dimmed and carries the badge, never
 * `down`/`dead`. A row is `down` only when a probe failed or the last check answered 5xx. The badge
 * is words, not colour, so the warning survives a text browser and a greyscale screenshot; the
 * whole label is also in the `title` for a reader who only hovers.
 */
function LiveCheckCell({ verdict }: { verdict: LivenessVerdict }) {
  const flag = verdict.flag;
  const age =
    flag.ageDays === null ? null : flag.ageDays === 0 ? "same day" : flag.ageDays > 0 ? `${flag.ageDays}d old` : `${-flag.ageDays}d newer`;
  const flagLabel = liveFlagLabel(flag);
  const title = verdict.down
    ? `${flagLabel} · down: ${verdict.downReason === "probe-failed" ? "probe failed" : "last check 5xx"}`
    : flagLabel;
  return (
    <span
      className={`board-dim${flag.state === "stale" ? " board-live-stale" : ""}${verdict.down ? " board-live-down" : ""}`}
      data-live-flag={flag.live === null ? "none" : flag.live ? "true" : "false"}
      data-check-state={flag.state}
      data-checked-at={flag.checkedOn ?? ""}
      data-check-age-days={flag.ageDays ?? ""}
      data-stale-check={flag.state === "stale" ? "true" : "false"}
      data-liveness-state={verdict.state}
      data-down-reason={verdict.downReason ?? ""}
      title={title}
      style={{ display: "block", maxWidth: "20ch" }}
    >
      <span style={{ display: "block", whiteSpace: "nowrap" }}>{livenessLabel(verdict)}</span>
      <span style={{ display: "block", fontSize: 10.5, opacity: 0.8 }}>
        {flag.checkedOn ? `last checked ${flag.checkedOn}` : "no check date"}
        {age ? ` · ${age}` : ""}
      </span>
      {flag.state === "stale" ? (
        <span
          data-stale-check-badge="true"
          style={{
            display: "inline-block",
            marginTop: 2,
            padding: "0 4px",
            border: "1px solid currentColor",
            borderRadius: 3,
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
            color: "#ffd08a",
          }}
        >
          stale check
        </span>
      ) : null}
    </span>
  );
}

function MarketRowView({
  row,
  now,
  capturedOn,
  readOn,
  liveCaptureDate,
}: {
  row: MarketRow;
  now: number;
  capturedOn: string;
  readOn: string;
  liveCaptureDate: string;
}) {
  return (
    <tr data-row-key={row.host}>
      <td className="board-rank" data-source="observatory" data-captured-at={capturedOn}>
        {row.rank}
      </td>
      <td data-source="observatory" data-captured-at={capturedOn}>
        <a className="board-seller" href={`https://${row.host}`} rel="nofollow noopener">
          {row.host}
        </a>
        <Link className="board-seller-card-link" href={`/routes?origin=${encodeURIComponent(row.host)}`}>
          advertised route prices →
        </Link>
        {row.name ? <span className="board-route">{row.name}</span> : null}
        {row.partnerApp ? (
          <>
            <span className="board-badge board-partner-badge" data-partner-app={row.partnerApp.cohort}>
              {row.partnerApp.label}
            </span>
            <span className="board-route">{row.partnerApp.sharedPayersSentence}</span>
          </>
        ) : null}
        {/*
          * Heat and first blood (#605 follow-up). Heat is **relative to this seller's own average hour** — three times its baseline and at least two
          * settlements — because an absolute threshold only ever badges the biggest sellers. First blood is the earliest settlement we can attribute, which is
          * where a first-observed seller's story starts; both carry their measurement window in the tooltip, and neither is shown when we cannot attribute anything.
          */}
        {row.heat ? (
          <span
            className="board-badge"
            title={
              row.heat === "hot"
                ? "the last hour ran at more than 3x this host's average hour, from settlements we can attribute"
                : "the last hour ran above this host's average hour"
            }
          >
            {row.heat}
          </span>
        ) : null}
        {row.firstAt ? (
          <span className="board-route">first observed in this window {new Date(row.firstAt).toISOString().slice(5, 16).replace("T", " ")} UTC</span>
        ) : null}
        {/*
          * The gap to the lead, on every row (#631 follow-up): a race a seller cannot see their position in is a scoreboard for spectators. `0` reads as
          * leading rather than "0 behind", and a row we cannot attribute says nothing — a fabricated distance would be worse than a blank.
          */}
        {row.behind !== null && row.behind !== undefined ? (
          <span className="board-route">
            {row.behind === 0 ? "leading the last hour" : `${row.behind} settlement${row.behind === 1 ? "" : "s"} behind the lead`}
          </span>
        ) : null}
        <span className="board-route">
          {row.provenance.length > 0 ? `listed via ${row.provenance.join(" + ")}` : "listing provenance not recorded"}
        </span>
        <span
          className="board-route board-routes"
          data-published-routes={row.host}
          data-endpoints-probed={censusEndpointCountFor(row.host) ?? "unknown"}
        >
          {publishedRoutesSentence(row.host)}
        </span>
        {/*
          * Only link a host that is in the published-route atlas (#1291). A market listing that is absent from the
          * 2026-11-29 atlas would land on a 404, so it keeps the external hostname link above instead.
          */}
        {hasRouteHost(row.host) ? (
          <Link className="board-seller-card-link" href={routeHostPath(row.host)}>
            published routes →
          </Link>
        ) : null}
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={capturedOn}>
        {count(row.settlements7d)}
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={capturedOn}>
        {count(row.payers7d)}
      </td>
      <td className="board-num" data-source="probe" data-captured-at={REPEAT_SOURCE.captureDate}>
        <AddressShareCell host={row.host} />
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={capturedOn}>
        {money(row.income7dUsd)}
        <AddressMixCell host={row.host} />
      </td>
      <td className="board-num" data-source="observatory" data-captured-at={capturedOn} title="Income 7d ÷ transfers 7d for this same host listing — a price-shaped figure, not a size measure.">
        {formatValuePerTransfer(row.valuePerTransferUsd)}
      </td>
      <td data-source="observatory" data-captured-at={capturedOn}>
        {row.networks.length === 0 ? (
          <span className="board-dim">not recorded</span>
        ) : (
          <>
            {row.networks.map((network) => (
              <span key={network} className={network === "eip155:8453" ? "board-cat" : "board-dim"}>
                {network}
              </span>
            ))}
            <span className="board-dim" style={{ display: "block", fontSize: 10.5 }} title="Advertised networks only; the income figure is source-reported, chain undocumented.">
              {sellerCoverage(row.networks).label} advertised
            </span>
          </>
        )}
      </td>
      <td className="board-num" data-source="settlements-index" data-captured-at={readOn}>
        {row.indexed === null ? (
          <span className="board-dim" title="No payee for this host is in our probe, so our settlements cannot be joined to it.">
            unknown
          </span>
        ) : row.indexed.settlements === 0 ? (
          <span className="board-dim" title="We know this host's payee and recorded no settlement to it in the last 7 days.">
            0
          </span>
        ) : (
          <a
            className="board-tx"
            href={`https://basescan.org/tx/${row.indexed.lastTx}`}
            target="_blank"
            rel="noopener noreferrer"
            title={`Last of our recorded settlements: ${formatUtc(row.indexed.lastAt)}`}
          >
            {row.indexed.settlements} · {formatAgo(now, row.indexed.lastAt)}
          </a>
        )}
      </td>
      <td data-source="observatory" data-captured-at={row.checkedAt ? row.checkedAt.slice(0, 10) : capturedOn}>
        <LiveCheckCell
          verdict={livenessVerdict(row.live, row.checkedAt, liveCaptureDate, row.lastCheck, row.probe)}
        />
      </td>
    </tr>
  );
}

/**
 * The market tab's method note. It names the source, the window and the capture date, and keeps the network scope
 * sentence (#597): our own index counts Base mainnet, and the testnet count is stated rather than silently excluded.
 */
export function MarketMethodNote({ market, testnetSettled }: { market: MarketView; testnetSettled?: number | null }) {
  const counts = marketCounts();
  const showTestnet = typeof testnetSettled === "number" && testnetSettled > 0;
  return (
    <>
      <p className="board-summary" data-market-scope id="market-scope">
        This tab ranks <strong>market host listings</strong>, not the hostnames we probed:{" "}
        {counts.total.toLocaleString("en-US")} merged host listings in our {market.source.capturedOn} listings snapshot,
        of which <strong>{marketSources().observatory.toLocaleString("en-US")}</strong> came from the{" "}
        {market.source.source} — the rest are merged from other listings — and{" "}
        <strong>{SNAPSHOT.withTransfer.toLocaleString("en-US")}</strong> of the{" "}
        {SNAPSHOT.providers.toLocaleString("en-US")} hostnames in the observatory&apos;s own capture on{" "}
        <strong>{SNAPSHOT.at}</strong> had a settlement in the last {market.source.windowDays} days. That figure and
        its date are read together from the capture (#746/#747), not carried from our older listings snapshot. A host
        listing is not a seller: the seller count is published above as distinct payees, with its sample and date. The
        count is a USDC transfer to the payee&apos;s payout address, <strong>source-reported, chain undocumented</strong> — the
        observatory&apos;s measurement, not ours, and it publishes no per-chain split. The source&apos;s own sentence for
        its 7-day income figure is &quot;{OBSERVATORY_INCOME_SOURCE_SENTENCE}&quot;; the unread chains are{" "}
        {OBSERVATORY_UNREAD_CHAINS_LABEL}. The figures on this tab are <strong>not</strong> a chain-complete market total.
      </p>
      <p className="board-summary" data-market-liveness>
        <strong>The liveness definition.</strong> {MARKET_LIVENESS.definition} {marketLivenessSentences().join(" ")}
      </p>
      <p className="board-summary board-scope">
        Our own index is still <strong>Base mainnet</strong> (<code>eip155:8453</code>) and is joined by payee where we
        know one.
        {showTestnet ? (
          <>
            {" "}
            <strong>{testnetSettled}</strong> settlement{testnetSettled === 1 ? "" : "s"} landed on Base Sepolia in the
            same window {testnetSettled === 1 ? "and is" : "and are"} deliberately excluded — testnet activity is not
            demand.
          </>
        ) : null}
      </p>
      <HostPayeeCensusPanel />
      <HostCoveragePanel />
      <OperatorPayeeViewPanel />
      <MppOfferPanel />
    </>
  );
}

/** What the join placed, and what it could not — a dropped row is counted, never silently lost. */
export function MarketCoverage({ market }: { market: MarketView }) {
  const { summary } = market;
  return (
    <section className="board-section board-coverage" aria-labelledby="market-coverage-heading">
      <div className="board-section-head">
        <h2 id="market-coverage-heading">What this tab covers</h2>
        <span className="board-section-sub">the limits are part of the measurement</span>
      </div>
      {/*
        #939: the market as four counted numbers, each derived from a committed artefact and carrying that
        artefact's own capture date. The numbers are the market's supply (accepts, accepts concentration), its settled
        activity (payee transfers) and what our probe can join (coverage) — four different questions, so the
        four dates differ and each number says which date it is.
      */}
      <dl className="board-facts" data-market-four-numbers>
        <div data-metric="accepts" data-capture={CENSUS.at} data-source="observatory" data-captured-at={CENSUS.at}>
          <dt>Accepts</dt>
          <dd data-source="observatory" data-captured-at={CENSUS.at}>
            <strong>{count(CENSUS.supply.accepts)}</strong> accepts — items in the payee catalogue that name a
            payee · capture {CENSUS.at}
          </dd>
        </div>
        <div data-metric="payee-transfers" data-capture={SNAPSHOT.at} data-source="observatory" data-captured-at={SNAPSHOT.at}>
          <dt>Payee transfers</dt>
          <dd data-source="observatory" data-captured-at={SNAPSHOT.at}>
            <strong>{count(SNAPSHOT.income7dUsd.validity.countedTransfers)}</strong> settled transfers to payout
            addresses in the observatory&apos;s 7-day window (source-reported, chain undocumented), after its exclusions · capture{" "}
            {SNAPSHOT.at}
          </dd>
        </div>
        <div data-metric="coverage" data-capture={`${market.source.capturedOn} / ${PROBE_SNAPSHOT_DATE}`} data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
          <dt>Coverage</dt>
          <dd data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
            <strong>{share(summary.withKnownPayee, summary.ranked)}</strong> of{" "}
            {count(summary.ranked)} host listings are joinable to a payee (
            {count(summary.withKnownPayee)}) · listings captured {market.source.capturedOn}, probe payee map{" "}
            {PROBE_SNAPSHOT_DATE}
          </dd>
        </div>
        <div data-metric="accepts-concentration" data-capture={CENSUS.at} data-source="observatory" data-captured-at={CENSUS.at}>
          <dt>Accepts concentration</dt>
          <dd data-source="observatory" data-captured-at={CENSUS.at}>
            <strong data-figure="board.acceptsConcentration">{share(CENSUS.supply.topTenShare, 1)}</strong> top-10
            share of accepts — {count(CENSUS.supply.topTenAccepts)} of {count(CENSUS.supply.accepts)} advertised
            accepts · capture {CENSUS.at}. It counts catalogue accepts, not addresses.
          </dd>
        </div>
      </dl>
      <dl className="board-facts">
        <div>
          <dt>Market host listings</dt>
          <dd data-source="observatory" data-captured-at={market.source.capturedOn}>
            {summary.marketSellers.toLocaleString("en-US")} host listings have a settlement in the observatory&apos;s
            7-day window, in our listings snapshot captured {market.source.capturedOn} — the table&apos;s population,
            not the current observatory capture dated above. All of them rank; the table above shows the top 25.
            These are host listings, not distinct payees — the distinct-payee seller count and its sample are
            published above.
          </dd>
        </div>
        <div>
          <dt>Joinable to our index</dt>
          <dd data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
            {summary.withKnownPayee.toLocaleString("en-US")} of {summary.ranked.toLocaleString("en-US")} host listings
            have a payee our probe recorded, so our settlements can be attributed to them. The other{" "}
            {summary.withoutPayee.toLocaleString("en-US")} show <strong>unknown</strong> in the “Our index 7d” column —
            we do not print a zero for a join we never made.
          </dd>
        </div>
        <div>
          <dt>Our settlements, 7d</dt>
          <dd data-source="settlements-index" data-captured-at={formatUtc(market.now).slice(0, 10)}>
            {summary.indexSettlements7d.toLocaleString("en-US")} in the index ·{" "}
            {summary.indexAttributed7d.toLocaleString("en-US")} joined a market host by lower-cased payee ·{" "}
            {summary.indexDropped7d.toLocaleString("en-US")} did not. The dropped rows are counted here rather than
            silently omitted.
          </dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd data-source="observatory" data-captured-at={market.source.capturedOn}>
            {market.source.source} · window {market.source.windowDays} days · captured {market.source.capturedOn} ·
            generated {formatUtc(Date.parse(market.source.generatedAt))}. {market.source.definition}.
          </dd>
        </div>
      </dl>
      {/*
        #926: the four R152 counts, in one labelled block with the sweep's own date. "Not a sample" is the point
        of the row: the earlier seller estimates came from prefixes of a list ordered by operator size, and every
        one of them undercounted.
      */}
      <p className="board-note" data-r152-coverage data-source="probe" data-captured-at={R152_COVERAGE.date}>
        <strong>
          {R152_COVERAGE.sweep} coverage sweep — {R152_COVERAGE.date}.
        </strong>{" "}
        {count(R152_COVERAGE.counts.listed)} listed, {count(R152_COVERAGE.counts.reachable)} reachable,{" "}
        {count(R152_COVERAGE.counts.charging)} charging, {count(R152_COVERAGE.counts.sellers)} distinct payees —{" "}
        {R152_COVERAGE.label}. Every figure is a count from the same dated sweep of the whole listed set, not a
        prefix or an extrapolation.
      </p>
      {summary.truncated ? (
        <p className="board-note">
          The settlement read returned its row limit, so the join describes the most recent rows only.
        </p>
      ) : null}
      <p className="board-note">
        The probe&apos;s own 27–30 hostnames are on <Link href="/?tab=probe">the probed-sample tab</Link>, with
        their own method note. The two populations are kept apart rather than blended.
      </p>
    </section>
  );
}

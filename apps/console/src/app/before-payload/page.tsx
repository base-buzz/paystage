import type { Metadata } from "next";
import Link from "next/link";
import "../landing.css";
import "./before-payload.css";
import { TRANSFERS_INDEX_LABEL, TRANSFERS_INDEX_NOTE } from "@/lib/transfers-index";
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
    "A dated market and safety record published before x402 {payload} North America 2027 (February 8–9, 2027, San Francisco): x402stats' 30-day raw and organic volume beside our 7-day payee receipts and API sales — with developers.ethos.network's treasury transfer labelled separately — the 2026-12-17 operator, map-coverage, parity and facilitator findings, with sources, methods and no travel spend.",
  alternates: { canonical: "/before-payload" },
  robots: { index: true, follow: true },
};

const NUMBER = new Intl.NumberFormat("en-US");
const usdWhole = (value: number) => `$${NUMBER.format(value)}`;
const count = (value: number) => NUMBER.format(value);
const cents = (value: number) => `$${value.toFixed(2)}`;
const usdTwo = (value: number) => `$${NUMBER.format(Math.round(value * 100) / 100)}`;
const usdFixed = (value: number, digits: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const shortAddress = (value: string) => (value.length <= 16 ? value : `${value.slice(0, 8)}…${value.slice(-6)}`);

const SOURCE_FILE_URL =
  "https://github.com/base-buzz/paystage/blob/main/apps/console/src/lib/before-payload.source.json";

/**
 * `/before-payload` (#1512, refreshed #1550) — the pre-event record for x402 {payload} North America 2027.
 *
 * The page types no figure. Both market readings are derived from `before-payload.source.json`, which carries
 * the 2026-12-16 x402stats snapshot fields and the verbatim 2026-12-16 `market-series.jsonl` row; the four
 * 2026-12-17 findings are carried in the same committed record with their own dates and sources. The safety
 * figures come from the same record and are re-derived against `lists.generated.ts` and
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
  const operators = figures.operators;
  const mapCoverage = figures.mapCoverage;
  const parity = figures.parity;
  const facilitators = figures.facilitators;
  const deny = figures.safety.denyListCoverage;
  const probe = figures.safety.checkedSellers;
  const organicShareLabel = wholePercent(xs.organicSharePercent);
  const organicShareExact = twoDecimalPercent(
    percentOf(BEFORE_PAYLOAD.x402stats.snapshot.organicVolumeUsd, BEFORE_PAYLOAD.x402stats.snapshot.volumeUsd),
  );
  const denyCoverageLabel = oneDecimalPercent(deny.coveragePercent);
  const xsSnapshot = BEFORE_PAYLOAD.x402stats.snapshot;
  const row = BEFORE_PAYLOAD.observatory.row;
  const excluded = row.excludedProviders[0];
  const classification = BEFORE_PAYLOAD.observatory.incomeClassification;
  const largeValuePayees = observatory.largeValuePayees;
  const opSplit = operators.split;
  const map = mapCoverage.coverage;
  const mapHour = mapCoverage.hour;

  return (
    <main className="lp-wrap lp-prose before-payload-page">
      <p className="lp-eyebrow">
        BEFORE x402 {"{PAYLOAD}"} NORTH AMERICA 2027 · RECORD {figures.measuredOn}
      </p>
      <h1>The x402 market and its safety checks, dated before Payload North America 2027</h1>
      <p className="lp-lead">
        A dated record published on <time dateTime={figures.publishedOn}>{figures.publishedOn}</time>, before{" "}
        <a href={event.url} target="_blank" rel="noreferrer">
          {event.title}
        </a>{" "}
        ({event.dates}, {event.location}, hosted by the {event.host}). It quotes two independent market figures measured{" "}
        <time dateTime={figures.marketMeasuredOn}>{figures.marketMeasuredOn}</time> with their windows and methods, the
        four findings added on <time dateTime={figures.measuredOn}>{figures.measuredOn}</time>, the safety findings that
        matter, and the sources a reader can check.
      </p>

      <aside className="before-payload-callout" data-no-travel-spend="true" aria-label="Attendance and travel">
        <p className="before-payload-callout-head">{figures.travel.headline}</p>
        <p>{figures.travel.statement}</p>
      </aside>

      <section className="before-payload-section" aria-labelledby="market-figures">
        <h2 id="market-figures">The two market figures</h2>
        <p>
          Two independent pipelines, measured on the same date (
          <time dateTime={figures.marketMeasuredOn}>{figures.marketMeasuredOn}</time>) over different windows and
          different populations. They are quoted side by side because one number invites the question and two answer it
          — and because they are not the same measure.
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
              <code>snapshot.medianSellerRevenueUsd</code>). Whole dollars are the API&apos;s cents rounded; organic
              share is {usdWhole(xs.organicUsd)} ÷ {usdWhole(xs.rawUsd)} = {organicShareExact} ({organicShareLabel}{" "}
              rounded to a whole percent).
            </p>
            <p>
              <strong>Method:</strong> {BEFORE_PAYLOAD.x402stats.organicRule}. Methodology{" "}
              <a href={BEFORE_PAYLOAD.x402stats.methodologyUrl} target="_blank" rel="noreferrer">
                {BEFORE_PAYLOAD.x402stats.methodologyUrl}
              </a>{" "}
              (version <code>{BEFORE_PAYLOAD.x402stats.methodologyVersion}</code>). {BEFORE_PAYLOAD.x402stats.unitNote}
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
              <dt>Payee receipts · 7d (counted income)</dt>
              <dd data-observatory-income={observatory.incomeCountedUsd}>{usdWhole(observatory.incomeCountedUsd)}</dd>
            </div>
            <div>
              <dt>API sales · 7d (excl. large-value treasury)</dt>
              <dd data-observatory-api-sales={observatory.apiSalesUsd}>{usdWhole(observatory.apiSalesUsd)}</dd>
            </div>
            <div>
              <dt>Large-value treasury receipts · 7d</dt>
              <dd data-observatory-treasury-receipts={observatory.treasuryReceiptsUsd}>
                {usdWhole(observatory.treasuryReceiptsUsd)}
              </dd>
            </div>
            <div>
              <dt>Providers · 7d</dt>
              <dd data-observatory-providers={observatory.providers}>{count(observatory.providers)}</dd>
            </div>
            <div>
              <dt>{TRANSFERS_INDEX_LABEL} · 7d</dt>
              <dd data-observatory-transfers={observatory.transfers7d}>{count(observatory.transfers7d)}</dd>
            </div>
            <div>
              <dt>Payer addresses · 7d</dt>
              <dd data-observatory-payers={observatory.payerAddresses7d}>{count(observatory.payerAddresses7d)}</dd>
            </div>
          </dl>
          <div className="before-payload-provenance">
            <p data-income-classification={classification.rule} style={{ marginTop: 4 }}>
              <strong>Payee receipts vs API sales.</strong> {classification.labels.payeeReceipts}{" "}
              {classification.labels.apiSales}
            </p>
            {largeValuePayees.map((payee) => (
              <aside
                key={payee.host}
                className="before-payload-warning"
                data-large-value-payee={payee.host}
                data-large-value-rule={classification.rule}
                aria-label="Large-value treasury receipt, not API sales"
              >
                <p>
                  <strong>
                    {payee.host} is a large-value treasury receipt, not API sales: {usdFixed(payee.income7dUsd, 2)} ={" "}
                    {oneDecimalPercent(payee.shareOfCountedPct)} of the {usdWhole(payee.countedIncomeUsd)} payee
                    receipts.
                  </strong>
                </p>
                <p>
                  Removing it leaves <strong data-api-sales-without-large-value={payee.withoutPayeeUsd}>{usdWhole(payee.withoutPayeeUsd)}</strong>{" "}
                  of API sales. On chain the {usdFixed(payee.income7dUsd, 2)} is{" "}
                  <strong>{usdFixed(payee.onChain.treasuryTransferUsd, 2)}</strong> in one Safe-to-Safe treasury
                  transfer on <time dateTime={payee.onChain.at}>{payee.onChain.at}</time> from a{" "}
                  {payee.onChain.treasurySafeThreshold} Safe{" "}
                  <code title={payee.onChain.treasurySafe} style={{ whiteSpace: "nowrap" }} data-treasury-safe={payee.onChain.treasurySafe}>
                    {shortAddress(payee.onChain.treasurySafe)}
                  </code>{" "}
                  via {payee.onChain.relayExecutorName}{" "}
                  <code title={payee.onChain.relayExecutor} style={{ whiteSpace: "nowrap" }} data-relay-executor={payee.onChain.relayExecutor}>
                    {shortAddress(payee.onChain.relayExecutor)}
                  </code>{" "}
                  to the{" "}
                  {payee.onChain.payeeSafeThreshold} payee Safe{" "}
                  <code title={payee.onChain.payeeSafe} style={{ whiteSpace: "nowrap" }} data-payee-safe={payee.onChain.payeeSafe}>
                    {shortAddress(payee.onChain.payeeSafe)}
                  </code>
                  , plus{" "}
                  {count(payee.onChain.x402Transfers)} x402-scale transfers totalling{" "}
                  <strong>{usdFixed(payee.onChain.x402TransfersUsd, 6)}</strong> (not API sales at the{" "}
                  {usdFixed(payee.listPriceUsd, 3)} list price).
                </p>
                <p>
                  The observatory marks the address <code>largeValueAddress: {String(payee.largeValueAddress)}</code>:{" "}
                  {payee.reason}. Its x402-list {payee.x402List.windowDays}-day traction is{" "}
                  {usdFixed(payee.x402List.usd, 3)} over {count(payee.x402List.transactions)} transactions (max
                  settlement {usdFixed(payee.x402List.maxSettlementUsd, 3)}). The classification is {payee.research}{" "}
                  (measured <time dateTime={payee.measuredOn}>{payee.measuredOn}</time>).
                </p>
              </aside>
            ))}
          </div>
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
              (fields <code>providers</code> = {count(row.providers)}, <code>transfers7d</code> ={" "}
              {count(row.transfers7d)}, <code>payerAddresses7d</code> = {count(row.payerAddresses7d)},{" "}
              <code>income7dCounted</code> = {usdWhole(row.income7dCounted)}).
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
              <strong>Label:</strong> {TRANSFERS_INDEX_NOTE}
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
      </section>

      <section className="before-payload-section" aria-labelledby="refresh-findings">
        <h2 id="refresh-findings">What we found on 2026-12-17</h2>
        <p>
          Four findings measured on 2026-12-16 and 2026-12-17, each with its population, window, source and date. They
          carry the caveat that makes them honest: tenants are not teams, the map&apos;s value jump is the zero address,
          the cross-tracker gap is the window, and the facilitator shares swing rather than trend.
        </p>

        <article className="before-payload-card" data-finding="operators">
          <div className="before-payload-card-head">
            <h3>Operator tenants, not sellers or teams</h3>
            <p className="before-payload-card-date">
              Measured <time dateTime={operators.measuredOn}>{operators.measuredOn}</time> · read{" "}
              <time dateTime={operators.readOn}>{operators.readOn}</time> · {operators.research}
            </p>
          </div>
          <dl className="before-payload-stats">
            <div>
              <dt>Operator tenants</dt>
              <dd data-operators-tenants={opSplit.operators}>{count(opSplit.operators)}</dd>
            </div>
            <div>
              <dt>workers.dev tenants → accounts</dt>
              <dd data-operators-workers={`${opSplit.workerTenants}:${opSplit.workerAccounts}`}>
                {count(opSplit.workerTenants)} → {count(opSplit.workerAccounts)}
              </dd>
            </div>
            <div>
              <dt>Joined to a payee</dt>
              <dd data-operators-with-payee={opSplit.operatorsWithPayee}>{count(opSplit.operatorsWithPayee)}</dd>
            </div>
            <div>
              <dt>Distinct payees</dt>
              <dd data-operators-payees={opSplit.distinctPayees}>{count(opSplit.distinctPayees)}</dd>
            </div>
          </dl>
          <div className="before-payload-provenance">
            <p>
              <strong>The sentence:</strong> {operators.line}. {count(opSplit.operatorsWithoutPayee)} operators have no
              payee joined in the sweep, so the payee count is a floor, not a total. {count(opSplit.sharedPayees)} payees
              are held by more than one operator and cover {count(opSplit.sharedPayeeCoverage)} operator instances (
              {count(opSplit.operatorsWithMultiplePayees)} operators hold more than one payee). The largest clusters are{" "}
              {operators.topClusters.map((cluster, index) => (
                <span key={cluster.payee}>
                  {index > 0 ? (index === operators.topClusters.length - 1 ? " and " : ", ") : ""}
                  {count(cluster.operators)} on <code>{cluster.payee.slice(0, 10)}…</code> ({cluster.cluster})
                </span>
              ))}
              . Collapsing workers.dev alone gives {count(opSplit.workersCollapsedOperators)} operators rather than{" "}
              {count(opSplit.operators)}.
            </p>
            <p>
              <strong>Method:</strong> {operators.method} {operators.caveats}
            </p>
            <p>
              <strong>Check it:</strong> the full split is in{" "}
              <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
                before-payload.source.json
              </a>{" "}
              (source <code>{operators.sourceFile}</code>, {operators.research}).
            </p>
          </div>
        </article>

        <article className="before-payload-card" data-finding="map-coverage">
          <div className="before-payload-card-head">
            <h3>Map coverage: 2,304 known payees, 1,588 beyond the 826 map</h3>
            <p className="before-payload-card-date">
              Measured <time dateTime={mapCoverage.measuredOn}>{mapCoverage.measuredOn}</time> · sweep{" "}
              <time dateTime={mapCoverage.sweepAt}>{mapCoverage.sweepAt.slice(0, 10)}</time> · {mapCoverage.research}
            </p>
          </div>
          <dl className="before-payload-stats">
            <div>
              <dt>Census payees</dt>
              <dd data-map-census={map.censusPayees}>{count(map.censusPayees)}</dd>
            </div>
            <div>
              <dt>Beyond the 826 map</dt>
              <dd data-map-beyond={map.recoveredBeyondMap}>{count(map.recoveredBeyondMap)}</dd>
            </div>
            <div>
              <dt>Payee-hosts covered</dt>
              <dd data-map-hosts={`${map.hostsBeyondMap}:${map.hostsWithPayee}`}>
                {count(map.hostsBeyondMap)} of {count(map.hostsWithPayee)}
              </dd>
            </div>
            <div>
              <dt>Hour share, extended</dt>
              <dd data-map-share={mapHour.extended2414.shareByCountPct.toFixed(4)}>
                {mapHour.extended2414.shareByCountPct.toFixed(4)}%
              </dd>
            </div>
          </dl>
          <div className="before-payload-provenance">
            <p>
              <strong>The hour:</strong> {mapHour.from.replace("T", " ").replace("Z", " UTC")} to{" "}
              {mapHour.to.replace("T", " ").replace("Z", " UTC")} (blocks {count(mapHour.fromBlock)}–{count(mapHour.toBlock)}
              , {count(mapHour.transfers)} Base USDC transfers). The 826 map found {count(mapHour.mapped826.transfers)}{" "}
              transfers ({mapHour.mapped826.shareByCountPct.toFixed(4)}%); the extended set of{" "}
              {count(mapHour.extended2414.payees)} payees found {count(mapHour.extended2414.transfers)} (
              {mapHour.extended2414.shareByCountPct.toFixed(4)}%). The 1,588 beyond add{" "}
              {count(mapHour.recovered1588.transfersAdded)} transfers ({mapHour.recovered1588.shareOfExtendedCountPct}% of
              the known count, +{mapHour.recovered1588.shareOfAllTransfersPp} pp of all Base USDC).
            </p>
            <p>
              <strong>Not a seller value:</strong> the ${NUMBER.format(Math.round(mapHour.extended2414.usdIncludingZeroAddress))}{" "}
              value is the zero address <code>{mapHour.zeroAddress.address}</code> (
              {mapHour.zeroAddress.label}): {count(mapHour.zeroAddress.transfers)} transfers,{" "}
              {usdWhole(mapHour.zeroAddress.usd)} (hosts{" "}
              {mapHour.zeroAddress.hosts.map((host, index) => (
                <span key={host}>
                  {index > 0 ? " and " : ""}
                  <code>{host}</code>
                </span>
              ))}
              ), excluded from value. Excluding it the extended value is {cents(mapHour.extended2414.usdExcludingZeroAddress)}.
              The 1,588 beyond are census-sweep <code>payTo</code> values from{" "}
              <time dateTime={mapCoverage.sweepAt}>{mapCoverage.sweepAt.slice(0, 10)}</time>, not new sellers; one Base
              hour only.
            </p>
            <p>
              <strong>Check it:</strong> the coverage block is in{" "}
              <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
                before-payload.source.json
              </a>{" "}
              (source <code>{mapCoverage.sourceFile}</code>, {mapCoverage.research}).
            </p>
          </div>
        </article>

        <article className="before-payload-card" data-finding="parity">
          <div className="before-payload-card-head">
            <h3>Same-day parity: x402scan&apos;s /all header is a 1-day total</h3>
            <p className="before-payload-card-date">
              Read <time dateTime={parity.source.x402scan.readAt.slice(0, 10)}>{parity.source.x402scan.readAt.slice(0, 10)}</time>{" "}
              · same day <time dateTime={parity.source.day}>{parity.source.day}</time> · {parity.source.research}
            </p>
          </div>
          <dl className="before-payload-stats">
            <div>
              <dt>Transactions agree</dt>
              <dd data-parity-transactions={parity.transactionsPct.toFixed(1)}>
                {oneDecimalPercent(parity.transactionsPct)}
              </dd>
            </div>
            <div>
              <dt>Sellers agree</dt>
              <dd data-parity-sellers={parity.sellersPct.toFixed(1)}>{oneDecimalPercent(parity.sellersPct)}</dd>
            </div>
            <div>
              <dt>Volume agrees</dt>
              <dd data-parity-volume={parity.volumePct.toFixed(1)}>{oneDecimalPercent(parity.volumePct)}</dd>
            </div>
            <div>
              <dt>Buyers agree</dt>
              <dd data-parity-buyers={parity.buyersPct.toFixed(1)}>{oneDecimalPercent(parity.buyersPct)}</dd>
            </div>
          </dl>
          <div className="before-payload-provenance">
            <p>
              <strong>The two readings on {parity.source.day}:</strong> x402scan&apos;s{" "}
              <a href={parity.source.x402scan.sourceUrl} target="_blank" rel="noreferrer">
                /all
              </a>{" "}
              header ({parity.source.x402scan.window}, read {parity.source.x402scan.readAt}, latest block{" "}
              {parity.source.x402scan.latestBlockTimestamp}) reads {count(parity.source.x402scan.transactions)}{" "}
              transactions, {count(parity.source.x402scan.sellers)} sellers, {count(parity.source.x402scan.buyers)} buyers
              and ${count(parity.source.x402scan.amountUsd)} (micro-USDC total{" "}
              <code>{parity.source.x402scan.amountMicroUsdc}</code>). x402stats&apos; {parity.source.x402stats.day} day
              reads {count(parity.source.x402stats.transactions)} transactions, {count(parity.source.x402stats.sellers)}{" "}
              sellers, {count(parity.source.x402stats.buyers)} buyers and {usdWhole(parity.source.x402stats.volumeUsd)}
              . The 30-day raw figure divided by the 1-day total is {parity.windowRatio.toFixed(1)}× — the 30-day vs
              1-day window, not a population gap. The buyers column (57.7%) is the open definition/window-edge difference.
            </p>
            <p>
              <strong>Method:</strong> x402scan&apos;s <code>/all</code> header defaults to a 1-day window and all
              chains; its <code>total_amount</code> is micro-USDC and its window ends at the latest synced block, not
              midnight. The two trackers count the same order of population on the same day.
            </p>
            <p>
              <strong>Check it:</strong> both readings are stored in{" "}
              <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
                before-payload.source.json
              </a>{" "}
              ({parity.source.research}).
            </p>
          </div>
        </article>

        <article className="before-payload-card" data-finding="facilitators">
          <div className="before-payload-card-head">
            <h3>Facilitator share swings — snapshots, not a trend</h3>
            <p className="before-payload-card-date">
              Measured <time dateTime={facilitators.measuredOn}>{facilitators.measuredOn}</time> · live read{" "}
              {facilitators.live.readAt} · {facilitators.research}
            </p>
          </div>
          <dl className="before-payload-stats">
            <div>
              <dt>Nov 2026 · fluxa / coinbase</dt>
              <dd data-facilitators-nov={`${facilitators.reports.nov2026.fluxaPct}:${facilitators.reports.nov2026.coinbasePct}`}>
                {facilitators.reports.nov2026.fluxaPct}% / {facilitators.reports.nov2026.coinbasePct}%
              </dd>
            </div>
            <div>
              <dt>Dec 2026 · coinbase / fluxa</dt>
              <dd data-facilitators-dec={`${facilitators.reports.dec2026.coinbasePct}:${facilitators.reports.dec2026.fluxaPct}`}>
                {facilitators.reports.dec2026.coinbasePct}% / {facilitators.reports.dec2026.fluxaPct}%
              </dd>
            </div>
            <div>
              <dt>Live 12-17 · coinbase / fluxa</dt>
              <dd data-facilitators-live={`${facilitators.live.coinbase.sharePct}:${facilitators.live.fluxa.sharePct}`}>
                {facilitators.live.coinbase.sharePct}% / {facilitators.live.fluxa.sharePct}%
              </dd>
            </div>
            <div>
              <dt>Our tx-sender join · 12-19</dt>
              <dd data-facilitators-ours={facilitators.ourAttribution.attributedPct}>
                {facilitators.ourAttribution.attributedPct}% attributed
              </dd>
            </div>
          </dl>
          <div className="before-payload-provenance">
            <p>
              <strong>The three dated snapshots:</strong> x402stats&apos;{" "}
              <a href={facilitators.reports.nov2026.url} target="_blank" rel="noreferrer">
                November 2026 report
              </a>{" "}
              (fluxa {facilitators.reports.nov2026.fluxaPct}%, coinbase {facilitators.reports.nov2026.coinbasePct}%); its{" "}
              <a href={facilitators.reports.dec2026.url} target="_blank" rel="noreferrer">
                December 2026 report
              </a>{" "}
              (coinbase {facilitators.reports.dec2026.coinbasePct}%, fluxa {facilitators.reports.dec2026.fluxaPct}%); and
              the live {facilitators.live.windowDays}-day split read {facilitators.live.readAt}{" "}
              (coinbase {facilitators.live.coinbase.sharePct}% /{" "}
              {usdWhole(facilitators.live.coinbase.usd)}; fluxa {facilitators.live.fluxa.sharePct}% /{" "}
              {usdWhole(facilitators.live.fluxa.usd)};{" "}
              {facilitators.live.others.map((other) => `${other.operator} ${other.sharePct}%`).join(", ")}). The 45- and
              41-point swings in consecutive months mean these are dated snapshots, not a direction.
            </p>
            <p>
              <strong>Our own line:</strong> our{" "}
              <code>{facilitators.ourAttribution.sourceFile}</code> tx-sender join (read{" "}
              <time dateTime={facilitators.ourAttribution.readOn}>{facilitators.ourAttribution.readOn}</time>, window{" "}
              {facilitators.ourAttribution.window}) covers {count(facilitators.ourAttribution.transfers7d)} transfers,{" "}
              {usdTwo(facilitators.ourAttribution.usdc)} and {count(facilitators.ourAttribution.addresses)} addresses,
              and attributes <strong>{facilitators.ourAttribution.attributedPct}%</strong> (
              {count(facilitators.ourAttribution.attributedTransfers7d)} transfers) to a mapped facilitator by{" "}
              <code>tx.from</code>; {facilitators.ourAttribution.selfSettledPct}% (
              {count(facilitators.ourAttribution.selfSettledTransfers7d)}) are self-settled by the buyer and{" "}
              {facilitators.ourAttribution.unattributedPct}% ({count(facilitators.ourAttribution.unattributedTransfers7d)},{" "}
              {usdTwo(facilitators.ourAttribution.unattributedUsdc)}) unattributed. Coinbase is{" "}
              {facilitators.ourAttribution.operators[0]?.shareOfTransfersPct ?? 0}% of counted transfers but{" "}
              {facilitators.ourAttribution.operators[0]?.shareOfUsdcPct ?? 0}% of scanned value; FluxA is 0%, and{" "}
              {facilitators.ourAttribution.unattributedShareOfUsdcPct}% of scanned value sits in the unattributed
              remainder. That does not reproduce x402stats&apos; 30-day whole-market 70.6% / 24.6%, so that split stays a
              single-source citation.
            </p>
            <p>
              <strong>Check it:</strong> the three snapshots and our attribution totals are in{" "}
              <a href={SOURCE_FILE_URL} target="_blank" rel="noreferrer">
                before-payload.source.json
              </a>{" "}
              (live source <code>{facilitators.sourceUrl}</code>, {facilitators.research}).
            </p>
          </div>
        </article>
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
              <td>x402stats raw and organic volume, sellers and median</td>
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
                <time dateTime={figures.marketMeasuredOn}>{figures.marketMeasuredOn}</time>
              </td>
            </tr>
            <tr>
              <td>Our 7-day payee receipts (counted income), providers, transfers and payer addresses</td>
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
              <td>
                Payee receipts vs API sales; {largeValuePayees.map((payee) => payee.host).join(", ")} large-value
                treasury classification
              </td>
              <td>
                <a href={classification.sourceUrl} target="_blank" rel="noreferrer">
                  logicnodes.io/observatory/p/{classification.largeValuePayees[0]?.host}
                </a>{" "}
                · <code>docs/state/r638-ethos-income-2026-12-19.json</code> · {classification.research}
              </td>
              <td>
                <time dateTime={classification.measuredOn}>{classification.measuredOn}</time>
              </td>
            </tr>
            <tr>
              <td>Operator tenants (4,367) and distinct payees (2,260)</td>
              <td>
                <code>{operators.sourceFile}</code> · {operators.research}
              </td>
              <td>
                <time dateTime={operators.measuredOn}>{operators.measuredOn}</time>
              </td>
            </tr>
            <tr>
              <td>Map coverage (2,304 payees; 1,588 beyond the 826 map)</td>
              <td>
                <code>{mapCoverage.sourceFile}</code> · {mapCoverage.research}
              </td>
              <td>
                <time dateTime={mapCoverage.measuredOn}>{mapCoverage.measuredOn}</time>
              </td>
            </tr>
            <tr>
              <td>Same-day x402scan vs x402stats parity</td>
              <td>
                <a href={parity.source.x402scan.sourceUrl} target="_blank" rel="noreferrer">
                  x402scan.com/all
                </a>{" "}
                and{" "}
                <a href={parity.source.x402stats.sourceUrl} target="_blank" rel="noreferrer">
                  x402stats.io/api/stats
                </a>{" "}
                · {parity.source.research}
              </td>
              <td>
                <time dateTime={parity.source.measuredOn}>{parity.source.measuredOn}</time>
              </td>
            </tr>
            <tr>
              <td>Facilitator share snapshots (Nov, Dec, live 12-17)</td>
              <td>
                <a href={facilitators.reports.nov2026.url} target="_blank" rel="noreferrer">
                  x402stats.io/reports/2026-11
                </a>{" "}
                ·{" "}
                <a href={facilitators.reports.dec2026.url} target="_blank" rel="noreferrer">
                  /reports/2026-12
                </a>{" "}
                · <a href={facilitators.sourceUrl} target="_blank" rel="noreferrer">/api/stats</a> ·{" "}
                <code>{facilitators.ourAttribution.sourceFile}</code>
              </td>
              <td>
                <time dateTime={facilitators.measuredOn}>{facilitators.measuredOn}</time>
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
          before the event, with the 2026-12-17 findings added and each figure keeping its own date. The exact bytes
          behind every figure are in{" "}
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

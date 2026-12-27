import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import "./chain-split.css";

import {
  PAYER_CONCENTRATION,
  dedupeByPayoutAddress,
  dedupeSellerRows,
  formatCount,
  formatShare as formatPayerShare,
  formatUsd as formatPayerUsd,
} from "@/lib/market-payer-concentration";
import {
  CHAIN_SPLIT,
  LATEST,
  NOT_MEASURED,
  deriveMarketFigures,
  formatChainCell,
  formatMeasuredCell,
  formatPercent,
  formatShare,
  formatUsd,
  formatUsdWhole,
  measuredCoverage,
  measuredForSeller,
  type ChainSplitWeek,
  type MeasuredChainCell,
} from "@/lib/market-chain-split";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAVEAT, INFLOW_LABEL, money as inflowMoney, perTransferIncome } from "@/lib/market-inflow";
import {
  splitChainScopeSentence,
  splitDatesLabel,
  splitExposureSentence,
  splitHeadlineSentence,
  splitOtherChainSentence,
  splitReceiptsSentence,
  splitZeroFieldSentence,
} from "@/lib/market-payee-split";
import { RepeatPayerPanel } from "@/components/RepeatPayerPanel";
import { NonFleetBuyerPanel } from "@/components/NonFleetBuyerPanel";
import { SolanaSharedLegPanel } from "@/components/SolanaSharedLegPanel";
import { NOT_MEASURABLE_FROM_COMMITTED_CAPTURES, repeatRowsFromSample } from "@/lib/market-repeat-payers";
import { TRANSFERS_DEFINITION_CORE, TRANSFERS_INDEX_NOTE } from "@/lib/transfers-index";
import { OBSERVATORY_TRANSFERS7D_NOTE } from "@/lib/network-coverage";
import { PAYTO_REVENUE_THIRD_ADDRESS } from "@/lib/sponsor-concentration";

/**
 * `/market/chain-split` — the weekly per-chain split of the top 50 sellers by income (#691).
 *
 * Every number is read from `market-chain-split.generated.json`, which the generator writes from the
 * observatory capture and the market-series row. The page derives nothing and types no figure. The capture
 * has no per-chain income, so a cell it cannot support renders **not measured**; `formatChainCell` is the
 * only path from a seller to a per-chain cell, and it returns `null` as "not measured", never a zero.
 *
 * Public and indexable: the split is a published measurement, and the page it links from is /lab.
 */
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Per-chain split — top 50 sellers, measured weekly",
  description:
    "A weekly series of the per-chain USDC inflow split for the top 50 sellers by observatory USDC inflow, with every gap labelled not measured.",
  robots: { index: true, follow: true },
};

const CHAIN_COLUMNS = ["eip155:8453", "eip155:42161", "eip155:137", "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"] as const;
const CHAIN_LABELS: Record<string, string> = {
  "eip155:8453": "Base",
  "eip155:42161": "Arbitrum",
  "eip155:137": "Polygon",
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "Solana",
  "lnbtc:000000000019d6689c085ae165831e93": "Lightning (BTC)",
};

function chainCellClass(value: string): string {
  return value === NOT_MEASURED ? "chain-split-not-measured" : "chain-split-counted";
}

function WeekHeader({ week }: { week: ChainSplitWeek }) {
  return (
    <p className="chain-split-note">
      Week <strong>{week.week}</strong> · capture <strong>{week.capture.used.at}</strong> · window{" "}
      <strong>{week.window.label ?? "not stated"}</strong> ending that day · source{" "}
      <a href={week.capture.used.file.replace("docs/state/", "/")}>{week.capture.used.file}</a> (sha256{" "}
      <span className="chain-split-code">{week.capture.used.sha256}</span>)
    </p>
  );
}

export default function ChainSplitPage() {
  if (!LATEST) {
    return (
      <main className="lp lp-shell chain-split-page">
        <div className="lp-wrap">
          <h1>Per-chain split — not measured</h1>
          <p>The committed series is empty, so there is no week to publish.</p>
        </div>
      </main>
    );
  }

  const week = LATEST;
  const counted = week.split.countedIncomeUsd;
  const notMeasured = week.split.notMeasuredIncomeUsd;
  const countedChains = week.chains.filter((chain) => chain.countedSellers > 0).map((chain) => chain.chainName);
  const countedLabel = countedChains.length === 1 ? `on ${countedChains[0]}` : `across ${countedChains.length} chains`;
  const coverage = measuredCoverage(week);
  const measuredSellers = week.measured
    ? week.sellers
        .filter((seller) => seller.status !== "counted")
        .map((seller) => ({ seller, row: measuredForSeller(week, seller) }))
        .filter((entry): entry is { seller: (typeof week.sellers)[number]; row: NonNullable<ReturnType<typeof measuredForSeller>> } => entry.row !== null)
    : [];
  const withNumber = week.split.sellersCounted + coverage.measuredSellers;
  const stillNull = week.split.sellersNotMeasured - coverage.measuredSellers;
  const figures = deriveMarketFigures(week);
  const payerAddresses = dedupeByPayoutAddress(PAYER_CONCENTRATION.apps);
  const payerMeasured = payerAddresses.filter((row) => row.status === "measured");
  const repeatRows = repeatRowsFromSample(PAYER_CONCENTRATION.apps);
  const payerDuplicate = payerAddresses.reduce(
    (acc, row) => ({
      rows: acc.rows + row.before.rows,
      transfers: acc.transfers + row.duplicate.transfers,
      revenueUsd: acc.revenueUsd + row.duplicate.incomeUsd,
    }),
    { rows: 0, transfers: 0, revenueUsd: 0 },
  );
  const payerBeforeTransfers = payerAddresses.reduce((sum, row) => sum + row.before.transfers, 0);
  const payerAfterTransfers = payerAddresses.reduce((sum, row) => sum + (row.transfers6h ?? 0), 0);
  const payerBeforeIncome = payerAddresses.reduce((sum, row) => sum + row.before.incomeUsd, 0);
  const payerAfterIncome = payerAddresses.reduce((sum, row) => sum + row.incomeUsd, 0);
  const payerSharedAddresses = payerAddresses.filter((row) => row.before.rows > 1);
  const dedupedSellers = dedupeSellerRows(week.sellers);
  const sellerBeforeIncome = week.sellers.reduce((sum, seller) => sum + seller.income7dUsd, 0);
  const sellerAfterIncome = dedupedSellers.reduce((sum, seller) => sum + seller.income7dUsd, 0);
  const measuredCell = (row: NonNullable<ReturnType<typeof measuredForSeller>>, chain: string): MeasuredChainCell | null =>
    row.perChain.find((cell) => cell.chain === chain) ?? null;

  return (
    <main className="lp lp-shell chain-split-page">
      <div className="lp-wrap">
        <header className="chain-split-hero">
          <p className="chain-split-eyebrow">Lab · #691 / #708 · the per-chain split, measured weekly</p>
          <h1>Two figures, because one hides the other.</h1>
          {figures ? (
            <section className="market-figures" aria-labelledby="market-figures-heading">
              <h2 id="market-figures-heading" className="market-figures-heading">
                Transactions and settled value · {figures.window.label} ending{" "}
                {figures.window.toIso.slice(0, 16).replace("T", " ")}Z · week {figures.week}
              </h2>
              <div className="market-figures-grid">
                <article className="market-figure" data-market-figure="transactions">
                  <h3>Transactions</h3>
                  <p className="market-figure-total">{figures.transactions.toLocaleString("en-US")}</p>
                  <p className="market-figure-caption">
                    measured transfers over {figures.addresses} payout addresses
                  </p>
                  <table className="market-figure-table">
                    <thead>
                      <tr>
                        <th>Chain</th>
                        <th>Transfers</th>
                        <th>Share of measured transfers</th>
                      </tr>
                    </thead>
                    <tbody>
                      {figures.chains.map((chain) => (
                        <tr key={chain.chain}>
                          <td>
                            {chain.chainName}
                            <br />
                            <span className="chain-split-code">{chain.chain}</span>
                          </td>
                          <td>{chain.transfers.toLocaleString("en-US")}</td>
                          <td>{formatShare(chain.transfers, figures.transactions)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </article>

                <article className="market-figure" data-market-figure="value">
                  <h3>Settled value</h3>
                  <p className="market-figure-total">{formatUsd(figures.valueUsd)}</p>
                  <p className="market-figure-caption">
                    measured address inflow, not x402 revenue
                  </p>
                  <table className="market-figure-table">
                    <thead>
                      <tr>
                        <th>Chain</th>
                        <th>Value</th>
                        <th>Share of measured value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {figures.chains.map((chain) => (
                        <tr key={chain.chain}>
                          <td>
                            {chain.chainName}
                            <br />
                            <span className="chain-split-code">{chain.chain}</span>
                          </td>
                          <td>{formatUsd(chain.valueUsd)}</td>
                          <td>{formatShare(chain.valueUsd, figures.valueUsd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </article>
              </div>
              <p className="chain-split-note" data-market-figures-scope>
                <strong>Both totals cover measured payout addresses only, not the market.</strong> They are taken
                from the {figures.window.label} on-chain sample ending{" "}
                {figures.window.toIso.slice(0, 16).replace("T", " ")}Z (requested window{" "}
                {week.measured?.requestedWindow.label}, capture <strong>{figures.capture}</strong>).{" "}
                <strong>{figures.notMeasured.length} chains are not measured at all:</strong>{" "}
                {figures.notMeasured.map((gap) => gap.chainName).join(", ") || "none"}. On the{" "}
                {figures.chains.length} measured chains,{" "}
                {figures.partiallyMeasured.reduce((sum, gap) => sum + gap.cells, 0)} seller-chain cells are still not
                measured, and <strong>{figures.sellersWithoutMeasurement} sellers have no measurement anywhere</strong>.
                No unmeasured chain is counted as zero; each is listed with its reason below the facts.
              </p>
              {figures.duplicateTransfers > 0 ? (
                <p className="chain-split-note" data-market-figures-duplicate>
                  A payout address can appear under more than one seller row. Counting the rows would report{" "}
                  {figures.sellerRowTransfers.toLocaleString("en-US")} transfers and{" "}
                  {formatUsd(figures.sellerRowValueUsd)}; the figures above count that address once per chain and
                  exclude <strong>{figures.duplicateTransfers.toLocaleString("en-US")} transfers</strong> and{" "}
                  <strong>{formatUsd(figures.duplicateValueUsd)}</strong> of double-counted value.
                </p>
              ) : null}
            </section>
          ) : null}
          <p className="chain-split-note" data-transfers7d-chain-scope>
            <strong>What the observatory&apos;s 7-day field counts.</strong> {OBSERVATORY_TRANSFERS7D_NOTE}
          </p>
          <p className="mesh-lede mesh-lede--hero">
            The USDC inflow the capture can split is <span data-figure="market.chainSplit.countedIncome">{formatUsdWhole(counted)}</span> {countedLabel}; {formatUsdWhole(notMeasured)} is
            not measured. The top 50 sellers by observatory USDC inflow account for {formatUsdWhole(week.market.top50IncomeUsd)} in
            the week ending <strong>{week.capture.used.at}</strong> ({formatPercent(week.market.top50ShareOfCounted)} of the
            market&apos;s counted USDC inflow). The capture publishes each seller&apos;s USDC inflow and the chains it advertises,
            but <strong>not the USDC inflow on each chain</strong>. So this page counts a seller on a chain only when the
            capture can support it — one advertised chain and a payout address that is not shared. Every other
            per-chain cell is <strong>not measured</strong>, never zero.
          </p>
          {week.measured ? (
            <p className="mesh-lede">
              <strong>#782 measured the gap on chain.</strong> Of the {week.split.sellersNotMeasured} sellers the capture
              cannot split, <strong>{coverage.measuredSellers}</strong> now have a {week.measured.window.label} address-inflow
              sample over {week.measured.coverage.measuredChains.length} chains, so <strong>{withNumber} of{" "}
              {week.split.sellersTotal}</strong> sellers have a published number and <strong>{stillNull}</strong> remain{" "}
              <strong>not measured</strong>. The sample is address inflow, not x402 revenue, and its size is the transfer
              count printed in the table below.
            </p>
          ) : null}
          <p className="chain-split-note" data-payto-revenue-third-address>
            {PAYTO_REVENUE_THIRD_ADDRESS}
          </p>
          <dl className="chain-split-facts">
            <div>
              <dt>Week</dt>
              <dd>{week.week}</dd>
            </div>
            <div>
              <dt>Capture</dt>
              <dd>{week.capture.used.at}</dd>
            </div>
            <div>
              <dt>Sellers in the top 50</dt>
              <dd>{week.split.sellersTotal}</dd>
            </div>
            <div>
              <dt>Counted on one chain</dt>
              <dd>
                {week.split.sellersCounted} · {formatUsdWhole(counted)}
              </dd>
            </div>
            <div>
              <dt>Not measured</dt>
              <dd>
                {week.split.sellersNotMeasured} · {formatUsdWhole(notMeasured)}
              </dd>
            </div>
            {week.measured ? (
              <>
                <div>
                  <dt>Measured on chain (#782)</dt>
                  <dd>
                    {coverage.measuredSellers} of {coverage.candidateSellers} · {week.measured.window.label}
                  </dd>
                </div>
                <div>
                  <dt>Sellers with a number</dt>
                  <dd>
                    {withNumber} of {week.split.sellersTotal} · {stillNull} still null
                  </dd>
                </div>
              </>
            ) : null}
          </dl>
          {figures ? (
            <details className="chain-split-note" data-market-figures-gaps>
              <summary>Every not-measured chain and seller cell, with its reason</summary>
              <ul>
                {figures.notMeasured.map((gap) => (
                  <li key={gap.chain}>
                    <strong>{gap.chainName}</strong> ({gap.chain}) — {gap.cells} seller cell{gap.cells === 1 ? "" : "s"} not
                    measured: {gap.reasons.join("; ") || "no reason recorded"}
                  </li>
                ))}
                {figures.partiallyMeasured.map((gap) => (
                  <li key={gap.chain}>
                    <strong>{gap.chainName}</strong> ({gap.chain}) is measured for some sellers, but {gap.cells} seller
                    cell{gap.cells === 1 ? "" : "s"} remain not measured: {gap.reasons.join("; ") || "no reason recorded"}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </header>

        {/* #1951 / R808: the Solana leg of the shared bitrefill/moonbeam payee set, with its bound and two host records. */}
        <SolanaSharedLegPanel />

        {/* #1557 / R452: the payee-market paid/tail split, with its chain scope and both capture dates. */}
        <section className="chain-split-panel" data-payee-split>
          <h2>The payee-market paid/tail split, with its chain scope</h2>
          <p>
            <strong>{splitHeadlineSentence()}</strong> {splitZeroFieldSentence()}
          </p>
          <p className="chain-split-note" data-payee-split-dates={splitDatesLabel()}>
            <strong>{splitDatesLabel()}</strong>
          </p>
          <p className="chain-split-note" data-payee-split-chain-scope={splitChainScopeSentence()}>
            {splitChainScopeSentence()}
          </p>
          <p className="chain-split-note" data-payee-split-exposure>
            {splitExposureSentence()}
          </p>
          <p className="chain-split-note" data-payee-split-other-chain>
            {splitOtherChainSentence()}
          </p>
          <p className="chain-split-note">{splitReceiptsSentence()}</p>
          <p className="chain-split-note">
            The full split and its four receipts are on the{" "}
            <Link className="chain-split-link" href="/market/payees#payee-split">
              payee market
            </Link>
            .
          </p>
        </section>

        <section className="chain-split-panel" data-payer-concentration data-figure="market.chainSplit.payerConcentration">
          <h2>Payer concentration per app — {PAYER_CONCENTRATION.window.label} on-chain sample</h2>
          <p className="chain-split-note" data-payer-sample>
            <strong>What the sample is:</strong> a {PAYER_CONCENTRATION.window.label} on-chain count of the paying
            wallets into each top app&apos;s committed payout address — <span className="chain-split-code">eth_getLogs</span>{" "}
            <span className="chain-split-code">Transfer</span> logs on EVM chains, and parsed SPL token transfers on Solana
            (requested {PAYER_CONCENTRATION.requestedWindow.label}; window{" "}
            {PAYER_CONCENTRATION.window.fromIso.slice(0, 16).replace("T", " ")}Z to{" "}
            {PAYER_CONCENTRATION.window.toIso.slice(0, 16).replace("T", " ")}Z). A payer is a wallet, not a buyer: the
            chain shows who sent, never who was behind it. <strong>{PAYER_CONCENTRATION.sample.measuredApps} of{" "}
            {PAYER_CONCENTRATION.sample.requestedApps}</strong> top apps by USDC inflow were measured over{" "}
            <strong>{PAYER_CONCENTRATION.sample.measuredChains.length} chains</strong> (
            {PAYER_CONCENTRATION.sample.measuredChains.map((chain) => CHAIN_LABELS[chain] ?? chain).join(", ")});{" "}
            <strong>{PAYER_CONCENTRATION.sample.notMeasuredChains.length} chains are not measured at all</strong> and{" "}
            <strong>{PAYER_CONCENTRATION.sample.notMeasuredApps} apps are not measured</strong> — an unmeasured app or
            chain reads <strong>not measured</strong>, never a zero. The {PAYER_CONCENTRATION.window.label} sample holds{" "}
            <strong>{formatCount(PAYER_CONCENTRATION.sample.transfers6h)} transfers</strong> from{" "}
            <strong data-figure="market.chainSplit.distinctPayers">{formatCount(PAYER_CONCENTRATION.sample.distinctPayers)} distinct payer wallets</strong>.
          </p>
          <p className="chain-split-note" data-payer-r81>
            <strong>Why the noun is wallet:</strong> R81 traced ax1&apos;s top ten payer wallets on-chain on
            2026-12-03. Every one sent only to ax1&apos;s address, and none of the top four had received any USDC
            in the previous 24 hours — pre-funded single-purpose wallets. An agent fleet and an operator&apos;s
            shards both look exactly like that to a <span className="chain-split-code">Transfer</span> log, so this
            page counts wallets and never buyers. A count of buyers needs a seller&apos;s client log, not a chain.
          </p>
          <div className="chain-split-table-wrap">
            <table className="chain-split-table">
              <thead>
                <tr>
                  <th>App</th>
                  <th className="chain-split-num">Distinct payers</th>
                  <th className="chain-split-num">Transfers</th>
                  <th className="chain-split-num">Top payer share</th>
                  <th className="chain-split-num">Top-ten share</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {payerAddresses.map((row) => (
                  <tr key={row.payoutAddress ?? row.host}>
                    <td>
                      <strong>{row.host}</strong>
                      {row.hosts.length > 1 ? (
                        <>
                          <br />
                          <span className="chain-split-note">
                            {row.hosts.length} hostnames, one payout address — counted once
                          </span>
                        </>
                      ) : null}
                      {row.payoutAddress ? (
                        <>
                          <br />
                          <span className="chain-split-code">{row.payoutAddress}</span>
                        </>
                      ) : null}
                    </td>
                    <td className="chain-split-num">
                      {row.status === "measured" ? formatCount(row.distinctPayers) : <span className="chain-split-not-measured">not measured</span>}
                    </td>
                    <td className="chain-split-num">
                      {row.status === "measured" ? formatCount(row.transfers6h) : <span className="chain-split-not-measured">not measured</span>}
                    </td>
                    <td className="chain-split-num">
                      {row.status === "measured" ? formatPayerShare(row.topPayerShare) : <span className="chain-split-not-measured">not measured</span>}
                    </td>
                    <td className="chain-split-num">
                      {row.status === "measured" ? formatPayerShare(row.topTenShare) : <span className="chain-split-not-measured">not measured</span>}
                    </td>
                    <td>{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details className="chain-split-note" data-payer-gaps>
            <summary>Every app and chain the sample could not measure, with its reason</summary>
            <ul>
              {PAYER_CONCENTRATION.apps
                .filter((app) => app.status !== "measured")
                .map((app) => (
                  <li key={app.host}>
                    <strong>{app.host}</strong> — {app.reason ?? "not measured — no reason recorded"}
                  </li>
                ))}
              {PAYER_CONCENTRATION.sample.notMeasuredChains.map((chain) => (
                <li key={chain}>
                  <strong>{CHAIN_LABELS[chain] ?? chain}</strong> ({chain}) — not measured on every app that advertises it
                </li>
              ))}
            </ul>
          </details>
          <p className="chain-split-note" data-payer-dedupe>
            <strong>One payout address, one row.</strong> R73 found a per-seller table that counted{" "}
            <span className="chain-split-code">ax1-new.vercel.app</span> and{" "}
            <span className="chain-split-code">console.ax1.vc</span> separately against one address; here a shared
            address is one payee. Counting the host rows would report <strong>{formatCount(payerBeforeTransfers)} transfers</strong>{" "}
            and <strong>{formatPayerUsd(payerBeforeIncome)}</strong> of USDC inflow; the table counts the address once —{" "}
            <strong>{formatCount(payerAfterTransfers)} transfers</strong> and <strong>{formatPayerUsd(payerAfterIncome)}</strong> —
            excluding <strong>{formatCount(payerDuplicate.transfers)} transfers</strong> and{" "}
            <strong>{formatPayerUsd(payerDuplicate.revenueUsd)}</strong> of double-counted revenue.{" "}
            {payerSharedAddresses.length === 0
              ? "No two apps in this sample share a payout address."
              : `${payerSharedAddresses.length} shared address${payerSharedAddresses.length === 1 ? "" : "es"} in the sample are counted once.`}{" "}
            The transaction count beside the concentration is the same deduplicated count, so a double count cannot hide
            inside a revenue claim.
          </p>
        </section>

        {/* #970: repeat vs one-off, from the same committed payer rows the table above divides. */}
        <RepeatPayerPanel
          rows={repeatRows}
          scope="the six-hour on-chain sample"
          gapLabel={`every seller outside the six-hour sample is ${NOT_MEASURABLE_FROM_COMMITTED_CAPTURES}`}
          gapCount={null}
        />

        {/*
          #1851 / R810: the neither-payee senders as a market class — multi-seller buyers.
          One-off is the per-seller classification above; the fleet is the hourly pair-payer
          class, not this one. The panel carries its own source and capture date.
        */}
        <NonFleetBuyerPanel />

        <section className="chain-split-panel">
          <h2>The chain table is a split of what the capture can count — not of the whole market</h2>
          <WeekHeader week={week} />
          <div className="chain-split-table-wrap">
            <table className="chain-split-table">
              <thead>
                <tr>
                  <th>Chain</th>
                  <th className="chain-split-num">Top-50 sellers listing it</th>
                  <th className="chain-split-num">Counted sellers</th>
                  <th className="chain-split-num">Attributable USDC inflow</th>
                  <th className="chain-split-num">Share of counted</th>
                  <th className="chain-split-num">Not measured sellers</th>
                </tr>
              </thead>
              <tbody>
                {week.chains.map((chain) => (
                  <tr key={chain.chain}>
                    <td>
                      {chain.chainName}
                      <br />
                      <span className="chain-split-code">{chain.chain}</span>
                    </td>
                    <td className="chain-split-num">{chain.listedSellers}</td>
                    <td className="chain-split-num">{chain.countedSellers}</td>
                    <td className={`chain-split-num ${chain.countedIncomeUsd === null ? "chain-split-not-measured" : "chain-split-counted"}`}>
                      {formatUsd(chain.countedIncomeUsd)}
                    </td>
                    <td className="chain-split-num">{formatPercent(chain.shareOfCountedIncome)}</td>
                    <td className="chain-split-num">{chain.notMeasuredSellers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="chain-split-note">
            Every chain except Base reads <strong>not measured</strong>, not a zero. The capture lists those chains on
            multi-chain sellers but publishes one USDC inflow figure for the seller across all of them; splitting it would be
            an allocation, not a measurement. <strong>Attribution is by advertised chain, not by a settlement log:</strong>{" "}
            a seller that advertises one chain is counted there, which is what the capture can support, not proof that no
            transfer arrived elsewhere. The R60 six-hour sample is why this page does not spread the remainder evenly: it
            found the money mostly off Base, so a Base-only count is a floor on Base, not a ceiling on the market.
          </p>
        </section>

        {week.measured ? (
          <section className="chain-split-panel">
            <h2>The sellers the capture cannot split, measured on chain — {week.measured.window.label} sample</h2>
            <p className="chain-split-note">
              A {week.measured.requestedWindow.label} <span className="chain-split-code">eth_getLogs</span> exceeded the free
              endpoints&apos; block-range cap, so the range was sized first and the window shrunk to{" "}
              <strong>{week.measured.window.label}</strong> ({week.measured.window.fromIso.slice(0, 16).replace("T", " ")}Z to{" "}
              {week.measured.window.toIso.slice(0, 16).replace("T", " ")}Z). The sample size is the{" "}
              <strong>transfer count</strong> in each cell (sample total: {week.measured.sample.transfers24h.toLocaleString("en-US")}{" "}
              transfers); it is not a week and it is not x402 revenue. Values are
              address inflow into the seller&apos;s advertised stablecoin payout address.{" "}
              <span data-income-repeat-sentence>{INCOME_REPEAT_WARNING}</span>{" "}
              <span data-inflow-caveat>{INFLOW_CAVEAT}.</span>
            </p>
            <div className="chain-split-table-wrap">
              <table className="chain-split-table">
                <thead>
                  <tr>
                    <th>Seller</th>
                    <th className="chain-split-num">{INFLOW_LABEL} 7d</th>
                    <th className="chain-split-num">USDC inflow / transfer</th>
                    {["eip155:8453", "eip155:42161", "eip155:137"].map((chain) => (
                      <th key={chain} className="chain-split-num">
                        {CHAIN_LABELS[chain] ?? chain} transfers / value
                      </th>
                    ))}
                    <th>Other advertised chains</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {measuredSellers.map(({ seller, row }) => {
                    const evm = ["eip155:8453", "eip155:42161", "eip155:137"];
                    const other = row.perChain.filter((cell) => !evm.includes(cell.chain));
                    return (
                      <tr key={seller.host}>
                        <td>
                          <strong>{seller.host}</strong>
                          {seller.payoutAddressShared ? (
                            <>
                              <br />
                              <span className="chain-split-note">shared payout address</span>
                            </>
                          ) : null}
                        </td>
                        <td className="chain-split-num">{formatUsdWhole(seller.income7dUsd)}</td>
                        <td className="chain-split-num">
                          {(() => { const perTransfer = perTransferIncome(seller.income7dUsd, seller.transfers7d); return perTransfer === null ? "not measured" : `${inflowMoney(perTransfer)}/reported transfer`; })()}
                        </td>
                        {evm.map((chain) => {
                          const cell = measuredCell(row, chain);
                          return (
                            <td key={chain} className="chain-split-num">
                              {cell?.status === "measured" ? (
                                <>
                                  {cell.transfers24h?.toLocaleString("en-US")} / {formatMeasuredCell(cell)}
                                </>
                              ) : (
                                <span className="chain-split-not-measured">not measured</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="chain-split-note">
                          {other.length === 0
                            ? "none"
                            : other.map((cell) => `${cell.chainName}: ${cell.status === "measured" ? `${cell.transfers24h} transfers` : "not measured"}`).join("; ")}
                        </td>
                        <td>{row.status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="chain-split-note">
              Still null with its reason:{" "}
              {week.measured.sellers
                .filter((row) => row.status !== "measured")
                .map((row) => `${row.host} (${[...new Set(row.perChain.map((cell) => cell.reason).filter(Boolean))].join("; ")})`)
                .join(" · ")}
              . The scanned chains are {week.measured.coverage.measuredChains.map((chain) => CHAIN_LABELS[chain] ?? chain).join(", ")}; a chain
              that refused is `not measured — RPC refused &lt;chain&gt;`, and no other chain&apos;s number is substituted.
            </p>
          </section>
        ) : null}

        <section className="chain-split-panel">
          <h2>One row per week, append-only</h2>
          <p className="chain-split-note">
            Each row measures the trailing <strong>{week.window.label ?? "window"}</strong> ending on its capture date.
            A week is appended when a capture lands in a new ISO week; an existing week is never rewritten. The series
            starts at <strong>{week.week}</strong> because that is the first week the observatory captures in the
            committed state cover.
          </p>
          <div className="chain-split-table-wrap">
            <table className="chain-split-table">
              <thead>
                <tr>
                  <th>Week</th>
                  <th>Capture</th>
                  <th>Window ends</th>
                  <th className="chain-split-num">Top-50 USDC inflow</th>
                  <th className="chain-split-num">Counted</th>
                  <th className="chain-split-num">Not measured</th>
                  <th className="chain-split-num" data-figure="market.chainSplit.countedShare">Counted share</th>
                </tr>
              </thead>
              <tbody>
                {CHAIN_SPLIT.weeks.map((row) => (
                  <tr key={row.week} data-row-key={row.week}>
                    <td>{row.week}</td>
                    <td>{row.capture.used.at}</td>
                    <td>{row.window.endsAt}</td>
                    <td className="chain-split-num">{formatUsdWhole(row.market.top50IncomeUsd)}</td>
                    <td className="chain-split-num">{formatUsdWhole(row.split.countedIncomeUsd)}</td>
                    <td className="chain-split-num">{formatUsdWhole(row.split.notMeasuredIncomeUsd)}</td>
                    <td className="chain-split-num">{formatPercent(row.split.shareOfIncomeCounted)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="chain-split-panel">
          <h2>The 50 sellers, with the cell the capture cannot fill left as not measured</h2>
          <WeekHeader week={week} />
          <p className="chain-split-note" data-seller-dedupe>
            <strong>One row per payout address, not per hostname (#720).</strong> R73 found R66 listing two
            hostnames against one address and counting the same revenue twice. Counted by host the table holds{" "}
            <strong>{week.sellers.length} rows</strong> and <strong>{formatUsdWhole(sellerBeforeIncome)}</strong> of
            USDC inflow; grouped by payout address it holds <strong>{dedupedSellers.length} rows</strong> and{" "}
            <strong>{formatUsdWhole(sellerAfterIncome)}</strong>, a difference of{" "}
            <strong>{formatUsdWhole(sellerBeforeIncome - sellerAfterIncome)}</strong> that was the same address counted
            twice. A host with no committed payout address stays its own row, because we cannot claim it shares one.
            The per-payer table above uses the same address unit. <strong data-income-repeat-sentence>{INCOME_REPEAT_WARNING}</strong>{" "}
            <span data-inflow-caveat>{INFLOW_CAVEAT}.</span>
          </p>
          <div className="chain-split-table-wrap">
            <table className="chain-split-table">
              <thead>
                <tr>
                  <th>Seller</th>
                  <th className="chain-split-num">{INFLOW_LABEL} 7d</th>
                  <th className="chain-split-num">USDC inflow / transfer</th>
                  <th>Chains advertised</th>
                  {CHAIN_COLUMNS.map((chain) => (
                    <th key={chain} className="chain-split-num">
                      {CHAIN_LABELS[chain]}
                    </th>
                  ))}
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {dedupedSellers.map((seller) => (
                  <tr key={seller.hosts.join("|")}>
                    <td>
                      <strong>{seller.host}</strong>
                      {seller.hosts.length > 1 ? (
                        <>
                          <br />
                          <span className="chain-split-note">
                            {seller.hosts.length} hostnames, one payout address — counted once
                          </span>
                        </>
                      ) : null}
                    </td>
                    <td className="chain-split-num">{formatUsdWhole(seller.income7dUsd)}</td>
                    <td className="chain-split-num">
                      {(() => { const perTransfer = perTransferIncome(seller.income7dUsd, seller.transfers7d); return perTransfer === null ? "not measured" : `${inflowMoney(perTransfer)}/reported transfer`; })()}
                    </td>
                    <td className="chain-split-code">{seller.networks.join(", ") || "none stated"}</td>
                    {CHAIN_COLUMNS.map((chain) => {
                      const value = formatChainCell(seller, chain);
                      return (
                        <td key={chain} className={`chain-split-num ${chainCellClass(value)}`}>
                          {value}
                        </td>
                      );
                    })}
                    <td>{seller.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="chain-split-note">
            The excluded outlier is <strong>{week.population.excluded.map((entry) => entry.host).join(", ") || "none"}</strong>{" "}
            ({formatUsdWhole(week.population.excluded.reduce((sum, entry) => sum + entry.income7dUsd, 0))}), named in the
            market-series row&apos;s <span className="chain-split-code">excludedProviders</span> and left out of the top 50
            exactly as the market&apos;s counted total leaves it out. {week.population.aliasGroups} alias groups
            ({week.population.hostRows} host rows) were collapsed to {week.population.distinctSellers} distinct sellers
            before ranking.
          </p>
        </section>

        <section className="chain-split-panel">
          <h2>The corrected x402 share against a multi-chain denominator: not measured</h2>
          <p>
            {week.x402Share.reason}. The published Base-only x402 share is not reused here, because swapping its
            single-chain denominator for this multi-chain one would be exactly the comparison R60 warned about. This is
            the remaining gap on #691&apos;s done-when, and it is a measurement, not a presentation change.
          </p>
        </section>

        <section className="chain-split-panel">
          <h2>Where every field comes from</h2>
          <p className="chain-split-note">
            <strong>Sellers, USDC inflow and chains:</strong>{" "}
            <span className="chain-split-code">income7dUsd</span>, <span className="chain-split-code">networks</span>,{" "}
            <span className="chain-split-code">payers7d</span>, <span className="chain-split-code">transfers7d</span>,{" "}
            <span className="chain-split-code">payoutAddressShared</span> and{" "}
            <span className="chain-split-code">largeValueAddress</span> from the observatory capture{" "}
            <a href={week.capture.used.file.replace("docs/state/", "/")}>{week.capture.used.file}</a> (sha256{" "}
            <span className="chain-split-code">{week.capture.used.sha256}</span>, {week.capture.used.rows.toLocaleString("en-US")}{" "}
            rows).
            <br />
            <strong>What <span className="chain-split-code">transfers7d</span> is:</strong> {TRANSFERS_INDEX_NOTE}{" "}
            {TRANSFERS_DEFINITION_CORE}
            <br />
            <strong>Market denominator and outlier:</strong>{" "}
            <span className="chain-split-code">income7dCounted</span>, <span className="chain-split-code">providers</span>,{" "}
            <span className="chain-split-code">withTransfer</span> and{" "}
            <span className="chain-split-code">excludedProviders</span> from{" "}
            <span className="chain-split-code">{CHAIN_SPLIT.source.marketSeries}</span> row{" "}
            <strong>{week.market.at}</strong>.
            <br />
            <strong>Payer concentration (#720):</strong> the committed payer rows in{" "}
            <span className="chain-split-code">market-payer-concentration.generated.json</span> — the{" "}
            {PAYER_CONCENTRATION.window.label} <span className="chain-split-code">eth_getLogs</span> sample in which each
            payer address maps to its transfer count. Distinct payers, the top payer share and the top-ten share are
            divisions of those rows; the generated-at time is <strong>{PAYER_CONCENTRATION.generatedAt}</strong>.
            <br />
            <strong>Banned by the data:</strong> a per-seller per-chain USDC inflow figure. The capture has no such field, so no
            number on this page is an allocation of an income figure across chains.
          </p>
          <p className="chain-split-note">
            Machine-readable: <a className="chain-split-link" href="/api/market/chain-split">/api/market/chain-split</a>{" "}
            (the committed series, including every seller row).
          </p>
        </section>
      </div>
    </main>
  );
}

import type { Metadata } from "next";
import Link from "next/link";

import { PayeeCohortPanel } from "@/components/PayeeCohortPanel";
import { PayeeSourceSetPanel } from "@/components/PayeeSourceSetPanel";
import { ProviderPayoutPanel } from "@/components/ProviderPayoutPanel";
import { SharedPayeeAttributionSection } from "@/components/SharedPayeeAttributionPanel";
import { SharedSellerOverlapPanel } from "@/components/SharedSellerOverlapPanel";
import { RepeatPayerPanel } from "@/components/RepeatPayerPanel";
import { NonFleetBuyerPanel } from "@/components/NonFleetBuyerPanel";
import { IncomeScopePanel } from "@/components/IncomeScopePanel";
import { INFLOW_LABEL, money as inflowMoney, perTransferIncome } from "@/lib/market-inflow";

import {
  INCOME_REPEAT_WARNING,
  PAYEE_MARKET,
  PAYEE_MARKET_LIMITS,
  formatCount,
  formatShare,
  formatUsd,
  incomeRankingSentence,
  incomeRepeatSentence,
  incomeVersusTransfersSentence,
  largestPayeeSentence,
  marketTotalsSentence,
  noAddressSentence,
  payeeTotalSentence,
  shortAddress,
  topTwoSentence,
  zeroAddressSentence,
} from "@/lib/market-payees";
import { MARKET_PAYEES } from "@/lib/payee-figures";
import { sharedPayeeFor } from "@/lib/shared-payee-attribution";
import {
  PAYEE_SPLIT,
  formatSplitCount,
  formatSplitUsd,
  splitChainScopeSentence,
  splitDatesLabel,
  splitExposureSentence,
  splitHeadlineSentence,
  splitOtherChainSentence,
  splitReceiptsSentence,
  splitUnreadChains,
  splitZeroFieldSentence,
} from "@/lib/market-payee-split";
import { NOT_MEASURABLE_FROM_COMMITTED_CAPTURES, payeeMarketCoverage, payeeMarketRepeatRows } from "@/lib/market-repeat-payers";
import { TRANSFERS_DEFINITION_CORE, TRANSFERS_INDEX_LABEL, TRANSFERS_INDEX_RANGE, TRANSFERS_INDEX_UNIT } from "@/lib/transfers-index";
import {
  CLUSTER_LIMITS,
  PAYEE_CLUSTERS,
  clusterHeadlineSentence,
  clusterNamesSentence,
  clusterRepeatSentence,
  clusterSourceSentence,
  formatClusterCount,
  formatClusterShare,
  formatClusterUsd,
  incomeExclusionSentence,
} from "@/lib/payee-clusters";
import {
  PAYEE_VIEW,
  payeeViewCutSentence,
  payeeViewHeadlineSentence,
  payeeViewMultiHostSentence,
  payeeViewPopulationSentence,
  payeeViewUnitSentence,
} from "@/lib/payee-view";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "The x402 market, counted per payee",
  description:
    "The market total joined onto the payTo address from the unpaid challenge: distinct payees, the top-two concentration, USDC inflow ranked per payee with the per-host repeat stated, and the zero address reported as no address with its USDC inflow excluded from every total.",
  robots: { index: true, follow: true },
};

/**
 * `/market/payees` — the payee-level market (#809 / R146).
 *
 * The page types no figure. Every number is read from `market-payees.generated.json`, derived by
 * `scripts/gen-market-payees.mjs` from the #803 payee sweep and the dated volume capture. The zero
 * address is a **no-address** block, not a seller: its $1.25B of income is printed beside the totals,
 * never inside them, and it appears in no table row.
 */
export default function PayeeMarketPage() {
  const market = PAYEE_MARKET;
  const top = market.payees.slice(0, 20);
  const incomeTop = market.incomeRanking.top;
  const repeatExample = incomeTop.find((row) => row.hosts > 1) ?? market.payees.find((row) => row.hosts > 1) ?? null;
  const zero = market.noAddress.zeroAddress;
  const repeatRows = payeeMarketRepeatRows(market);
  const repeatCoverage = payeeMarketCoverage(market);
  const totalPerTransfer = perTransferIncome(market.totals.incomeUsd, market.totals.transfers7d);
  const perTransfer = (incomeUsd: number, transfers7d: number): string => {
    const average = perTransferIncome(incomeUsd, transfers7d);
    return average === null ? "not measured" : inflowMoney(average);
  };

  return (
    <main className="mx-auto max-w-6xl break-words px-6 py-16">
      <p className="text-xs uppercase tracking-wide text-ink/40">The x402 market · per payee</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-ink">The market, counted per seller</h1>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-ink/70">
        This page joins the dated 7-day volume onto the <strong>payTo address in the unpaid challenge</strong>, so the
        market is counted per payee rather than per hostname. It is derived from the{" "}
        <Link className="underline underline-offset-2" href="/price-index/advertised">
          #803 payee sweep
        </Link>{" "}
        and the observatory capture of <strong>{market.sources.volume.captureAt ?? "an unstated date"}</strong>;{" "}
        <strong>nothing was re-swept</strong>, and the guard re-derives every figure from the two committed inputs.
      </p>

      <section className="mt-8 grid gap-4 sm:grid-cols-3" data-payee-market-totals>
        <div className="rounded border border-ink/15 bg-ink/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-ink/40">distinct payees with volume</p>
          <p
            className="mt-1 text-3xl font-bold text-ink"
            data-market-payee-total={MARKET_PAYEES.count}
            data-market-payee-total-date={MARKET_PAYEES.date}
            data-figure="market.payees.count"
          >
            {formatCount(MARKET_PAYEES.count)}
          </p>
          <p className="mt-1 text-xs text-ink/55">
            on {formatCount(market.join.joinedHosts)} of {formatCount(market.join.sweptHosts)} swept hosts
          </p>
          <p className="mt-1 text-xs text-ink/55" data-market-payee-dates>
            swept {MARKET_PAYEES.date} · volume capture {MARKET_PAYEES.joinedDate ?? "unstated"}
          </p>
        </div>
        <div className="rounded border border-ink/15 bg-ink/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-ink/40">{TRANSFERS_INDEX_LABEL}</p>
          <p className="mt-1 text-3xl font-bold text-ink" data-figure="market.payees.transfers7d">{formatCount(market.totals.transfers7d)}</p>
          <p className="mt-1 text-xs text-ink/55">
            de-duplicated per payee, 7-day observatory window · {TRANSFERS_INDEX_RANGE}; {TRANSFERS_INDEX_UNIT}
          </p>
          <p className="mt-1 text-xs text-ink/55" data-transfers-definition>
            {TRANSFERS_DEFINITION_CORE}
          </p>
        </div>
        <div className="rounded border border-ink/15 bg-ink/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-ink/40">{INFLOW_LABEL} · relative index</p>
          <p className="mt-1 text-3xl font-bold text-ink" data-figure="market.payees.income">{formatUsd(market.totals.incomeUsd)}</p>
          <p className="mt-1 text-xs text-ink/55">after the no-address block leaves the total</p>
          <p className="mt-1 text-xs text-ink/55" data-inflow-caveat>{INFLOW_LABEL}, not x402 revenue: includes non-x402 receipts</p>
          <p className="mt-1 text-xs text-ink/55" data-income-per-transfer>
            {totalPerTransfer === null ? "Average per reported transfer: not measured (no reported transfers)." : `Average ${inflowMoney(totalPerTransfer)} per reported transfer, de-duplicated.`}
          </p>
        </div>
      </section>

      {/*
        R169 (2026-12-06): the observatory's `transfers7d`/`income7dUsd` cannot be reproduced from the chain — an
        on-chain sample of the top payees runs about 5.8x lower. The ranking survives because it is one consistent
        measure applied to everyone; the absolute figure does not. So the totals above are labelled as an index and
        this sentence is the claim they used to make, withdrawn.
      */}
      <p className="mt-3 max-w-3xl text-xs leading-relaxed text-ink/55" data-volume-index-note>
        <strong>These totals are a relative index, not settled value.</strong> They are the observatory&apos;s
        <code className="mx-1">transfers7d</code> and <code className="mx-1">income7dUsd</code> fields; an on-chain
        sample of the top payees runs about <strong>5.8× lower</strong> than they imply, because the field cannot be
        reproduced from the USDC transfers it describes (R169, 2026-12-06). The ranking below is still a fair comparison —
        one measure applied to every payee — but a dollar figure here is not money that settled.
      </p>

      <ProviderPayoutPanel />

      {/*
        #1801 / R730: the income field is one count per payout address, summed over every chain the
        address is published on. A multi-chain host's figure is across the shared payee set, not Base,
        and the per-chain split is printed where it was measured.
      */}
      <IncomeScopePanel />

      {/*
        * #1557 / R452: the outside-cohort split from the later captures (sweep 2026-12-14, volume
        * 2026-12-16). It is a separate measurement from the 2026-12-05/06 market above; every sentence
        * carries its chain scope and both dates, and the zero field is a Base-USDC statement, not
        * "no payment anywhere".
        */}
      <section
        id="payee-split"
        className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5"
        data-payee-split
      >
        <p className="text-xs uppercase tracking-wide text-ink/40">R452 · the paid/tail split and its chain scope</p>
        <h2 className="mt-1 text-lg font-bold tracking-tight text-ink" data-payee-split-headline>
          {splitHeadlineSentence()}
        </h2>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-split-dates={splitDatesLabel()}>
          <strong>{splitDatesLabel()}</strong> — a separate measurement from the 2026-12-05/06 market above: the split
          reproduces R168 from the 2026-12-14 host sweep joined to the 2026-12-16 observatory volume capture.
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-split-zero-field>
          {splitZeroFieldSentence()}
        </p>
        <p
          className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70"
          data-payee-split-chain-scope={splitChainScopeSentence()}
        >
          {splitChainScopeSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-split-exposure>
          {splitExposureSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-split-other-chain>
          {splitOtherChainSentence()}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-3 text-left text-xs text-ink/50">
              The {formatSplitCount(PAYEE_SPLIT.otherChainRead.payeesWithReceipt)} of{" "}
              {formatSplitCount(PAYEE_SPLIT.population.outsideUnpaid)} unpaid-tail payees with a USDC receipt on{" "}
              {PAYEE_SPLIT.otherChainRead.chainsRead.map((row) => row.name).join(", ")} in the same 7-day window. The
              observatory&apos;s field reports 0 on all four host rows; the receipts are address inflows, not proof of
              x402 revenue unless the listed price matches.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">host</th>
                <th className="py-2 pr-4 font-normal">chain</th>
                <th className="py-2 pr-4 font-normal">transfers</th>
                <th className="py-2 pr-4 font-normal">amount</th>
                <th className="py-2 pr-4 font-normal">listed price</th>
                <th className="py-2 pr-4 font-normal">shape</th>
                <th className="py-2 font-normal">listed price matched</th>
              </tr>
            </thead>
            <tbody>
              {PAYEE_SPLIT.otherChainRead.receipts.map((receipt) => (
                <tr key={receipt.payee} className="border-t border-ink/10" data-payee-split-receipt={receipt.host ?? receipt.payee}>
                  <td className="py-2 pr-4">
                    <strong>{receipt.host}</strong>
                    <br />
                    <span className="font-mono text-xs text-ink/50" title={receipt.payee}>
                      {shortAddress(receipt.payee)}
                    </span>
                  </td>
                  <td className="py-2 pr-4">{receipt.chains.join(", ")}</td>
                  <td className="py-2 pr-4">{formatSplitCount(receipt.transfers7d)}</td>
                  <td className="py-2 pr-4">{formatSplitUsd(receipt.amountUsd)}</td>
                  <td className="py-2 pr-4">{formatSplitUsd(receipt.listedPriceUsd)}</td>
                  <td className="py-2 pr-4 text-xs leading-relaxed">{receipt.shape}</td>
                  <td className="py-2">{receipt.atListedPrice ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-split-caveat>
          {splitReceiptsSentence()}
        </p>
        <div className="mt-3 max-w-4xl text-xs leading-relaxed text-ink/60" data-payee-split-unread>
          <strong>Unread chains:</strong> {splitUnreadChains()}.{" "}
          {PAYEE_SPLIT.otherChainRead.unreadChains.map((row, index) => (
            <span key={row.chain}>
              {index > 0 ? " · " : ""}
              <strong>{row.label}</strong> ({row.reason})
            </span>
          ))}
          .
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          Derived by <span className="font-mono">scripts/gen-market-payee-split.mjs</span> from the committed{" "}
          <span className="font-mono">{PAYEE_SPLIT.sources.research.file}</span> (
          <span className="font-mono">{PAYEE_SPLIT.sources.research.sha256.slice(0, 12)}</span>); the guard re-derives
          the split, its dates and its chain scope.
        </p>
      </section>

      {/*
        * #813 / R148: the income column is the payee's total repeated on each hostname. This note is
        * printed once over every earnings figure on the page, and each income cell repeats the count.
        */}
      <section className="mt-6 rounded border border-ink/15 bg-ink/[0.03] p-5" data-income-repeat-warning>
        <h2 className="text-sm font-bold text-ink">USDC inflow is per payee, and the host count is not a multiplier</h2>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-repeat-sentence>
          {INCOME_REPEAT_WARNING} The hosts column is how many times each payee&apos;s total is repeated — never how
          many times to multiply it.
        </p>
        {repeatExample ? (
          <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-repeat-example>
            For example, {shortAddress(repeatExample.address)} reports {formatUsd(repeatExample.incomeUsd)}:{" "}
            {incomeRepeatSentence(repeatExample.hosts)}.
          </p>
        ) : null}
      </section>

      <section className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5" data-payee-market-concentration>
        <h2 className="text-sm font-bold text-ink">The concentration, stated explicitly</h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-top-two data-figure="market.payees.concentration.topTwo">
          {topTwoSentence()}
        </p>
        <p className="mt-3 max-w-4xl border-l-2 border-ink/20 pl-4 text-base font-semibold leading-relaxed text-ink" data-largest-payee>
          {largestPayeeSentence()}
        </p>
      </section>

      {/*
        * #942: a second, deliberately separate measurement. The market above is the observatory's
        * 7-day volume joined to the payee sweep; this section is the advertised catalogue capture.
        * It publishes share of accepts because `amount` is atomic units of 49 different assets with
        * no decimals field — a dollar sum here would be invented.
        */}
      <section className="mt-10 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5" data-payee-catalogue-view>
        <p className="text-xs uppercase tracking-wide text-ink/40">A different measurement · the advertised catalogue</p>
        <h2 className="mt-1 text-sm font-bold text-ink">
          {formatCount(PAYEE_VIEW.concentration.population)} distinct payees in the {PAYEE_VIEW.capture.date} catalogue
        </h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-view-population>
          {payeeViewPopulationSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-view-unit>
          {payeeViewUnitSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-view-multihost>
          {payeeViewMultiHostSentence()}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-3 text-left text-xs text-ink/50">
              Share of the {formatCount(PAYEE_VIEW.concentration.totalAccepts)} advertised accepts, not of paid
              volume. The population is the {formatCount(PAYEE_VIEW.concentration.population)} distinct payees in
              the capture read {PAYEE_VIEW.capture.measuredAt}.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">payee cut</th>
                <th className="py-2 pr-4 font-normal">payees</th>
                <th className="py-2 pr-4 font-normal">accepts</th>
                <th className="py-2 font-normal" data-figure="market.payees.catalogue.concentration">share of accepts</th>
              </tr>
            </thead>
            <tbody>
              {PAYEE_VIEW.concentration.cuts.map((cut) => (
                <tr key={cut.requested} className="border-t border-ink/10" data-payee-view-cut={cut.requested} data-row-key={cut.requested}>
                  <td className="py-2 pr-4">top {formatCount(cut.requested)}</td>
                  <td className="py-2 pr-4">{formatCount(cut.payees)}</td>
                  <td className="py-2 pr-4">{formatCount(cut.accepts)}</td>
                  <td className="py-2">{formatShare(cut.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-view-308>
          {payeeViewCutSentence(PAYEE_VIEW.concentration.cuts.find((cut) => cut.requested === 308) ?? PAYEE_VIEW.concentration.cuts[0])}
        </p>
        <p className="mt-3 max-w-4xl border-l-2 border-ink/20 pl-4 text-sm font-semibold leading-relaxed text-ink" data-payee-view-headline>
          {payeeViewHeadlineSentence()}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink/50">
          Derived by <span className="font-mono">scripts/gen-payee-view.mjs</span> from the committed{" "}
          <span className="font-mono">{PAYEE_VIEW.capture.file}</span>; the guard re-derives every figure from that
          capture. The capture header counts {formatCount(PAYEE_VIEW.capture.payees)} lower-cased payees from{" "}
          {formatCount(PAYEE_VIEW.capture.rawPayeeStrings)} raw strings.
        </p>
      </section>

      {/*
        #1789 / R725 / R726: income by payee cluster with the host count beside it. A cluster is
        R724's seller unit (co-occurrence on a host); the income is de-duplicated per cluster
        because income7dUsd is the payee's own value repeated on every host that shares it.
        The anti-correlation is the finding: the biggest fleets by host count earn dollars.
      */}
      <section className="mt-10" data-payee-clusters>
        <h2 className="text-xl font-bold tracking-tight text-ink">USDC inflow by payee cluster, with the host count beside it</h2>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-cluster-headline>
          {clusterHeadlineSentence()}
        </p>
        <p className="mt-2 max-w-4xl border-l-2 border-ink/20 pl-4 text-sm font-semibold leading-relaxed text-ink" data-income-exclusion>
          {incomeExclusionSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-cluster-names>
          {clusterNamesSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-cluster-repeat>
          {clusterRepeatSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/55" data-cluster-rule>
          <strong>The cluster rule (the same one as the seller count):</strong> {PAYEE_CLUSTERS.rule}{" "}
          <strong>The income rule:</strong> {PAYEE_CLUSTERS.incomeRule}
        </p>

        <p className="mt-4 pb-3 text-xs text-ink/50">
          The {PAYEE_CLUSTERS.topClusters.length} clusters with the most de-duplicated 7-day USDC inflow. Hosts is the
          number of hostnames in the cluster, not a multiplier of the USDC inflow. The per-transfer average is not
          measured for a cluster row in this record; the market band panel measures it per host.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-xs sm:table-auto sm:text-sm">
            <thead>
              <tr className="text-left text-ink/50">
                <th className="hidden py-2 pr-2 font-normal sm:table-cell sm:pr-4">#</th>
                <th className="py-2 pr-2 font-normal sm:pr-4">cluster</th>
                <th className="hidden py-2 pr-2 text-right font-normal sm:table-cell sm:pr-4" title="hostnames in the cluster — a seller unit, not a count to multiply the income by">
                  hosts
                </th>
                <th className="hidden py-2 pr-4 text-right font-normal sm:table-cell" title="payees in the cluster — one seller can publish several addresses">
                  payees
                </th>
                <th className="py-2 pr-2 text-right font-normal sm:pr-4" title="per cluster, de-duplicated: the payee's own USDC inflow, never the host count times a value">USDC inflow</th>
                <th className="hidden py-2 text-right font-normal sm:table-cell">share of USDC inflow</th>
              </tr>
            </thead>
            <tbody>
              {PAYEE_CLUSTERS.topClusters.map((row) => (
                <tr key={row.label} className="border-t border-ink/10" data-cluster-rank={row.rank}>
                  <td className="hidden py-2 pr-2 text-ink/40 sm:table-cell sm:pr-4">{row.rank}.</td>
                  <td className="py-2 pr-2 sm:pr-4">
                    {row.label}
                    <span className="mt-0.5 block text-[11px] text-ink/45 sm:hidden">
                      {formatClusterCount(row.hosts)} host{row.hosts === 1 ? "" : "s"} · {formatClusterCount(row.payees.length)} payee{row.payees.length === 1 ? "" : "s"}
                    </span>
                  </td>
                  <td className="hidden whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:table-cell sm:pr-4">{formatClusterCount(row.hosts)}</td>
                  <td className="hidden py-2 pr-4 text-right tabular-nums sm:table-cell">{formatClusterCount(row.payees.length)}</td>
                  <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:pr-4" title={formatClusterUsd(row.incomeUsd)}>{formatClusterUsd(row.incomeUsd)}</td>
                  <td className="hidden py-2 text-right tabular-nums sm:table-cell">{formatClusterShare(row.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="mt-8 text-sm font-bold text-ink">The biggest host-count fleets, and what they earn</h3>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-cluster-fleet-sentence>
          Ranked by host count instead, the order inverts: the fleets with the most hosts earn a fraction of the
          sellers above.
        </p>
        <p className="mt-4 pb-3 text-xs text-ink/50">
          The {PAYEE_CLUSTERS.hostFleets.length} clusters with the most hosts. A large host count is a large footprint,
          not a large USDC inflow.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-xs sm:table-auto sm:text-sm">
            <thead>
              <tr className="text-left text-ink/50">
                <th className="hidden py-2 pr-2 font-normal sm:table-cell sm:pr-4">#</th>
                <th className="py-2 pr-2 font-normal sm:pr-4">cluster</th>
                <th className="hidden py-2 pr-2 text-right font-normal sm:table-cell sm:pr-4">hosts</th>
                <th className="hidden py-2 pr-4 text-right font-normal sm:table-cell">payees</th>
                <th className="py-2 pr-2 text-right font-normal sm:pr-4" title="per cluster, de-duplicated: the payee's own USDC inflow, never the host count times a value">USDC inflow</th>
                <th className="hidden py-2 text-right font-normal sm:table-cell">share of USDC inflow</th>
              </tr>
            </thead>
            <tbody>
              {PAYEE_CLUSTERS.hostFleets.map((row) => (
                <tr key={row.label} className="border-t border-ink/10" data-fleet-rank={row.rank}>
                  <td className="hidden py-2 pr-2 text-ink/40 sm:table-cell sm:pr-4">{row.rank}.</td>
                  <td className="py-2 pr-2 sm:pr-4">
                    {row.label}
                    <span className="mt-0.5 block text-[11px] text-ink/45 sm:hidden">
                      {formatClusterCount(row.hosts)} host{row.hosts === 1 ? "" : "s"} · {formatClusterCount(row.payees.length)} payee{row.payees.length === 1 ? "" : "s"}
                    </span>
                  </td>
                  <td className="hidden whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:table-cell sm:pr-4">{formatClusterCount(row.hosts)}</td>
                  <td className="hidden py-2 pr-4 text-right tabular-nums sm:table-cell">{formatClusterCount(row.payees.length)}</td>
                  <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums sm:pr-4" title={formatClusterUsd(row.incomeUsd)}>{formatClusterUsd(row.incomeUsd)}</td>
                  <td className="hidden py-2 text-right tabular-nums sm:table-cell">{formatClusterShare(row.share)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="mt-3 max-w-4xl break-words text-xs leading-relaxed text-ink/55" data-cluster-source>
          {clusterSourceSentence()}
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink/55">
          {CLUSTER_LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      </section>

      <section className="mt-8 rounded border border-amber-600/30 bg-amber-500/[0.06] p-5" data-zero-address>
        <h2 className="text-sm font-bold text-ink">The zero address is no address, not a seller</h2>
        <p className="mt-3 max-w-4xl text-sm leading-relaxed text-ink/70" data-zero-address-sentence>
          {zeroAddressSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{noAddressSentence()}</p>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">
          The zero address is <span className="font-mono">{zero.address}</span>. It is excluded from the payee count and
          from every transfer and USDC inflow total above; the amount shown here is the amount that left those totals.
        </p>
      </section>

      <section className="mt-10" data-payee-income-ranking>
        <h2 className="text-xl font-bold tracking-tight text-ink">The top ten payees by USDC inflow</h2>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-ranking-sentence>
          {incomeRankingSentence()}
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-income-versus-transfers>
          {incomeVersusTransfersSentence()}
        </p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-3 text-left text-xs text-ink/50">
              Ranked by each payee&apos;s own USDC inflow, never by a per-host figure. <strong>Host-order rank</strong> is
              where the payee&apos;s highest-inflow host sat when hosts are ranked by the same USDC inflow column; a payee
              ranks higher here by the number of repeated host entries above it. The USDC inflow cell repeats the
              per-payee warning with that payee&apos;s own host count.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">#</th>
                <th className="py-2 pr-4 font-normal">payee</th>
                <th className="py-2 pr-4 font-normal" title="hostnames advertising this address as their primary payTo — the N in the repeat warning">
                  hosts
                </th>
                <th className="py-2 pr-4 font-normal">transfers</th>
                <th className="py-2 pr-4 font-normal">USDC inflow · per payee</th>
                <th className="py-2 pr-4 font-normal" title="USDC inflow divided by the payee's de-duplicated reported transfers.">USDC inflow / transfer</th>
                <th className="py-2 pr-4 font-normal">share of USDC inflow</th>
                <th className="py-2 font-normal">host-order rank</th>
              </tr>
            </thead>
            <tbody>
              {incomeTop.map((row) => (
                <tr key={row.address} className="border-t border-ink/10" data-income-rank={row.rank}>
                  <td className="py-2 pr-4 text-ink/40">{row.rank}.</td>
                  <td className="py-2 pr-4 font-mono text-xs" title={row.address}>
                    {shortAddress(row.address)}
                    {sharedPayeeFor(row.address) ? (
                      <span
                        className="ml-2 rounded-full border border-amber-600/40 bg-amber-500/10 px-2 py-0.5 font-sans text-[10px] font-semibold text-ink/75"
                        data-shared-payee-badge={row.address}
                        title={`shared payee — ${sharedPayeeFor(row.address)?.candidate_hosts.length ?? 0} candidate hosts; see the shared-payee attribution below`}
                      >
                        shared payee
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-4">{formatCount(row.hosts)}</td>
                  <td className="py-2 pr-4">{formatCount(row.transfers7d)}</td>
                  <td className="py-2 pr-4" title={incomeRepeatSentence(row.hosts)}>
                    {formatUsd(row.incomeUsd)}
                  </td>
                  <td className="py-2 pr-4">{perTransfer(row.incomeUsd, row.transfers7d)}</td>
                  <td className="py-2 pr-4">{formatShare(row.shareOfIncome)}</td>
                  <td className="py-2">
                    {formatCount(row.hostOrderRank)}
                    {row.rankChange > 0 ? <span className="ml-2 text-ink/50">+{row.rankChange}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-bold tracking-tight text-ink">The top 20 payees by transfers</h2>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{marketTotalsSentence()}</p>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-3 text-left text-xs text-ink/50">
              {formatCount(market.totals.payees)} payees in the artefact; the 20 largest by de-duplicated transfers are
              shown. The USDC inflow column is each payee&apos;s own total, repeated on its hosts — it is not a per-host
              figure, and it is not added across hosts. Full addresses are in the committed{" "}
              <span className="font-mono">market-payees.generated.json</span>.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">payee</th>
                <th className="py-2 pr-4 font-normal" title="hostnames advertising this address as their primary payTo">
                  hosts
                </th>
                <th className="py-2 pr-4 font-normal">transfers</th>
                <th className="py-2 pr-4 font-normal">share of transfers</th>
                <th className="py-2 pr-4 font-normal">USDC inflow</th>
                <th className="py-2 font-normal" title="USDC inflow divided by the payee's de-duplicated reported transfers.">USDC inflow / transfer</th>
              </tr>
            </thead>
            <tbody>
              {top.map((row, index) => (
                <tr key={row.address} className="border-t border-ink/10">
                  <td className="py-2 pr-4 font-mono text-xs" title={row.address}>
                    <span className="mr-2 text-ink/40">{index + 1}.</span>
                    {shortAddress(row.address)}
                    {sharedPayeeFor(row.address) ? (
                      <span
                        className="ml-2 rounded-full border border-amber-600/40 bg-amber-500/10 px-2 py-0.5 font-sans text-[10px] font-semibold text-ink/75"
                        data-shared-payee-badge={row.address}
                        title={`shared payee — ${sharedPayeeFor(row.address)?.candidate_hosts.length ?? 0} candidate hosts; see the shared-payee attribution below`}
                      >
                        shared payee
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-4">{formatCount(row.hosts)}</td>
                  <td className="py-2 pr-4">{formatCount(row.transfers7d)}</td>
                  <td className="py-2 pr-4">{formatShare(row.transfers7d / market.totals.transfers7d)}</td>
                  <td className="py-2 pr-4" title={incomeRepeatSentence(row.hosts)}>
                    {formatUsd(row.incomeUsd)}
                  </td>
                  <td className="py-2">{perTransfer(row.incomeUsd, row.transfers7d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/*
        #1949 / R807: the shared seller row and its overlap. The 6 senders paying both 0x480cd4 and
        0x3574 are multi-seller x402scan buyers (unique_sellers 24–352); only 27 of their 15,912
        transfers go to the shared address. x402scan's seller rows are address-only and the overlap
        is not the shared payee's demand.
      */}
      <SharedSellerOverlapPanel />

      <SharedPayeeAttributionSection />

      {/*
        #1830 / R788: the payee set from both sources. The challenge names a payTo per network
        on one path; the observatory report's payoutAddresses is the union of per-route payees
        and any shared set, so it can be wider. The payee is a treasury (R57/R262) and x402 is
        9.0% by count / 0.02% by value of Base USDC (R777).
      */}
      <PayeeSourceSetPanel />

      {/*
        #1501: the 7-day Base payer cohort for the 260 organic sellers' 59 payees, beside the
        6-hour sample and the reported multi-chain payers7d. Every figure carries its window and
        chain scope; wallets are addresses, not buyers, and a repeat wallet is never attributed
        to the seller.
      */}
      <PayeeCohortPanel />

      {/*
        #970: repeat vs one-off per seller, from the only committed rows that carry payer identity.
        The panel refuses to render a figure without its source; sellers the committed captures cannot
        classify render the explicit "not measurable" sentence with the missing field named.
      */}
      <RepeatPayerPanel
        rows={repeatRows}
        scope="this market"
        gapLabel={`other payees in this market are ${NOT_MEASURABLE_FROM_COMMITTED_CAPTURES}`}
        gapCount={repeatCoverage.unmeasured}
      />

      {/*
        #1851 / R810: the third buyer class beside the payee fleets and one-off wallets above.
        The 68 neither-payee senders are multi-seller buyers, not a fleet and not one-off; the
        50 payees outside the sweep's host map are surfaced beside the class.
      */}
      <NonFleetBuyerPanel />

      <section className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5">
        <h2 className="text-sm font-bold text-ink">What this measurement can and cannot say</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink/70">
          {PAYEE_MARKET_LIMITS.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
        <p className="mt-3 text-xs leading-relaxed text-ink/50">{payeeTotalSentence()}</p>
      </section>
    </main>
  );
}

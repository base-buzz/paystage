import {
  COHORT_ARTEFACT,
  PAYEE_COHORTS,
  SIX_HOUR_SAMPLE,
  assertPayeeCohortTraceable,
  cohortWindowLabel,
  formatCohortCount,
  formatCohortShare,
  formatTransfersPerWallet,
  payeeCohortConcentration,
  payeeCohortSummary,
  reportedPayersLabel,
  shortCohortAddress,
  sixHourSampleByPayee,
  type PayeeCohortArtifact,
  type PayeeCohortRow,
  type SixHourSample,
} from "@/lib/payee-cohorts";

/**
 * #1501 — the 7-day Base payer cohort, read from `payee-cohorts.generated.json` and shown
 * beside the 6-hour sample and the reported multi-chain `payers7d`.
 *
 * Every 7-day Base figure carries the window and `chain="base"` in its data attributes and
 * sits under a column/section header that prints both. The 6-hour sample and the reported
 * count are labelled with their own windows and chain scopes; the page never adds the three
 * together, never calls a wallet a buyer, and never says who a repeat wallet belongs to.
 */

function BaseCohortFigures({ row, windowLabel }: { row: PayeeCohortRow; windowLabel: string }) {
  return (
    <>
      <span
        className="block font-semibold text-ink"
        data-payee-cohort-figure="base-transfers"
        data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
      >
        {formatCohortCount(row.baseTransfers)} transfers
      </span>
      <span
        className="mt-0.5 block text-xs text-ink/70"
        data-payee-cohort-figure="base-payers"
        data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
      >
        {formatCohortCount(row.basePayers)} wallets · {formatCohortCount(row.oneOff)} one-off ·{" "}
        {formatCohortCount(row.repeat)} repeat ({formatCohortCount(row.highRepeat)} high-repeat 10+)
      </span>
      <span
        className="mt-1 block text-[11px] leading-snug text-ink/65"
        data-payee-cohort-figure="base-concentration"
        data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
      >
        top1 {formatCohortShare(row.top1Share)} · top10 {formatCohortShare(row.top10Share)} of transfers
      </span>
    </>
  );
}

function SixHourCell({ sample }: { sample: SixHourSample | undefined }) {
  const windowLabel = `${SIX_HOUR_SAMPLE.label} · ${SIX_HOUR_SAMPLE.chainScope} · ${SIX_HOUR_SAMPLE.captureDate}`;
  if (!sample) {
    return (
      <span
        className="text-xs text-ink/65"
        data-payee-cohort-figure="six-hour"
        data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain={SIX_HOUR_SAMPLE.chainScope}
      >
        not in the 6-hour sample
      </span>
    );
  }
  return (
    <span
      className="text-xs text-ink/70"
      data-payee-cohort-figure="six-hour"
      data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain={SIX_HOUR_SAMPLE.chainScope}
    >
      {formatCohortCount(sample.distinctPayers)} wallets · {formatCohortCount(sample.oneOffWallets)} one-off ·{" "}
      {formatCohortCount(sample.repeatWallets)} repeat · {formatCohortCount(sample.transfers)} transfers
      <span className="mt-1 block text-[11px] leading-snug text-ink/65">
        {sample.host} · {SIX_HOUR_SAMPLE.label} sample
      </span>
    </span>
  );
}

function ReportedCell({ value, label }: { value: number; label: string }) {
  return (
    <span
      className="font-semibold text-ink"
      data-payee-cohort-figure="reported-payers7d"
      data-payee-cohorts-window={label} data-payee-cohorts-chain="multi-chain"
    >
      {formatCohortCount(value)}
    </span>
  );
}

export function PayeeCohortPanel({ artifact = PAYEE_COHORTS }: { artifact?: PayeeCohortArtifact }) {
  assertPayeeCohortTraceable(artifact.payees, artifact);
  const rows = artifact.payees;
  const summary = payeeCohortSummary(rows, artifact);
  const concentration = payeeCohortConcentration(rows, artifact);
  const topPayee = concentration.topPayee;
  const sixHour = sixHourSampleByPayee();
  const topPayeeHost = topPayee ? sixHour[topPayee.payee.toLowerCase()]?.host : undefined;
  const windowLabel = cohortWindowLabel(artifact);
  const sixHourWindow = `${SIX_HOUR_SAMPLE.label} · ${SIX_HOUR_SAMPLE.chainScope} · ${SIX_HOUR_SAMPLE.captureDate}`;
  const reportedWindow = reportedPayersLabel(artifact);
  const measuredSixHour = rows.filter((row) => sixHour[row.payee.toLowerCase()]).length;

  return (
    <section
      id="payee-cohorts"
      data-payee-cohorts
      data-payee-cohorts-window={windowLabel}
      data-payee-cohorts-chain="base"
      className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5"
    >
      <h2 className="text-xl font-bold tracking-tight text-ink">
        The 7-day Base wallet cohorts, beside the 6-hour sample and reported payers7d
      </h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-payee-cohorts-scope>
        The cohort is <strong>Base only</strong>: USDC Transfer logs on Base over{" "}
        <strong>{artifact.window.label}</strong> (<span className="whitespace-nowrap">{artifact.window.fromIso}</span>{" "}
        <span className="whitespace-nowrap">→ {artifact.window.toIso}</span>, blocks{" "}
        {formatCohortCount(artifact.window.fromBlock)}–{formatCohortCount(artifact.window.toBlock)}). It covers the{" "}
        {artifact.scope.payees} payees of the {artifact.scope.hosts} organic hostnames ({artifact.scope.hostsWithPayee}{" "}
        hosts carry a payee in the {artifact.source.payeeSweep.at ?? "12-06"} sweep; {artifact.scope.hostsWithoutPayee} do
        not). <strong>Wallets, not buyers</strong>: a wallet is an address, not a person; a repeat wallet is an address
        that paid that payee twice or more, and who is behind it is not visible on chain. This page never attributes a
        repeat wallet to the seller.
      </p>

      {/*
        #1808: the concentration read from the same rows — the payer cohort is ownership-shaped,
        not a broad audience. Every figure re-derives from the artifact and carries its window
        and Base-only scope; wallets remain addresses, never buyers.
      */}
      <section
        className="mt-4 rounded border border-amber-600/50 bg-amber-500/[0.06] p-5"
        data-payee-cohorts-concentration
        data-payee-cohorts-window={windowLabel}
        data-payee-cohorts-chain="base"
      >
        <h3 className="text-base font-bold tracking-tight text-ink">
          The payer cohort is concentrated: ownership, not a broad audience
        </h3>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/85">
          In the same <strong>7 days · Base only</strong> window, the{" "}
          <strong
            data-payee-cohort-figure="concentration-top10"
            data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
          >
            top {concentration.topPayees} of {artifact.scope.payees} payees receive{" "}
            {formatCohortCount(concentration.topTransfers)} of {formatCohortCount(concentration.totalTransfers)} Base
            transfers ({formatCohortShare(concentration.topShare)})
          </strong>
          .
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/85">
          {topPayee ? (
            <>
              One payee{" "}
              {topPayeeHost ? (
                <span className="whitespace-nowrap">
                  (<span className="font-mono text-xs">{topPayeeHost}</span>,{" "}
                  <span className="font-mono text-xs" title={topPayee.payee}>
                    {shortCohortAddress(topPayee.payee)}
                  </span>)
                </span>
              ) : (
                <span className="whitespace-nowrap font-mono text-xs" title={topPayee.payee}>
                  {shortCohortAddress(topPayee.payee)}
                </span>
              )}{" "}
              receives{" "}
              <strong
                data-payee-cohort-figure="concentration-top1"
                data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
              >
                {formatCohortCount(topPayee.transfers)} transfers ({formatCohortShare(topPayee.share)}) from{" "}
                {formatCohortCount(topPayee.wallets)} wallets — an average of{" "}
                {formatTransfersPerWallet(topPayee.transfers, topPayee.wallets)} transfers per wallet
              </strong>
              , across {formatCohortCount(topPayee.hosts)} organic {topPayee.hosts === 1 ? "host" : "hosts"}.{" "}
            </>
          ) : null}
          By contrast, the{" "}
          <strong
            data-payee-cohort-figure="concentration-retail"
            data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
          >
            {concentration.retail.payees} payees whose wallets are at least{" "}
            {Math.round(concentration.retail.oneOffShareThreshold * 100)}% one-off hold{" "}
            {formatCohortCount(concentration.retail.wallets)} wallets and{" "}
            {formatCohortCount(concentration.retail.transfers)} transfers ({formatCohortShare(concentration.retail.share)})
          </strong>{" "}
          — the retail-shaped end of the cohort.
        </p>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/80">
          <strong>Wallets are addresses, not buyers</strong>: who is behind a repeat wallet is not visible on chain.
          A payer base where one payee&apos;s {formatCohortCount(topPayee?.wallets ?? 0)} wallets average{" "}
          {formatTransfersPerWallet(topPayee?.transfers ?? 0, topPayee?.wallets ?? 0)} transfers while the
          retail-shaped payees hold {formatCohortShare(concentration.retail.share)} reads as ownership, not a wide
          customer audience; the chain alone cannot say who owns the wallets.
        </p>
      </section>

      <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-payee-cohorts-summary>
        <div className="rounded border border-ink/10 bg-ink/[0.02] px-4 pt-4 pb-6">
          <p className="text-xs uppercase tracking-wide text-ink/70">7-day Base wallets</p>
          <p
            className="mt-1 text-2xl font-bold text-ink"
            data-payee-cohort-figure="summary-unique-payers"
            data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
          >
            {formatCohortCount(summary.uniquePayers)}
          </p>
          <p className="mt-1 break-words text-[11px] leading-snug text-ink/65">7 days · Base only · distinct addresses</p>
        </div>
        <div className="rounded border border-ink/10 bg-ink/[0.02] px-4 pt-4 pb-6">
          <p className="text-xs uppercase tracking-wide text-ink/70">repeat / one-off · any payee</p>
          <p
            className="mt-1 text-2xl font-bold text-ink"
            data-payee-cohort-figure="summary-repeat"
            data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
          >
            {formatCohortCount(summary.repeatPayers)} / {formatCohortCount(summary.oneOffPayers)}
          </p>
          <p className="mt-1 break-words text-[11px] leading-snug text-ink/65">
            7 days · Base only · repeat (2+) / one-off (1) · high-repeat{" "}
            {formatCohortCount(summary.highRepeatPayers)} (10+) · all {artifact.scope.payees} payees
          </p>
        </div>
        <div className="rounded border border-ink/10 bg-ink/[0.02] px-4 pt-4 pb-6">
          <p className="text-xs uppercase tracking-wide text-ink/70">cross-payee wallets</p>
          <p
            className="mt-1 text-2xl font-bold text-ink"
            data-payee-cohort-figure="summary-cross"
            data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
          >
            {formatCohortCount(summary.crossSellerWallets)}
          </p>
          <p className="mt-1 break-words text-[11px] leading-snug text-ink/65">
            7 days · Base only · paid 2+ of {artifact.scope.payees} payees · single-seller repeat{" "}
            {formatCohortCount(summary.singleSellerRepeatWallets)}
          </p>
        </div>
        <div className="rounded border border-ink/10 bg-ink/[0.02] px-4 pt-4 pb-6">
          <p className="text-xs uppercase tracking-wide text-ink/70">reported payers7d</p>
          <p
            className="mt-1 text-2xl font-bold text-ink"
            data-payee-cohort-figure="summary-reported"
            data-payee-cohorts-window={reportedWindow} data-payee-cohorts-chain="multi-chain"
          >
            {formatCohortCount(summary.reportedPayers7d)}
          </p>
          <p className="mt-1 break-words text-[11px] leading-snug text-ink/65">
            7 days · multi-chain · captured {artifact.source.reportedPayers7d.captureDate} (not Base; never added to Base wallets)
          </p>
        </div>
      </section>

      <p className="mt-3 max-w-4xl break-words text-xs leading-relaxed text-ink/70" data-payee-cohorts-definition>
        <strong>Definitions.</strong> A transfer is a Base USDC Transfer log to the payee. A payer is a wallet address,
        not a buyer. <strong>Repeat</strong> is 2+ transfers to that payee in the window; <strong>one-off</strong> is
        exactly 1; <strong>high-repeat</strong> is the subset of repeat with {artifact.definitions.highRepeatMinTransfers}+
        transfers, so one-off + repeat = base payers and high-repeat is never a fourth bucket. The summary card classifies
        each distinct wallet by its total transfers across all {artifact.scope.payees} payees; a row counts transfers to that
        payee alone.{" "}
        <strong>Top1/top10 share</strong> is the largest payer&apos;s / ten largest payers&apos; share of that
        payee&apos;s Base transfers (not shown when the payee&apos;s Base transfer count is zero). The 6-hour sample is{" "}
        {SIX_HOUR_SAMPLE.label} on the {SIX_HOUR_SAMPLE.chainScope} ({SIX_HOUR_SAMPLE.captureDate},{" "}
        {SIX_HOUR_SAMPLE.windowFromIso.slice(0, 16).replace("T", " ")}Z to{" "}
        {SIX_HOUR_SAMPLE.windowToIso.slice(0, 16).replace("T", " ")}Z) from{" "}
        <span className="font-mono break-words">{SIX_HOUR_SAMPLE.artefact}</span>; {measuredSixHour} of the {artifact.scope.payees}{" "}
        payees appear in it. The reported payers7d is the observatory&apos;s multi-chain 7-day count captured{" "}
        {artifact.source.reportedPayers7d.captureDate}, shown as reported and never added to the Base count.
      </p>

      <div className="mt-4 hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-sm" data-payee-cohorts-table>
          <caption className="pb-3 text-left text-xs text-ink/65">
            All {artifact.scope.payees} payees of the {artifact.scope.hosts} organic hostnames. Each 7-day figure is{" "}
            {windowLabel}; the 6-hour sample is {sixHourWindow}; the reported payers7d is {reportedWindow}. Wallets, not
            buyers.
          </caption>
          <thead>
            <tr className="text-left text-ink/65">
              <th className="py-2 pr-4 font-normal">payee</th>
              <th className="py-2 pr-4 text-right font-normal">
                Base transfers · concentration
                <span className="mt-0.5 block text-[11px] font-normal text-ink/65">
                  7 days · Base only · <span className="whitespace-nowrap">{artifact.window.fromIso.slice(0, 10)} →{" "}
                  {artifact.window.toIso.slice(0, 10)}</span>
                </span>
              </th>
              <th className="py-2 pr-4 text-right font-normal">
                Base wallets (one-off / repeat / high-repeat)
                <span className="mt-0.5 block text-[11px] font-normal text-ink/65">
                  7 days · Base only · wallets, not buyers
                </span>
              </th>
              <th className="py-2 pr-4 text-right font-normal">
                6-hour sample
                <span className="mt-0.5 block text-[11px] font-normal text-ink/65">
                  {SIX_HOUR_SAMPLE.label} · {SIX_HOUR_SAMPLE.chainScope} · {SIX_HOUR_SAMPLE.captureDate}
                </span>
              </th>
              <th className="w-36 py-2 pr-4 text-right align-top font-normal">
                reported payers7d
                <span className="mt-0.5 block text-[11px] font-normal text-ink/65">
                  7 days · multi-chain · {artifact.source.reportedPayers7d.captureDate}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const sample = sixHour[row.payee.toLowerCase()];
              return (
                <tr
                  key={row.payee}
                  className="border-t border-ink/10"
                  data-payee-cohort-row
                  data-payee-cohort-payee={row.payee}
                  data-payee-cohort-window={windowLabel}
                  data-payee-cohort-chain="base"
                >
                  <td className="py-2 pr-4 align-top">
                    <span className="font-mono text-xs" title={row.payee}>
                      {shortCohortAddress(row.payee)}
                    </span>
                    <span className="mt-1 block text-[11px] leading-snug text-ink/65">
                      {formatCohortCount(row.hosts)} {row.hosts === 1 ? "host" : "hosts"}
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-right align-top">
                    <span
                      className="block font-semibold text-ink"
                      data-payee-cohort-figure="base-transfers"
                      data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
                    >
                      {formatCohortCount(row.baseTransfers)} transfers
                    </span>
                    <span
                      className="mt-1 block text-[11px] leading-snug text-ink/65"
                      data-payee-cohort-figure="base-concentration"
                      data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
                    >
                      top1 {formatCohortShare(row.top1Share)} · top10 {formatCohortShare(row.top10Share)}
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-right align-top">
                    <span
                      className="block text-xs text-ink/80"
                      data-payee-cohort-figure="base-payers"
                      data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
                    >
                      {formatCohortCount(row.basePayers)} wallets
                    </span>
                    <span
                      className="mt-0.5 block text-[11px] text-ink/65"
                      data-payee-cohort-figure="base-cohorts"
                      data-payee-cohorts-window={windowLabel} data-payee-cohorts-chain="base"
                    >
                      {formatCohortCount(row.oneOff)} one-off · {formatCohortCount(row.repeat)} repeat ·{" "}
                      {formatCohortCount(row.highRepeat)} high-repeat
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-right align-top">
                    <SixHourCell sample={sample} />
                  </td>
                  <td className="py-2 pr-4 text-right align-top">
                    <ReportedCell value={row.reportedPayers7d} label={reportedWindow} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-3 md:hidden" data-payee-cohorts-cards>
        {rows.map((row) => {
          const sample = sixHour[row.payee.toLowerCase()];
          return (
            <article
              key={row.payee}
              className="rounded border border-ink/10 bg-ink/[0.02] px-4 pt-4 pb-6"
              data-payee-cohort-card
              data-payee-cohort-payee={row.payee}
              data-payee-cohort-window={windowLabel}
              data-payee-cohort-chain="base"
            >
              <p className="font-mono text-xs" title={row.payee}>
                {shortCohortAddress(row.payee)}
              </p>
              <p className="mt-0.5 text-[11px] text-ink/65">
                {formatCohortCount(row.hosts)} {row.hosts === 1 ? "host" : "hosts"} · 7 days · Base only
              </p>
              <div className="mt-2 border-t border-ink/10 pt-2">
                <p className="text-[11px] uppercase tracking-wide text-ink/70">7-day Base cohort · Base only</p>
                <BaseCohortFigures row={row} windowLabel={windowLabel} />
              </div>
              <div className="mt-2 min-h-[3.5rem] border-t border-ink/10 pt-2">
                <p className="text-[11px] uppercase tracking-wide text-ink/70">6-hour sample</p>
                <SixHourCell sample={sample} />
              </div>
              <div className="mt-2 border-t border-ink/10 pt-2">
                <p className="text-[11px] uppercase tracking-wide text-ink/70">reported payers7d · 7 days · multi-chain</p>
                <ReportedCell value={row.reportedPayers7d} label={reportedWindow} />
              </div>
            </article>
          );
        })}
      </div>

      {/*
        #1501: the figures are read from the mirrored artifact, and the guard re-derives the
        row sums before the page renders them. A future edit that drops the window or the
        Base-only scope fails the guard rather than printing a bare count.
      */}
      <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/65" data-payee-cohorts-source>
        Source <span className="font-mono break-words">{COHORT_ARTEFACT}</span> (mirrored from ops{" "}
        <span className="font-mono break-words">docs/state/payee-cohorts.json</span>), measured{" "}
        {artifact.measuredAt} · window {artifact.window.label} · chain {artifact.window.chain} · asset{" "}
        {artifact.window.asset} · {formatCohortCount(summary.baseTransfers)} Base transfers across{" "}
        {formatCohortCount(summary.payeesWithActivity)} active / {formatCohortCount(summary.payeesZero)} zero payees.
        Not matched to our own loadgen wallets; wallets are not people.
      </p>
    </section>
  );
}

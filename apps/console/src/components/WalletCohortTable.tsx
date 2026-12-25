import { formatCount } from "@/lib/market-payees";
import {
  HIGH_REPEAT_COLUMN_LABEL,
  HIGH_REPEAT_DEFINITION,
  HIGH_REPEAT_MIN_TRANSFERS,
  assertWalletCohortTraceable,
  repeatBelowHighWallets,
  walletCohortTotals,
  type RepeatSellerRow,
  type RepeatSource,
} from "@/lib/market-repeat-payers";

/**
 * #971 — the wallet-cohort table: one-off (exactly 1 transfer), repeat (2+) and high-repeat (10+),
 * per seller and in a totals row.
 *
 * It is a view of the #970 rows, not a second classification: `classifySeller` already counts the
 * three cohorts from the committed payer map, and this component only lays them out. Before it
 * renders, `assertWalletCohortTraceable` proves every measured row has its source and capture date,
 * high-repeat is a subset of repeat, and the totals reconcile to the measured paying-wallet total.
 *
 * Every cohort count prints the population it was counted from and the capture date under it. The
 * totals row repeats the three counts for all measured sellers in the view, with the same population
 * and date, so a number is never readable without knowing what it is a count of and when it was read.
 */
function CohortCount({
  kind,
  value,
  population,
  captureDate,
  source,
}: {
  kind: "one-off" | "repeat" | "high-repeat";
  value: number;
  population: number;
  captureDate: string;
  source: string;
}) {
  const label = kind === "high-repeat" ? HIGH_REPEAT_COLUMN_LABEL : `${kind} (${kind === "one-off" ? "exactly 1 transfer" : "2+ transfers"})`;
  return (
    <td className="grid grid-cols-1 gap-y-0.5 py-1 align-top sm:table-cell sm:py-2 sm:pr-4" data-wallet-cohort-count={kind} data-wallet-cohort-source={source}>
      <span className="row-start-2 justify-self-start font-semibold text-ink sm:row-auto sm:justify-self-auto">{formatCount(value)}</span>
      <span
        className="row-start-3 block justify-self-start text-[11px] leading-snug text-ink/50 sm:row-auto sm:mt-0.5 sm:justify-self-auto"
        data-wallet-cohort-population={population}
        data-wallet-cohort-capture-date={captureDate}
      >
        of {formatCount(population)} paying wallets · <span className="whitespace-nowrap">{captureDate}</span>
      </span>
      <span className="row-start-1 text-ink/50 sm:hidden">{label}</span>
    </td>
  );
}

function ProvenanceCells({ population, source }: { population: number; source: RepeatSource }) {
  return (
    <>
      <td className="hidden py-2 pr-4 align-top tabular-nums leading-snug sm:table-cell" data-wallet-cohort-measured>
        {formatCount(population)}
      </td>
      <td className="hidden py-2 pr-4 align-top text-xs leading-snug text-ink/60 sm:table-cell" data-wallet-cohort-population-text>
        {formatCount(population)} paying wallets
      </td>
      <td className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1 align-top text-xs leading-snug text-ink/60 sm:table-cell sm:py-2" data-wallet-cohort-capture-date-text>
        <span className="shrink-0 text-ink/50 sm:hidden">capture date</span>
        <span>
          <span className="whitespace-nowrap">{source.captureDate}</span>
          <span className="mt-0.5 block text-[11px] leading-snug text-ink/45">{source.windowLabel} sample</span>
        </span>
      </td>
    </>
  );
}

export function WalletCohortTable({ rows, scope }: { rows: readonly RepeatSellerRow[]; scope: string }) {
  assertWalletCohortTraceable(rows);
  const totals = walletCohortTotals(rows);
  if (totals === null) return null;
  // A measured seller with no paying wallet has no cohort to show: its row stays in the repeat
  // panel above (as a measured zero), and the totals row divides only wallets that exist.
  const measured = rows.filter((row) => row.status === "measured" && row.source !== null && (row.distinctPayers ?? 0) > 0);

  return (
    <section
      id="wallet-cohorts"
      data-wallet-cohorts
      data-wallet-cohort-source={totals.source.artefact}
      data-wallet-cohort-capture-date={totals.source.captureDate}
      className="mt-6 rounded border border-ink/15 bg-ink/[0.03] p-4"
    >
      <h3 className="text-base font-bold text-ink">The wallet cohorts: one-off, repeat and high-repeat</h3>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-wallet-cohort-definition>
        {HIGH_REPEAT_DEFINITION}
      </p>
      <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/60" data-wallet-cohort-threshold>
        High-repeat threshold: <strong>{HIGH_REPEAT_MIN_TRANSFERS} or more transfers</strong> to the same seller inside the
        capture window. A wallet in the {HIGH_REPEAT_COLUMN_LABEL} column is already counted in{" "}
        <strong>repeat (2+ transfers)</strong>; the two are read as one-off, repeat, and &ldquo;of those repeat wallets,
        10+ transfers&rdquo;, never added together.
      </p>
      <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/55" data-wallet-cohort-source-summary>
        Counted from the committed <span className="font-mono">{totals.source.artefact}</span>, capture date{" "}
        <strong data-wallet-cohort-source-date>{totals.source.captureDate}</strong>, window{" "}
        <strong>{totals.source.windowLabel}</strong>, sha256{" "}
        <span className="font-mono">{totals.source.sha256 ?? "not stated"}</span>. Population is the distinct paying
        wallets the cohorts divide, not the seller&apos;s 7-day wallet count. Every count below carries that population
        and this date underneath it.
      </p>

      <div className="mt-4 overflow-x-auto">
        <table className="block w-full border-collapse text-sm sm:table" data-wallet-cohort-table>
          <caption className="pb-3 text-left text-xs text-ink/50">
            The measured wallet subset in {scope}, one row per measured seller, plus the totals row. High-repeat is the
            subset of repeat with {HIGH_REPEAT_MIN_TRANSFERS}+ transfers, so one-off + repeat = measured paying wallets
            and one-off + repeat below the threshold + high-repeat = the same total.
          </caption>
          <thead className="hidden sm:table-header-group">
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">seller</th>
              <th className="py-2 pr-4 font-normal">one-off (exactly 1 transfer)</th>
              <th className="py-2 pr-4 font-normal">repeat (2+ transfers)</th>
              <th className="py-2 pr-4 font-normal">{HIGH_REPEAT_COLUMN_LABEL}</th>
              <th className="py-2 pr-4 font-normal">measured paying wallets</th>
              <th className="py-2 pr-4 font-normal">population</th>
              <th className="py-2 font-normal">capture date</th>
            </tr>
          </thead>
          <tbody className="block sm:table-row-group">
            {measured.map((row) => {
              const source = row.source as RepeatSource;
              const population = row.distinctPayers as number;
              return (
                <tr
                  key={`${row.seller}:${row.payoutAddress ?? "no-address"}`}
                  className="block border-t border-ink/10 py-2 sm:table-row sm:py-0"
                  data-wallet-cohort-row
                  data-wallet-cohort-seller={row.seller}
                  data-wallet-cohort-status={row.status}
                  data-wallet-cohort-source={source.artefact}
                  data-wallet-cohort-capture-date={source.captureDate}
                >
                  <td className="block py-1 align-top sm:table-cell sm:py-2 sm:pr-4">
                    <strong>{row.seller}</strong>{" "}
                    <span className="mt-0.5 block text-[11px] text-ink/45">
                      {formatCount(row.transfers as number)} transfers in the sample
                      {row.highRepeatWallets !== null && row.highRepeatWallets > 0
                        ? ` · ${formatCount(repeatBelowHighWallets(row))} repeat wallets below ${HIGH_REPEAT_MIN_TRANSFERS}`
                        : null}
                    </span>
                  </td>
                  <CohortCount
                    kind="one-off"
                    value={row.oneOffWallets as number}
                    population={population}
                    captureDate={source.captureDate}
                    source={source.artefact}
                  />
                  <CohortCount
                    kind="repeat"
                    value={row.repeatWallets as number}
                    population={population}
                    captureDate={source.captureDate}
                    source={source.artefact}
                  />
                  <CohortCount
                    kind="high-repeat"
                    value={row.highRepeatWallets as number}
                    population={population}
                    captureDate={source.captureDate}
                    source={source.artefact}
                  />
                  <ProvenanceCells population={population} source={source} />
                </tr>
              );
            })}
            <tr
              className="block border-t-2 border-ink/25 py-2 font-semibold sm:table-row sm:py-0"
              data-wallet-cohort-total
              data-wallet-cohort-source={totals.source.artefact}
              data-wallet-cohort-capture-date={totals.source.captureDate}
            >
              <td className="block py-1 align-top sm:table-cell sm:py-2 sm:pr-4">
                All {formatCount(totals.sellers)} measured seller{totals.sellers === 1 ? "" : "s"}
                <span className="mt-0.5 block text-[11px] font-normal text-ink/45">
                  {formatCount(totals.population)} paying wallets measured; cohorts sum to this total
                </span>
              </td>
              <CohortCount
                kind="one-off"
                value={totals.oneOffWallets}
                population={totals.population}
                captureDate={totals.source.captureDate}
                source={totals.source.artefact}
              />
              <CohortCount
                kind="repeat"
                value={totals.repeatWallets}
                population={totals.population}
                captureDate={totals.source.captureDate}
                source={totals.source.artefact}
              />
              <CohortCount
                kind="high-repeat"
                value={totals.highRepeatWallets}
                population={totals.population}
                captureDate={totals.source.captureDate}
                source={totals.source.artefact}
              />
              <ProvenanceCells population={totals.population} source={totals.source} />
            </tr>
          </tbody>
        </table>
      </div>

      <p className="mt-3 max-w-4xl text-xs leading-relaxed text-ink/55" data-wallet-cohort-reconcile>
        Reconciliation: {formatCount(totals.oneOffWallets)} one-off + {formatCount(totals.repeatWallets)} repeat ={" "}
        {formatCount(totals.population)} measured paying wallets. Of the repeat wallets,{" "}
        {formatCount(totals.highRepeatWallets)} have {HIGH_REPEAT_MIN_TRANSFERS}+ transfers and{" "}
        {formatCount(totals.repeatWallets - totals.highRepeatWallets)} have 2&ndash;
        {HIGH_REPEAT_MIN_TRANSFERS - 1}; high-repeat is a subset, not an addition.
      </p>
    </section>
  );
}

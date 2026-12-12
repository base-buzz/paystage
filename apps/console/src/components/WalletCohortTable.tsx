"use client";

import { AdminTable, type Col } from "@/components/admin/AdminTable";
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
 *
 * The shared `AdminTable` provides the markup (admin table guide §2). `matchesWalletCohortFilters`
 * is exported for `tests/admin-tables.test.ts`: an unmeasured row is excluded by `measuredOnly`, and
 * an empty filter keeps it.
 */
export interface WalletCohortFilters {
  measuredOnly?: boolean;
}

/** The one predicate: empty filters keep every row; `measuredOnly` excludes the unclassifiable. */
export function matchesWalletCohortFilters(
  row: RepeatSellerRow,
  filters: Partial<WalletCohortFilters> = {},
): boolean {
  return !filters.measuredOnly || (row.status === "measured" && row.source !== null);
}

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
  return (
    <div data-wallet-cohort-count={kind} data-wallet-cohort-source={source}>
      <span className="font-semibold text-ink">{formatCount(value)}</span>
      <span
        className="mt-0.5 block text-[11px] leading-snug text-ink/50"
        data-wallet-cohort-population={population}
        data-wallet-cohort-capture-date={captureDate}
      >
        of {formatCount(population)} paying wallets · {captureDate}
      </span>
    </div>
  );
}

export function WalletCohortTable({ rows, scope }: { rows: readonly RepeatSellerRow[]; scope: string }) {
  assertWalletCohortTraceable(rows);
  const totals = walletCohortTotals(rows);
  if (totals === null) return null;
  const measured = rows.filter((row) => matchesWalletCohortFilters(row, { measuredOnly: true }));

  const columns: Col<RepeatSellerRow>[] = [
    {
      key: "seller",
      header: "seller",
      render: (row) => (
        <>
          <strong>{row.seller}</strong>
          <span className="admin-cell-sub">
            {formatCount(row.transfers as number)} transfers in the sample
            {row.highRepeatWallets !== null && row.highRepeatWallets > 0
              ? ` · ${formatCount(repeatBelowHighWallets(row))} repeat wallets below ${HIGH_REPEAT_MIN_TRANSFERS}`
              : null}
          </span>
        </>
      ),
    },
    {
      key: "one-off",
      header: "one-off (exactly 1 transfer)",
      render: (row) => (
        <CohortCount
          kind="one-off"
          value={row.oneOffWallets as number}
          population={row.distinctPayers as number}
          captureDate={row.source?.captureDate as string}
          source={row.source?.artefact as string}
        />
      ),
    },
    {
      key: "repeat",
      header: "repeat (2+ transfers)",
      render: (row) => (
        <CohortCount
          kind="repeat"
          value={row.repeatWallets as number}
          population={row.distinctPayers as number}
          captureDate={row.source?.captureDate as string}
          source={row.source?.artefact as string}
        />
      ),
    },
    {
      key: "high-repeat",
      header: HIGH_REPEAT_COLUMN_LABEL,
      render: (row) => (
        <CohortCount
          kind="high-repeat"
          value={row.highRepeatWallets as number}
          population={row.distinctPayers as number}
          captureDate={row.source?.captureDate as string}
          source={row.source?.artefact as string}
        />
      ),
    },
    {
      key: "measured",
      header: "measured paying wallets",
      align: "right",
      render: (row) => formatCount(row.distinctPayers as number),
    },
    {
      key: "population",
      header: "population",
      render: (row) => <span className="admin-cell-sub">{formatCount(row.distinctPayers as number)} paying wallets</span>,
    },
    {
      key: "capture",
      header: "capture date",
      render: (row) => {
        const source = row.source as RepeatSource;
        return (
          <>
            {source.captureDate}
            <span className="admin-cell-sub">{source.windowLabel} sample</span>
          </>
        );
      },
    },
  ];

  const footerRow = (
    <tr
      data-wallet-cohort-total
      data-wallet-cohort-source={totals.source.artefact}
      data-wallet-cohort-capture-date={totals.source.captureDate}
    >
      <td>
        All {formatCount(totals.sellers)} measured seller{totals.sellers === 1 ? "" : "s"}
        <span className="admin-cell-sub">
          {formatCount(totals.population)} paying wallets measured; cohorts sum to this total
        </span>
      </td>
      <td>
        <CohortCount
          kind="one-off"
          value={totals.oneOffWallets}
          population={totals.population}
          captureDate={totals.source.captureDate}
          source={totals.source.artefact}
        />
      </td>
      <td>
        <CohortCount
          kind="repeat"
          value={totals.repeatWallets}
          population={totals.population}
          captureDate={totals.source.captureDate}
          source={totals.source.artefact}
        />
      </td>
      <td>
        <CohortCount
          kind="high-repeat"
          value={totals.highRepeatWallets}
          population={totals.population}
          captureDate={totals.source.captureDate}
          source={totals.source.artefact}
        />
      </td>
      <td className="admin-num">{formatCount(totals.population)}</td>
      <td>
        <span className="admin-cell-sub">{formatCount(totals.population)} paying wallets</span>
      </td>
      <td>
        {totals.source.captureDate}
        <span className="admin-cell-sub">{totals.source.windowLabel} sample</span>
      </td>
    </tr>
  );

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

      <AdminTable
        rows={measured}
        columns={columns}
        rowKey={(row) => `${row.seller}:${row.payoutAddress ?? "no-address"}`}
        rowAttrs={(row) => ({
          "data-wallet-cohort-row": "",
          "data-wallet-cohort-seller": row.seller,
          "data-wallet-cohort-status": row.status,
          "data-wallet-cohort-source": row.source?.artefact,
          "data-wallet-cohort-capture-date": row.source?.captureDate,
        })}
        tableAttrs={{ "data-wallet-cohort-table": "" }}
        footerRows={footerRow}
        caption={
          <>
            The measured wallet subset in {scope}, one row per measured seller, plus the totals row. High-repeat is the
            subset of repeat with {HIGH_REPEAT_MIN_TRANSFERS}+ transfers, so one-off + repeat = measured paying wallets
            and one-off + repeat below the threshold + high-repeat = the same total.
          </>
        }
        source={totals.source.artefact}
      />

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

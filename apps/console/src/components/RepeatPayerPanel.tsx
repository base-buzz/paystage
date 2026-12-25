import {
  MISSING_PAYER_FIELD,
  MISSING_SETTLEMENT_FIELDS,
  NOT_MEASURABLE_FROM_COMMITTED_CAPTURES,
  NOT_MEASURABLE_REASON,
  REPEAT_DEFINITION,
  REPEAT_SOURCE,
  SUPPLY_CAPTURE,
  assertRepeatTraceable,
  formatRepeatShare,
  repeatSummary,
  payerMixReading,
  type RepeatSellerRow,
} from "@/lib/market-repeat-payers";
import { formatCount, shortAddress } from "@/lib/market-payees";
import { formatPerPayer } from "@/lib/market-repeat-payers";
import { WalletCohortTable } from "@/components/WalletCohortTable";
import { PAYER_CONCENTRATION } from "@/lib/market-payer-concentration";

/**
 * #970 — per-seller repeat vs one-off paying wallets.
 *
 * The component renders exactly two states, and the guard runs before any markup is produced:
 * a measured row carries its source file and capture date (and every figure cell says where it came
 * from), while a seller the committed captures cannot classify renders the explicit sentence
 * `not measurable from committed captures` with the missing field named. Fed a row that carries a
 * figure without provenance, it throws instead of rendering.
 */
export function RepeatPayerPanel({
  rows,
  scope,
  gapLabel,
  gapCount,
}: {
  rows: readonly RepeatSellerRow[];
  scope: string;
  gapLabel: string;
  gapCount: number | null;
}) {
  assertRepeatTraceable(rows);
  const measured = rows.filter((row) => row.status === "measured");

  return (
    <section id="repeat-payers" data-repeat-payers data-figure="lab.repeat.payers" className="mt-10 rounded border border-ink/15 bg-ink/[0.03] p-5">
      <h2 className="text-xl font-bold tracking-tight text-ink">Repeat vs one-off paying wallets, per seller</h2>
      <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-repeat-summary>
        {repeatSummary(rows)}
      </p>

      <div className="mt-4 rounded border border-ink/15 bg-ink/[0.04] p-4" data-repeat-definition>
        <h3 className="text-sm font-bold text-ink">What counts as repeat — the definition</h3>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70">{REPEAT_DEFINITION}</p>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/55">
          The window is the sample&apos;s boundary, not a per-transfer ordering: the committed payer rows carry a
          transfer count per wallet, not a timestamp per transfer. A later capture that adds a per-settlement
          <span className="font-mono"> timestamp </span> could state first/last seen and a tighter definition; this one can
          honestly say only &ldquo;more than once inside the window&rdquo;.
        </p>
      </div>

      <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/55" data-repeat-source-summary>
        Counted from the committed{" "}
        <span className="font-mono">{REPEAT_SOURCE.artefact}</span> (#720), capture date{" "}
        <strong data-repeat-capture-date>{REPEAT_SOURCE.captureDate}</strong>, window{" "}
        <strong>{REPEAT_SOURCE.windowLabel}</strong> ({REPEAT_SOURCE.windowFromIso.slice(0, 16).replace("T", " ")}Z to{" "}
        {REPEAT_SOURCE.windowToIso.slice(0, 16).replace("T", " ")}Z), sha256{" "}
        <span className="font-mono">{REPEAT_SOURCE.captureSha256}</span> (the ranking snapshot&apos;s sha, the input the app list was taken from). A wallet with two or more transfers to the
        seller is repeat; exactly one is one-off. Wallets are not buyers.
      </p>

      <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/55" data-repeat-chain-gaps>
        Chains this sample did not measure:{" "}
        <strong>{PAYER_CONCENTRATION.sample.notMeasuredChains.length === 0 ? "none" : PAYER_CONCENTRATION.sample.notMeasuredChains.length}</strong>
        {PAYER_CONCENTRATION.sample.notMeasuredChains.length === 0
          ? "."
          : ` (${PAYER_CONCENTRATION.sample.notMeasuredChains.join(", ")}) — a seller that settles there is counted on the chains measured above only, so its wallet count is a floor, not a total.`}
      </p>

      {measured.length === 0 ? (
        <p className="mt-4 max-w-4xl text-sm font-semibold leading-relaxed text-ink" data-repeat-none>
          No seller in {scope} has payer wallets in the committed sample, so repeat vs one-off is{" "}
          {NOT_MEASURABLE_FROM_COMMITTED_CAPTURES}.
        </p>
      ) : (
        <>
        <p className="mt-4 max-w-4xl text-xs leading-relaxed text-ink/50">
          Every measured seller in {scope}, one row per payout address. A wallet that paid the seller twice or more
          inside the capture window is repeat, exactly once is one-off. The wallet counts are the sample&apos;s, not
          the seller&apos;s 7-day count. On a narrow screen each seller is stacked as its own card with every figure
          labelled, so nothing scrolls sideways or is cut off; from the sm breakpoint up it is a table.
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className="block w-full border-collapse text-sm sm:table">
            <thead className="hidden sm:table-header-group">
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">seller</th>
                <th className="py-2 pr-4 font-normal">payout address</th>
                <th className="py-2 pr-4 font-normal">paying wallets</th>
                <th className="py-2 pr-4 font-normal">repeat wallets</th>
                <th className="py-2 pr-4 font-normal">one-off wallets</th>
                <th className="py-2 pr-4 font-normal">one-off share</th>
                <th className="py-2 pr-4 font-normal">transfers per payer</th>
                <th className="py-2 pr-4 font-normal">top-payer share</th>
                <th className="py-2 pr-4 font-normal">top-10 share</th>
                <th className="py-2 font-normal">source · capture</th>
              </tr>
            </thead>
            <tbody className="block sm:table-row-group">
              {rows.map((row) => {
                const isMeasured = row.status === "measured" && row.source !== null;
                return (
                  <tr
                    key={`${row.seller}:${row.payoutAddress ?? "no-address"}`}
                    className="block border-t border-ink/10 py-2 sm:table-row sm:py-0"
                    data-repeat-row
                    data-repeat-status={row.status}
                    data-repeat-source={isMeasured ? row.source?.artefact : undefined}
                    data-repeat-capture-date={isMeasured ? row.source?.captureDate : undefined}
                  >
                    <td className="block py-1 sm:table-cell sm:py-2 sm:pr-4">
                      <strong>{row.seller}</strong>
                      {row.hosts.length > 1 ? (
                        <span className="ml-1 text-xs text-ink/50">({row.hosts.length} hostnames, one address)</span>
                      ) : null}
                      {isMeasured ? (
                        <span className="mt-0.5 block max-w-xs text-[11px] leading-snug text-ink/50" data-repeat-reading>
                          {payerMixReading(row)}
                        </span>
                      ) : null}
                    </td>
                    <td className="flex items-baseline justify-between gap-3 py-1 font-mono text-xs sm:table-cell sm:py-2 sm:pr-4" title={row.payoutAddress ?? undefined}>
                      <span className="shrink-0 text-ink/50 sm:hidden">payout address</span>
                      {row.payoutAddress ? (
                        <span className="text-right">{shortAddress(row.payoutAddress)}</span>
                      ) : (
                        <span className="text-ink/50">no address</span>
                      )}
                    </td>
                    {isMeasured ? (
                      <>
                        <td className="flex items-baseline justify-between gap-3 py-1 sm:table-cell sm:py-2 sm:pr-4" data-repeat-figure="distinct-payers">
                          <span className="shrink-0 text-ink/50 sm:hidden">paying wallets</span>
                          <span>{formatCount(row.distinctPayers as number)}</span>
                        </td>
                        {row.distinctPayers === 0 ? (
                          <td className="block py-1 text-xs text-ink/60 sm:table-cell sm:py-2 sm:pr-4" colSpan={6} data-repeat-zero-shares>
                            measured zero: no paying wallet in the window, so there is no one-off vs repeat split, transfers per payer or top-payer share to compute.
                          </td>
                        ) : (
                        <>
                        <td className="flex items-baseline justify-between gap-3 py-1 sm:table-cell sm:py-2 sm:pr-4" data-repeat-figure="repeat-wallets">
                          <span className="shrink-0 text-ink/50 sm:hidden">repeat wallets</span>
                          <span>{formatCount(row.repeatWallets as number)}</span>
                        </td>
                        <td className="flex items-baseline justify-between gap-3 py-1 sm:table-cell sm:py-2 sm:pr-4" data-repeat-figure="one-off-wallets">
                          <span className="shrink-0 text-ink/50 sm:hidden">one-off wallets</span>
                          <span>{formatCount(row.oneOffWallets as number)}</span>
                        </td>
                        <td className="flex items-baseline justify-between gap-3 py-1 sm:table-cell sm:py-2 sm:pr-4" data-repeat-figure="one-off-share">
                          <span className="shrink-0 text-ink/50 sm:hidden">one-off share</span>
                          <span>{formatRepeatShare((row.oneOffWallets as number) / (row.distinctPayers as number))}</span>
                        </td>
                        <td className="flex items-baseline justify-between gap-3 py-1 sm:table-cell sm:py-2 sm:pr-4" data-repeat-figure="transfers-per-payer">
                          <span className="shrink-0 text-ink/50 sm:hidden">transfers per payer</span>
                          <span>{formatPerPayer(row.transfersPerPayer)}</span>
                        </td>
                        <td className="flex items-baseline justify-between gap-3 py-1 sm:table-cell sm:py-2 sm:pr-4" data-repeat-figure="top-payer-share">
                          <span className="shrink-0 text-ink/50 sm:hidden">top-payer share</span>
                          <span>{formatRepeatShare(row.topPayerShare)}</span>
                        </td>
                        <td className="flex items-baseline justify-between gap-3 py-1 sm:table-cell sm:py-2 sm:pr-4" data-repeat-figure="top-ten-share">
                          <span className="shrink-0 text-ink/50 sm:hidden">top-10 share</span>
                          <span>{formatRepeatShare(row.topTenShare)}</span>
                        </td>
                        </>
                        )}
                        <td className="flex items-baseline justify-between gap-3 py-1 text-xs text-ink/55 sm:table-cell sm:py-2 sm:pr-4" data-repeat-source-cell>
                          <span className="shrink-0 text-ink/50 sm:hidden">source · capture</span>
                          <span><span className="whitespace-nowrap">{row.source?.captureDate}</span> · {row.source?.windowLabel} sample</span>
                        </td>
                      </>
                    ) : (
                      <td className="block py-2 text-xs text-ink/60 sm:table-cell sm:pr-4" colSpan={9} data-repeat-not-measurable-cell>
                        <strong>{NOT_MEASURABLE_FROM_COMMITTED_CAPTURES}</strong> — {row.reason ?? NOT_MEASURABLE_REASON}{" "}
                        Missing field: <code className="font-mono">{row.missingFields.join(", ") || MISSING_PAYER_FIELD}</code>.
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}

      {/* #971: the same measured rows as a one-off / repeat / high-repeat cohort table with a totals row. */}
      <WalletCohortTable rows={rows} scope={scope} />

      <div className="mt-5 rounded border border-amber-600/30 bg-amber-500/[0.06] p-4" data-repeat-not-measurable>
        <h3 className="text-sm font-bold text-ink">
          {NOT_MEASURABLE_FROM_COMMITTED_CAPTURES} — and the field that would fix it
        </h3>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-repeat-gap-count>
          {gapCount === null
            ? gapLabel
            : `${gapCount.toLocaleString("en-US")} ${gapLabel}`}
          . No repeat or one-off figure is shown for them, because the committed data cannot say which wallets repeated.
        </p>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-ink/70" data-repeat-missing-field>
          <strong>
            Missing field: <code className="font-mono">{MISSING_PAYER_FIELD}</code>
          </strong>{" "}
          — the sending wallet address on each settlement, together with{" "}
          <code className="font-mono">{MISSING_SETTLEMENT_FIELDS[1]}</code> (or block) and{" "}
          <code className="font-mono">{MISSING_SETTLEMENT_FIELDS[2]}</code> so the same wallet can be matched to the same
          seller inside the window. Add those to the supply capture and the classification becomes measurable.
        </p>
        <p className="mt-2 max-w-4xl text-xs leading-relaxed text-ink/60" data-repeat-gap-reason>
          {NOT_MEASURABLE_REASON} The committed supply capture is{" "}
          <span className="font-mono">{SUPPLY_CAPTURE.file}</span> (captured {SUPPLY_CAPTURE.measuredAt.slice(0, 10)}, keys audited {SUPPLY_CAPTURE.auditedAt}); its{" "}
          <span className="font-mono">items[]</span> keys are{" "}
          <span className="font-mono">{SUPPLY_CAPTURE.itemKeys.join(", ")}</span>.
        </p>
      </div>
    </section>
  );
}

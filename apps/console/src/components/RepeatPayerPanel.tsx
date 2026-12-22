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
  type RepeatSellerRow,
} from "@/lib/market-repeat-payers";
import { formatCount, shortAddress } from "@/lib/market-payees";
import { WalletCohortTable } from "@/components/WalletCohortTable";
import { FigurePopulation } from "@/components/FigurePopulation";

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
      <FigurePopulation id="lab.repeat.payers" />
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
        <span className="font-mono">{REPEAT_SOURCE.captureSha256}</span>. A wallet with two or more transfers to the
        seller is repeat; exactly one is one-off. Wallets are not buyers.
      </p>

      {measured.length === 0 ? (
        <p className="mt-4 max-w-4xl text-sm font-semibold leading-relaxed text-ink" data-repeat-none>
          No seller in {scope} has payer wallets in the committed sample, so repeat vs one-off is{" "}
          {NOT_MEASURABLE_FROM_COMMITTED_CAPTURES}.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="pb-3 text-left text-xs text-ink/50">
              Every measured seller in {scope}, one row per payout address. A wallet that paid the seller twice or more
              inside the capture window is repeat, exactly once is one-off. The wallet counts are the
              sample&apos;s, not the seller&apos;s 7-day count.
            </caption>
            <thead>
              <tr className="text-left text-ink/50">
                <th className="py-2 pr-4 font-normal">seller</th>
                <th className="py-2 pr-4 font-normal">payout address</th>
                <th className="py-2 pr-4 font-normal">paying wallets</th>
                <th className="py-2 pr-4 font-normal">repeat wallets</th>
                <th className="py-2 pr-4 font-normal">one-off wallets</th>
                <th className="py-2 pr-4 font-normal">repeat wallet share</th>
                <th className="py-2 font-normal">source · capture</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isMeasured = row.status === "measured" && row.source !== null;
                return (
                  <tr
                    key={`${row.seller}:${row.payoutAddress ?? "no-address"}`}
                    className="border-t border-ink/10"
                    data-repeat-row
                    data-repeat-status={row.status}
                    data-repeat-source={isMeasured ? row.source?.artefact : undefined}
                    data-repeat-capture-date={isMeasured ? row.source?.captureDate : undefined}
                  >
                    <td className="py-2 pr-4">
                      <strong>{row.seller}</strong>
                      {row.hosts.length > 1 ? (
                        <span className="ml-1 text-xs text-ink/50">({row.hosts.length} hostnames, one address)</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-4 font-mono text-xs" title={row.payoutAddress ?? undefined}>
                      {row.payoutAddress ? shortAddress(row.payoutAddress) : <span className="text-ink/50">no address</span>}
                    </td>
                    {isMeasured ? (
                      <>
                        <td className="py-2 pr-4" data-repeat-figure="distinct-payers">
                          {formatCount(row.distinctPayers as number)}
                        </td>
                        <td className="py-2 pr-4" data-repeat-figure="repeat-wallets">
                          {formatCount(row.repeatWallets as number)}
                        </td>
                        <td className="py-2 pr-4" data-repeat-figure="one-off-wallets">
                          {formatCount(row.oneOffWallets as number)}
                        </td>
                        <td className="py-2 pr-4" data-repeat-figure="repeat-share">
                          {formatRepeatShare(row.repeatWalletShare)}
                        </td>
                        <td className="py-2 text-xs text-ink/55" data-repeat-source-cell>
                          {row.source?.captureDate} · {row.source?.windowLabel} sample
                        </td>
                      </>
                    ) : (
                      <td className="py-2 pr-4 text-xs text-ink/60" colSpan={5} data-repeat-not-measurable-cell>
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

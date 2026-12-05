import type { PricedHostRow } from "@/lib/priced-hosts";
import { LISTINGS_FRESHNESS, priceDateLabel } from "@/lib/observatory-freshness";

/**
 * Every priced host, with its price date and what its last check measured (#794, #776, #777).
 *
 * #777: the table publishes the measurement — `last checked <date>, answered/not` or `unchecked` —
 * never the observatory's bare `live` flag. A frozen field is not a verdict.
 *
 * Rendered inside `<details>` so the page stays readable, but the rows are server-rendered and
 * present for a reader or a text browser even when the disclosure is closed. Nothing is filtered:
 * `tests/priced-hosts.test.ts` counts the `data-priced-host` rows against the committed artefact.
 *
 * The price date and the check date are separate columns on purpose. R125 found `cheapestUsd` moved
 * on 22 of 5,005 hosts while `checkedAt` moved on none, so the price's date is its capture ("price
 * captured 2026-11-30") and the check date is the record of when the flag was set ("2026-11-20").
 * One date cannot stand for both.
 */
export function PricedHostsTable({ rows }: { rows: PricedHostRow[] }) {
  const recordDates = LISTINGS_FRESHNESS.rowDates.length > 0 ? LISTINGS_FRESHNESS.rowDates.join(", ") : "undated";
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-bold text-ink">
        Open the full table — {rows.length.toLocaleString("en-US")} priced hosts, with each price&apos;s capture date and
        the record date ({recordDates}) of its last check
      </summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="pb-2 text-left text-xs text-ink/50">
            Every priced host in the committed {LISTINGS_FRESHNESS.captureDate ?? "undated"} capture, cheapest call first.
            The <em>price captured</em> column is the price&apos;s own date — the capture that observed it. The{" "}
            <em>checked</em> column is each row&apos;s own <code>checkedAt</code> record date
            {LISTINGS_FRESHNESS.rowDate ? ` — here every dated row reads ${LISTINGS_FRESHNESS.rowDate}` : ""}. A row with
            no check date reads <em>unchecked</em>, never as the observatory&apos;s answer from the {recordDates} check.
          </caption>
          <thead>
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">host</th>
              <th className="py-2 pr-4 font-normal">cheapest call</th>
              <th className="py-2 pr-4 font-normal">price captured</th>
              <th className="py-2 pr-4 font-normal">last checked · answer</th>
              <th className="py-2 font-normal">checked (record)</th>
            </tr>
          </thead>
          <tbody className="text-ink/75">
            {rows.map((row) => (
              <tr key={row.host} data-priced-host={row.host} data-answer={row.answer} className="border-t border-ink/10">
                <td className="py-1.5 pr-4 break-all">{row.host}</td>
                <td className="py-1.5 pr-4 tabular-nums">{row.priceText}</td>
                <td className="py-1.5 pr-4 tabular-nums" data-price-date={row.priceDate ?? "unknown"}>
                  {row.priceDate ?? "price date unknown"}
                </td>
                <td className="py-1.5 pr-4" title={priceDateLabel(row.priceDate)}>
                  {row.checkedOn ? `last checked ${row.checkedOn}: ${row.answer}` : "unchecked"}
                </td>
                <td className="py-1.5 tabular-nums">{row.checkedOn ?? "no check date"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

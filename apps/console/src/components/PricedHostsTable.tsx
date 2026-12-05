import type { PricedHostRow } from "@/lib/priced-hosts";
import { LISTINGS_FRESHNESS } from "@/lib/observatory-freshness";

/**
 * Every priced host, with its live flag and last check date (#794).
 *
 * Rendered inside `<details>` so the page stays readable, but the rows are server-rendered and
 * present for a reader or a text browser even when the disclosure is closed. Nothing is filtered:
 * `tests/priced-hosts.test.ts` counts the `data-priced-host` rows against the committed artefact.
 */
export function PricedHostsTable({ rows }: { rows: PricedHostRow[] }) {
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-bold text-ink">
        Open the full table — {rows.length.toLocaleString("en-US")} priced hosts, live or not
      </summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="pb-2 text-left text-xs text-ink/50">
            Every priced host in the committed {LISTINGS_FRESHNESS.captureDate ?? "undated"} capture, cheapest call first.
            The last-checked column is each row&apos;s own <code>checkedAt</code>
            {LISTINGS_FRESHNESS.rowDate ? ` — here every dated row reads ${LISTINGS_FRESHNESS.rowDate}` : ""}. A row with
            no check date reads <em>unchecked</em>, never live.
          </caption>
          <thead>
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">host</th>
              <th className="py-2 pr-4 font-normal">cheapest call</th>
              <th className="py-2 pr-4 font-normal">live flag</th>
              <th className="py-2 font-normal">last checked</th>
            </tr>
          </thead>
          <tbody className="text-ink/75">
            {rows.map((row) => (
              <tr key={row.host} data-priced-host={row.host} data-flag={row.flag} className="border-t border-ink/10">
                <td className="py-1.5 pr-4 break-all">{row.host}</td>
                <td className="py-1.5 pr-4 tabular-nums">{row.priceText}</td>
                <td className="py-1.5 pr-4">{row.flag}</td>
                <td className="py-1.5 tabular-nums">{row.checkedOn ?? "no check date"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

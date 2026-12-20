import { visitStatusLabel, type PricedHostRow } from "@/lib/priced-hosts";
import { BOARD_SITE } from "@/lib/board-site";
import { LISTINGS_FRESHNESS, priceDateLabel } from "@/lib/observatory-freshness";
import { withSettlementCost } from "@/lib/settlement-cost";

/**
 * Every priced host, with its price date, its three-state visit and the last status seen (#794, #795).
 *
 * R137: the observatory's `live` boolean carried a visit and a verdict at once. This table publishes
 * the visit as one of `confirmed` / `visited-unpriced` / `never-visited` and prints the last status
 * that produced it — the HTTP code (or "no HTTP answer"), the URL that was called and the date.
 * A row with no visit is never rendered as a verdict; a failed probe is a visit and says which failure.
 *
 * Rendered inside `<details>` so the page stays readable, but the rows are server-rendered and
 * present for a reader or a text browser even when the disclosure is closed. Nothing is filtered:
 * `tests/priced-hosts.test.ts` counts the `data-priced-host` rows against the committed artefact, and
 * `tests/provider-visits.test.ts` renders a fixture host in each of the three states.
 *
 * The price date and the visit date are separate columns on purpose. R125 found `cheapestUsd` moved
 * on 22 of 5,005 hosts while `checkedAt` moved on none, so the price's date is its capture ("price
 * captured 2026-11-30") and the check date is the record of when the observatory last visited
 * ("2026-11-20"). One date cannot stand for both.
 */
export function PricedHostsTable({ rows }: { rows: PricedHostRow[] }) {
  const recordDates = LISTINGS_FRESHNESS.rowDates.length > 0 ? LISTINGS_FRESHNESS.rowDates.join(", ") : "undated";
  const confirmed = rows.filter((row) => row.visitState === "confirmed").length;
  const visitedUnpriced = rows.filter((row) => row.visitState === "visited-unpriced").length;
  const neverVisited = rows.filter((row) => row.visitState === "never-visited").length;
  return (
    <details className="mt-4" data-provider-visits>
      <summary className="cursor-pointer text-sm font-bold text-ink">
        Open the full table — {rows.length.toLocaleString("en-US")} priced hosts ({confirmed.toLocaleString("en-US")} confirmed,{" "}
        {visitedUnpriced.toLocaleString("en-US")} visited-unpriced, {neverVisited.toLocaleString("en-US")} never-visited), with
        each price&apos;s capture date and the last status seen
      </summary>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <caption className="pb-2 text-left text-xs text-ink/50">
            Every priced host in the committed {LISTINGS_FRESHNESS.captureDate ?? "undated"} capture, advertised/cheapest price first — the observatory's listing, not a quote; the quote is the 402 accept on the called route and network.
            The <em>price captured</em> column is the price&apos;s own date — the capture that observed it. The{" "}
            <em>visit</em> column is one of confirmed / visited-unpriced / never-visited; the <em>last status seen</em> column
            names the code, URL and date that produced it, or the failure (timeout, DNS, TLS) when no HTTP status answered.
            The <em>checked (record)</em> column is the observatory&apos;s own <code>checkedAt</code> record date
            {LISTINGS_FRESHNESS.rowDate ? ` — here every dated row reads ${LISTINGS_FRESHNESS.rowDate}` : ""}. A host with no
            visit reads <em>never-visited</em>, never as the observatory&apos;s answer from the {recordDates} check.
          </caption>
          <thead>
            <tr className="text-left text-ink/50">
              <th className="py-2 pr-4 font-normal">host</th>
              <th className="py-2 pr-4 font-normal">advertised/cheapest (not a quote)</th>
              <th className="py-2 pr-4 font-normal">price captured</th>
              <th className="py-2 pr-4 font-normal">visit</th>
              <th className="py-2 pr-4 font-normal">last status seen</th>
              <th className="py-2 font-normal">checked (record)</th>
            </tr>
          </thead>
          <tbody className="text-ink/75">
            {rows.map((row) => (
              <tr key={row.host} data-priced-host={row.host} data-visit-state={row.visitState} className="border-t border-ink/10">
                <td className="py-1.5 pr-4 break-all">
                  <a href={`${BOARD_SITE.host}/routes?origin=${encodeURIComponent(row.host)}`}>{row.host}</a>
                </td>
                <td className="py-1.5 pr-4 tabular-nums">{withSettlementCost(row.priceText, row.priceUsd)}</td>
                <td className="py-1.5 pr-4 tabular-nums" data-price-date={row.priceDate ?? "unknown"} title={priceDateLabel(row.priceDate)}>
                  {row.priceDate ?? "price date unknown"}
                </td>
                <td className="py-1.5 pr-4">
                  {row.visitState}
                </td>
                <td className="py-1.5 pr-4 break-all" title={row.lastStatus?.note ?? undefined}>
                  {visitStatusLabel(row)}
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

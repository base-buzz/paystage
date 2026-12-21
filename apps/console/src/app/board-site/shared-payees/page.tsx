import type { Metadata } from "next";
import Link from "next/link";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";
import {
  SHARED_PAYEE_SPLIT,
  SHARED_PAYEE_SPLIT_CAVEAT,
  SHARED_PAYEE_SPLIT_SUMMARY,
  formatCount,
  formatShare,
  formatUsd,
  shortPayee,
  topSharedProviders,
} from "@/lib/shared-payee-split";

export const dynamic = "force-static";

const page = BOARD_PAGES.find((entry) => entry.path === "/shared-payees")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

const TOP = topSharedProviders(30);

function breakable(value: string) {
  return value.split(/(?<=[.\-/])/).filter(Boolean).map((part, index) => (
    <span key={`${index}-${part}`}>
      {part}
      <wbr />
    </span>
  ));
}

function AddressList({ addresses }: { addresses: string[] }) {
  return (
    <>
      {addresses.map((address) => (
        <span key={address} className="bs-address-chip">
          {shortPayee(address)}
        </span>
      ))}
    </>
  );
}


export default function SharedPayeesPage() {
  const summary = SHARED_PAYEE_SPLIT_SUMMARY;
  const sources = SHARED_PAYEE_SPLIT.sources;
  return (
    <main className="board bs-page" data-shared-payees-page>
      <header className="bs-page-head">
        <p className="bs-eyebrow">
          <Link href="/method">← the method</Link>
        </p>
        <h1>Shared payees: credited income vs the host&apos;s own payee</h1>
        <p>
          The observatory credits a shared provider with the whole payee set&apos;s 7-day income. This page splits that
          credited total from the host&apos;s own 402 challenge payee on Base, and shows the measured 7-day USDC inflow
          to each separately. Every observatory provider flagged <code>payoutAddressShared: true</code> in the{" "}
          {SHARED_PAYEE_SPLIT.capturedOn} capture carries its payee set in the{" "}
          <a href="/shared-payees.json">committed JSON</a>.
        </p>
      </header>

      <section className="bs-section" aria-labelledby="headline" data-shared-payees-summary>
        <h2 id="headline">The split on the {SHARED_PAYEE_SPLIT.capturedOn} capture</h2>
        <dl className="bs-kv">
          <div>
            <dt>Shared providers</dt>
            <dd>
              <strong>{formatCount(summary.sharedProviders)}</strong> observatory providers carry{" "}
              <code>payoutAddressShared: true</code>; each row in the JSON carries a payee set field.
            </dd>
          </div>
          <div>
            <dt>Payee sets captured</dt>
            <dd>
              <strong>{formatCount(summary.withReportPayeeSet)}</strong> with the provider report&apos;s{" "}
              <code>payoutAddresses</code>; <strong>{formatCount(summary.withChallengePayeeSet)}</strong> with the
              dated challenge sweep&apos;s payees; <strong>{formatCount(summary.withNoObservedPayeeSet)}</strong> with
              no payee observed in the sweep (labelled, not zero).
            </dd>
          </div>
          <div>
            <dt>Base inflow measured</dt>
            <dd>
              <strong>{formatCount(summary.withOwnBaseInflowMeasured)}</strong> shared providers have an own Base payee
              inflow measured; <strong>{formatCount(summary.withSharedSetBaseInflowMeasured)}</strong> report-captured
              hosts carry a report-only shared Base address with its own measured inflow.
            </dd>
          </div>
        </dl>
        <p className="bs-callout">{SHARED_PAYEE_SPLIT_CAVEAT}</p>
      </section>

      <section className="bs-section" aria-labelledby="table-heading">
        <h2 id="table-heading">The per-seller delta</h2>
        <p className="bs-prose">
          Top {formatCount(TOP.length)} shared providers by credited income. The delta is the credited shared-set total
          minus the host&apos;s own Base challenge payee inflow. &ldquo;Not measured&rdquo; is a missing Base payee or a
          provider report not captured; it is never zero.
        </p>
        <div className="board-table-wrap">
          <table className="board-table bs-shared-table">
            <thead>
              <tr>
                <th scope="col">Provider</th>
                <th scope="col">Payee set carried</th>
                <th scope="col">Credited shared-set total</th>
                <th scope="col">Own challenge payee (Base)</th>
                <th scope="col">Own payee Base inflow</th>
                <th scope="col">Shared-set Base inflow</th>
                <th scope="col">Delta (credited − own)</th>
              </tr>
            </thead>
            <tbody>
              {TOP.map((row) => (
                <tr key={row.host} data-shared-payee-row data-host={row.host}>
                  <td data-label="Provider">
                    <code>{breakable(row.host)}</code>
                    {row.name && row.name !== row.host ? <span className="bs-unit-date">{row.name}</span> : null}
                  </td>
                  <td data-label="Payee set carried">
                    <strong>
                      {row.payeeSetBasis === "provider-report"
                        ? "provider report"
                        : row.payeeSetBasis === "challenge-probe"
                          ? "challenge payees"
                          : "no payee observed"}
                    </strong>
                    <span className="bs-unit-date">{row.payeeSet.length} address{row.payeeSet.length === 1 ? "" : "es"}</span>
                    <span className="bs-unit-date">
                      {row.ownBasePayees.length > 0 ? (
                        <>
                          own <AddressList addresses={row.ownBasePayees} />
                        </>
                      ) : (
                        "own Base payee not observed"
                      )}
                      {row.reportOnlyPayees.length > 0 ? (
                        <>
                          {" · report-only "}
                          <AddressList addresses={row.reportOnlyPayees} />
                        </>
                      ) : null}
                    </span>
                  </td>
                  <td data-label="Credited shared-set total" className="bs-num">
                    {formatUsd(row.creditedIncome7dUsd, 2)}
                  </td>
                  <td data-label="Own challenge payee (Base)">
                    {row.ownBasePayees.length === 0 ? (
                      <span className="bs-shared-muted">not measured</span>
                    ) : (
                      row.ownBasePayees.map((address) => (
                        <Link key={address} href={`/p/${address}`} className="bs-nowrap">
                          {shortPayee(address)}
                        </Link>
                      ))
                    )}
                  </td>
                  <td data-label="Own payee Base inflow" className="bs-num">
                    {formatUsd(row.ownBaseInflow?.usd ?? null, 6)}
                    {row.ownBaseInflow ? (
                      <span className="bs-unit-date">
                        {formatCount(row.ownBaseInflow.transfers)} transfers · {formatShare(row.ownInflowShareOfCredited)}{" "}
                        of credited
                      </span>
                    ) : null}
                  </td>
                  <td data-label="Shared-set Base inflow" className="bs-num">
                    {formatUsd(row.sharedSetBaseInflow?.usd ?? null, 4)}
                    {row.sharedSetBaseInflow && row.sharedSetBaseAddresses.length > 0 ? (
                      <span className="bs-unit-date">
                        <AddressList addresses={row.sharedSetBaseAddresses} /> ·{" "}
                        {formatCount(row.sharedSetBaseInflow.transfers)} transfers
                      </span>
                    ) : null}
                  </td>
                  <td data-label="Delta (credited − own)" className="bs-num">
                    {formatUsd(row.deltaUsd, 2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="bs-prose">
          The full {formatCount(summary.sharedProviders)} rows, each with its payee set, are in{" "}
          <a href="/shared-payees.json">/shared-payees.json</a>.
        </p>
      </section>

      <section className="bs-section bs-prose" aria-labelledby="scope-heading">
        <h2 id="scope-heading">Scope and caveats</h2>
        <p>
          <strong>Base only, 7 days.</strong> The inflow is Base USDC <code>Transfer</code> logs to the listed addresses
          in the verified window{" "}
          {SHARED_PAYEE_SPLIT.inflow.window
            ? `blocks ${String(SHARED_PAYEE_SPLIT.inflow.window.fromBlock ?? "?")}–${String(SHARED_PAYEE_SPLIT.inflow.window.toBlock ?? "?")} (${String(SHARED_PAYEE_SPLIT.inflow.window.seconds ?? "?")} s), 14 Dec 2026 04:35 UTC to 21 Dec 2026 04:35 UTC`
            : "stated in the artifact"}
          . Other chains the payee set accepts are not scanned here.
        </p>
        <p>
          <strong>Payee set basis is named.</strong>{" "}
          {formatCount(summary.withReportPayeeSet)} rows carry the provider report&apos;s <code>payoutAddresses</code>{" "}
          (read on {sources.report.at}); the rest carry the dated challenge sweep&apos;s payees, labelled{" "}
          <code>challenge-probe</code>, and {formatCount(summary.withNoObservedPayeeSet)} rows have no observed payee
          set at all. Those are not the provider report&apos;s full set.
        </p>
        <p>
          <strong>The credits are not sales.</strong> The observatory&apos;s <code>income7dUsd</code> is USDC received by a
          payout address, and the observatory says income is per payout address; for a shared provider it is the shared
          set&apos;s total, not the host&apos;s own revenue. Address inflow is also not x402 revenue (R57/R262/R777).
          Do not sum the credited column down this table: aliases and shared hosts repeat the same payee set&apos;s
          income.
        </p>
        <p>
          Method and provenance are in <a href="/shared-payees.json">the committed JSON</a> and{" "}
          <Link href="/method">/method</Link>.
        </p>
      </section>
    </main>
  );
}

import {
  SPONSOR_NOT_OBSERVED,
  SPONSOR_SCAN,
  SPONSOR_SCAN_PATH,
  type SponsorScanRecord,
  buildSponsorPanelModel,
} from "@/lib/sponsor-concentration";

/**
 * **#1056: the sponsor's measured gas and payees beside R106's static concentration.**
 *
 * Two different measurements share this panel and never overwrite each other:
 *
 *  - R106 (dated 2026-12-07, read 2026-12-10) decoded 54 Solana challenges and found 4 fee sponsors,
 *    one covering 45 sellers (83%). It is a static concentration with its own source and window.
 *  - `docs/state/sponsor-scan.json` is the measured history of each advertised sponsor's own recent
 *    transactions: tx count, SOL spent as fee, distinct USDC payees whose balance rose, and the
 *    window of those transactions.
 *
 * A sponsor with no transactions reads **not observed** in every measured column, never 0. A gas
 * figure is rendered only when its row carries the window it was measured over; without a window the
 * panel withholds the figure rather than printing it bare.
 */
export function SponsorConcentrationPanel({
  scan = SPONSOR_SCAN,
}: {
  scan?: SponsorScanRecord;
} = {}) {
  const model = buildSponsorPanelModel(scan);
  const r106 = model.staticConcentration;
  const rpc = model.scan.source?.rpc ?? "Solana RPC";

  return (
    <section
      className="board-section sponsor-concentration"
      aria-labelledby="sponsor-concentration-heading"
      data-sponsor-concentration
    >
      <div className="board-section-head">
        <h2 id="sponsor-concentration-heading">
          Fee sponsors: the static concentration and the gas their own transactions measure
        </h2>
        <span className="board-section-sub">
          R106 {r106.sponsors} sponsors · measured {model.sponsors.filter((s) => s.observed).length} of{" "}
          {model.sponsors.length}
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 16,
          alignItems: "start",
        }}
      >
        <article
          data-r106-static
          data-r106-window={model.staticWindowText}
          data-r106-source={r106.source}
          style={{ minWidth: 0 }}
        >
          <h3>R106 — sampled challenges, a static concentration</h3>
          <p data-r106-figure>
            {r106.sponsors} fee sponsors cover the {r106.sellers} sampled Solana challenges, and one of them —{" "}
            <code>{r106.largestSponsor}</code> — covers {r106.largestSponsorSellers} ({r106.largestSponsorSharePct}%).
          </p>
          <p className="board-note" data-r106-provenance>
            Window: <strong>{model.staticWindowText}</strong>. Source: <code>{r106.source}</code>, {r106.dated} (read{" "}
            {r106.readOn}).
          </p>
        </article>

        <article
          data-sponsor-measured
          data-scan-window={model.scanWindowText ?? ""}
          data-scan-source={SPONSOR_SCAN_PATH}
          style={{ minWidth: 0 }}
        >
          <h3>Each sponsor&apos;s own transaction history — gas and payees</h3>
          <p className="board-note" data-sponsor-scan-window>
            Window:{" "}
            <strong>{model.scanWindowText ?? "window missing"}</strong>. Measured by{" "}
            <code>bin/sponsor-scan.mjs</code>, scanned <strong>{model.scannedAt ?? "unknown"}</strong>. Source:{" "}
            <code>{SPONSOR_SCAN_PATH}</code> ({rpc}; getSignaturesForAddress then getTransaction).
          </p>

          <div className="board-table-wrap">
            <table className="board-table sponsor-concentration-table">
              <thead>
                <tr>
                  <th scope="col">Sponsor</th>
                  <th scope="col">Transactions</th>
                  <th scope="col">SOL spent as fee</th>
                  <th scope="col">Distinct payees</th>
                  <th scope="col">Window</th>
                  <th scope="col">Source</th>
                </tr>
              </thead>
              <tbody>
                {model.sponsors.map((sponsor) => {
                  const printsGas = sponsor.observed && !sponsor.withheldGas && sponsor.feeText !== null;
                  return (
                    <tr
                      key={sponsor.sponsor}
                      data-sponsor-row={sponsor.sponsor}
                      data-observed={sponsor.observed ? "true" : "false"}
                      data-gas-window={sponsor.windowText ?? ""}
                      data-sponsor-source={sponsor.source ?? ""}
                    >
                      <td data-sponsor-label data-source="probe" data-captured-at={model.scannedAt ?? ""}>
                        <strong>{sponsor.label ?? sponsor.sponsor}</strong>
                        <br />
                        <code>{sponsor.sponsor}</code>
                        {sponsor.advertisedBy.length > 0 ? (
                          <>
                            <br />
                            <span className="board-note">advertised by {sponsor.advertisedBy.join(", ")}</span>
                          </>
                        ) : null}
                      </td>
                      <td data-tx-count={sponsor.txCount ?? undefined} data-source="probe" data-captured-at={model.scannedAt ?? ""}>
                        {sponsor.observed ? (
                          `${sponsor.txCount} tx${sponsor.txCount === 1 ? "" : "s"}`
                        ) : (
                          <span data-not-observed>{SPONSOR_NOT_OBSERVED}</span>
                        )}
                      </td>
                      <td
                        data-gas-cell
                        data-gas-figure={printsGas ? String(sponsor.feeSol) : undefined}
                        data-source="probe"
                        data-captured-at={model.scannedAt ?? ""}
                      >
                        {!sponsor.observed ? (
                          <span data-not-observed>{SPONSOR_NOT_OBSERVED}</span>
                        ) : sponsor.withheldGas ? (
                          <span data-gas-withheld>window missing — gas figure withheld</span>
                        ) : (
                          sponsor.feeText
                        )}
                      </td>
                      <td data-payee-count={sponsor.payeeCount ?? undefined} data-source="probe" data-captured-at={model.scannedAt ?? ""}>
                        {sponsor.observed ? (
                          `${sponsor.payeeCount} distinct ${sponsor.payeeCount === 1 ? "payee" : "payees"}`
                        ) : (
                          <span data-not-observed>{SPONSOR_NOT_OBSERVED}</span>
                        )}
                      </td>
                      <td data-sponsor-window data-source="probe" data-captured-at={model.scannedAt ?? ""}>
                        {sponsor.observed ? (
                          sponsor.windowText ?? "window missing"
                        ) : (
                          <span data-not-observed>{SPONSOR_NOT_OBSERVED}</span>
                        )}
                      </td>
                      <td data-sponsor-source data-source="probe" data-captured-at={model.scannedAt ?? ""}>
                        <code>{SPONSOR_SCAN_PATH}</code>
                        {sponsor.source ? (
                          <>
                            <br />
                            <span className="board-note">{sponsor.source}</span>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {model.sponsors
            .filter((sponsor) => sponsor.observed && sponsor.payees.length > 0)
            .map((sponsor) => (
              <details key={sponsor.sponsor} className="board-note" data-payee-list={sponsor.sponsor}>
                <summary>
                  {sponsor.label ?? sponsor.sponsor}: {sponsor.payeeCount} distinct{" "}
                  {sponsor.payeeCount === 1 ? "payee" : "payees"} paid gas for over {sponsor.windowText}
                </summary>
                <ul>
                  {sponsor.payees.map((payee) => (
                    <li key={payee.address}>
                      <code>{payee.address}</code> — {payee.txCount} tx{payee.txCount === 1 ? "" : "s"}
                    </li>
                  ))}
                </ul>
              </details>
            ))}
        </article>
      </div>
    </section>
  );
}

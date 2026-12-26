import {
  HOST_CENSUS,
  formatHostCensusCount,
  hostCensusCoverageSentence,
  hostCensusSummarySentence,
  hostsWithMultiplePayees,
  payeeSetPreview,
  payoutAddressSharedBoundarySentence,
  sharedPayeeCaveatSentence,
  topSharedPayees,
  type HostCensusRecord,
} from "@/lib/host-census";
import { ONE_SHOT_PAYEE_LABEL, oneShotPayeeFor } from "@/lib/one-shot-payees";

/**
 * #1305 — the census host rows and the distinct payees each one lists.
 *
 * The host row shows its own `payee_count` and `payee_set` (lower-cased payTo addresses from CDP and
 * Circle), and the shared-payee table makes a payee that sits on several hostnames visible. The
 * observatory's `payoutAddressShared` boolean is named as a boundary above both tables: it is not a
 * payee set, and a shared payee is a shared settlement address, not proof of one company.
 */
export function HostPayeeCensusPanel({ record = HOST_CENSUS }: { record?: HostCensusRecord }) {
  const hostRows = hostsWithMultiplePayees(record);
  const shared = topSharedPayees(record);
  return (
    <section className="board-section board-host-census" aria-labelledby="host-census-payees-heading" data-host-payee-census>
      <div className="board-section-head">
        <h2 id="host-census-payees-heading">The census host rows and their distinct payees</h2>
        <span className="board-section-sub">
          {formatHostCensusCount(record.census.hosts)} census hostnames · capture {record.at}
        </span>
      </div>

      <p className="board-summary" data-host-census-summary>
        {hostCensusSummarySentence(record)}
      </p>
      <p className="board-note" data-host-census-coverage>
        {hostCensusCoverageSentence(record)}
      </p>
      <p className="board-note" data-host-census-boundary>
        {payoutAddressSharedBoundarySentence(record)}
      </p>
      <p className="board-note" data-host-census-one-shot>
        <strong>{ONE_SHOT_PAYEE_LABEL}.</strong> A host quoting a fresh payee on every 402 request shows the class and
        its sample date in the payee field, not one address a reader would take for the seller&apos;s wallet. No wallet
        family or account type is inferred from an address.
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-host-census-table>
          <caption className="board-caption">
            Census host rows with more than one distinct payee — each row shows its own payee set, from lower-cased
            payTo addresses published by CDP and Circle.
          </caption>
          <thead>
            <tr>
              <th scope="col">Hostname</th>
              <th scope="col">Distinct payees</th>
              <th scope="col">Payee set</th>
              <th scope="col">Top payee</th>
              <th scope="col">Index source</th>
            </tr>
          </thead>
          <tbody>
            {hostRows.map((row) => {
              const preview = payeeSetPreview(row, 2);
              const set = row.payee_set ?? [];
              const oneShot = oneShotPayeeFor(row.host);
              return (
                <tr key={row.host} data-host-census-row={row.host}>
                  <td data-source="observatory" data-captured-at={record.at} data-label="Hostname">
                    <span className="board-seller board-census-host" title={row.host}>
                      {row.host}
                    </span>
                  </td>
                  <td data-source="observatory" data-captured-at={record.at} className="board-num" data-label="Distinct payees">
                    <strong>{formatHostCensusCount(row.payee_count ?? 0)}</strong> payees
                  </td>
                  <td data-source="observatory" data-captured-at={record.at} data-label="Payee set">
                    <span className="board-payee-set" title={set.join(", ")}>
                      {oneShot ? (
                        <span className="board-payee-class" data-one-shot-payee={row.host}>
                          <strong>{ONE_SHOT_PAYEE_LABEL}</strong>
                          <span className="board-dim">sampled {oneShot.sampleDate}</span>
                        </span>
                      ) : (
                        preview.shown.map((payee) => (
                          <code className="board-payee-address" key={payee}>
                            {payee}
                          </code>
                        ))
                      )}
                      {!oneShot && preview.more > 0 ? (
                        <span className="board-payee-more">+{formatHostCensusCount(preview.more)} more payees</span>
                      ) : null}
                    </span>
                  </td>
                  <td data-source="observatory" data-captured-at={record.at} data-label="Top payee">
                    {oneShot ? (
                      <span className="board-dim">not one wallet</span>
                    ) : row.top_payee ? (
                      <code className="board-payee-address" title={row.top_payee}>
                        {row.top_payee}
                      </code>
                    ) : (
                      <span className="board-dim">unknown</span>
                    )}
                  </td>
                  <td data-source="observatory" data-captured-at={record.at} data-label="Index source">
                    <span className="board-dim">{row.payee_sources.join(" + ") || "none"}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="board-table-wrap">
        <table className="board-table" data-host-census-shared-table>
          <caption className="board-caption">
            Payees shared across hostnames — a payee on more than one hostname is a shared settlement address, not proof
            of one company.
          </caption>
          <thead>
            <tr>
              <th scope="col">Payee</th>
              <th scope="col">Hostnames</th>
              <th scope="col">Example hostnames</th>
            </tr>
          </thead>
          <tbody>
            {shared.map((entry) => (
              <tr key={entry.payee} data-shared-payee={entry.payee}>
                <td data-source="observatory" data-captured-at={record.at} data-label="Payee">
                  <code className="board-payee-address" title={entry.payee}>
                    {entry.payee}
                  </code>
                </td>
                <td data-source="observatory" data-captured-at={record.at} className="board-num" data-label="Hostnames">
                  <strong>{formatHostCensusCount(entry.host_count)}</strong> hostnames
                </td>
                <td data-source="observatory" data-captured-at={record.at} data-label="Example hostnames">
                  <span className="board-shared-hosts">
                    {entry.hosts.slice(0, 3).map((host) => (
                      <span className="board-shared-host" key={host}>
                        {host}
                      </span>
                    ))}
                  </span>
                  {entry.hosts.length > 3 ? (
                    <span className="board-dim">+{formatHostCensusCount(entry.hosts.length - 3)} more hostnames</span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="board-note" data-host-census-shared-caveat>
        {sharedPayeeCaveatSentence(record)}
      </p>
      <p className="board-note" data-host-census-source>
        Sources: Coinbase CDP and Circle discovery captures {record.at}; census host list from{" "}
        <a href="https://logicnodes.io/v1/observatory/providers" rel="nofollow noopener" target="_blank">
          the observatory
        </a>{" "}
        ({record.census.hostSource ?? "a dated host list"}). Two hostnames sharing a payee is one settlement address seen
        twice, not proof of one operator.
      </p>
    </section>
  );
}

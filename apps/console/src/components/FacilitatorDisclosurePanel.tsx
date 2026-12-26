import DISCLOSURE from "@/lib/facilitator-disclosure.json";
import {
  NO_OBSERVED_SETTLEMENT,
  SETTLING_ADDRESS_KIND,
  SETTLING_LABELS,
  facilitatorSettlingRows,
  observedDefinition,
  type FacilitatorSettlingRow,
} from "@/lib/facilitator-settling";

/**
 * What each facilitator publishes about itself, blanks included (#584).
 *
 * The blank cell is the deliverable: "not published on the page a buyer lands on" is a fact about disclosure, and it is the fact a buyer needs when the
 * only thing they can compare on is price. Nothing here grades a facilitator's quality — several may document these behind a login, and the wording says
 * "not published" rather than "does not exist" for exactly that reason.
 */
export function FacilitatorDisclosurePanel() {
  const rows = DISCLOSURE.rows;
  const published = rows.filter((row) => row.fee === "published").length;
  /** The settling address and its label come from the shared module, never from this file (#961). */
  const settling = new Map<string, FacilitatorSettlingRow>(facilitatorSettlingRows().map((row) => [row.facilitator, row]));

  return (
    <section style={{ marginTop: 26 }}>
      <h2 style={{ fontSize: 17, margin: "0 0 4px" }}>What each facilitator publishes</h2>
      <p style={{ margin: "0 0 12px", fontSize: 13.5, lineHeight: 1.6, opacity: 0.85 }}>
        {published} of {rows.length} publish a fee. None of the {rows.length} publishes a settlement latency, an uptime figure or which verifier settle
        a payment. A filled cell is quoted from the facilitator&apos;s own page; <em>not published</em> means we could not find it on the page a buyer
        lands on, and <em>unknown</em> means we could not find the page at all.
      </p>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(0,0,0,0.18)" }}>
              <th style={{ padding: "6px 8px" }}>Facilitator</th>
              <th style={{ padding: "6px 8px" }}>Fee</th>
              <th style={{ padding: "6px 8px" }}>Latency</th>
              <th style={{ padding: "6px 8px" }}>Uptime / SLA</th>
              <th style={{ padding: "6px 8px" }}>Which verifier settled</th>
              <th style={{ padding: "6px 8px" }}>Settling address</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name} style={{ borderBottom: "1px solid rgba(0,0,0,0.08)" }}>
                <td style={{ padding: "6px 8px", fontWeight: 600 }}>{row.name}</td>
                <td style={{ padding: "6px 8px" }}>
                  {row.fee === "published" ? <strong>published</strong> : <span style={{ opacity: 0.7 }}>{row.fee}</span>}
                  <div style={{ fontSize: 12, opacity: 0.7 }}>{row.feeNote}</div>
                  {row.feePayer ? (
                    <div style={{ fontSize: 11.5, opacity: 0.7 }} data-fee-payer={row.feePayer}>
                      paid by the {row.feePayer === "seller" ? "seller, deducted at their facilitator account" : row.feePayer}
                    </div>
                  ) : null}
                </td>
                <td style={{ padding: "6px 8px", opacity: 0.7 }}>{row.latency}</td>
                <td style={{ padding: "6px 8px", opacity: 0.7 }}>{row.uptime}</td>
                <td style={{ padding: "6px 8px", opacity: 0.7 }}>{row.verifier}</td>
                <td style={{ padding: "6px 8px" }} data-facilitator={row.name} data-settling-label={settling.get(row.name)?.label}>
                  {settling.get(row.name)?.label === SETTLING_LABELS.observed ? (
                    settling.get(row.name)!.addresses.map((entry) => (
                      <span key={entry.address} data-settling-address={entry.address} style={{ display: "block", fontSize: 12 }}>
                        <code title={entry.address}>{entry.address.slice(0, 8)}…{entry.address.slice(-6)}</code>{" "}
                        <strong>{SETTLING_LABELS.observed}</strong>
                      </span>
                    ))
                  ) : (
                    <span data-settling-none="true" style={{ opacity: 0.7, fontSize: 12 }}>
                      {NO_OBSERVED_SETTLEMENT}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.7 }} data-settling-definition>
        <strong>Settling address.</strong> It is {SETTLING_ADDRESS_KIND}. {observedDefinition()}
      </p>
      <p style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.7 }}>
        Read {DISCLOSURE.readOn}. Source: {DISCLOSURE.source}. Our own rows carry <code>accepts[].extra.verifier</code>, which names the facilitator that
        settled a payment — in this set, nothing else does.
      </p>
    </section>
  );
}

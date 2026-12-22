import RAW from "@/lib/header-clients.generated.json";
import { FigurePopulation } from "@/components/FigurePopulation";

/** The generated snapshot omits `note` on a passing row, so the type says so. */
const CLIENTS = RAW as { measuredAt: string; headerBytes: number; clients: Array<{ client: string; version: string; bytes: number; intact: boolean; note?: string }> };

/**
 * A 9.9 KB header through five HTTP clients (#587).
 *
 * The question is not the edge — Cloudflare passes this size — it is whether the client on the other end keeps it. A truncated `Payment-Required` header
 * turns a valid x402 challenge into an unparseable one, and from the caller's side that looks like a broken server.
 */
export function HeaderClientsPanel() {
  return (
    <section style={{ marginTop: 26 }} data-figure="lab.header.bytes">
      <FigurePopulation id="lab.header.bytes" />
      <h2 style={{ fontSize: 17, margin: "0 0 4px" }}>A {CLIENTS.headerBytes.toLocaleString("en-US")}-byte header through five clients</h2>
      <p style={{ margin: "0 0 12px", fontSize: 13.5, lineHeight: 1.6, opacity: 0.85 }}>
        Every client below read the whole header back, marker included. Measured {CLIENTS.measuredAt} on the versions listed — a matrix is true of the
        versions in it and nothing else.
      </p>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
        <thead>
          <tr style={{ textAlign: "left", opacity: 0.6 }}>
            <th style={{ padding: "6px 8px" }}>client</th>
            <th style={{ padding: "6px 8px" }}>version</th>
            <th style={{ padding: "6px 8px" }}>bytes read</th>
            <th style={{ padding: "6px 8px" }}>result</th>
          </tr>
        </thead>
        <tbody>
          {CLIENTS.clients.map((c) => (
            <tr key={c.client} style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
              <td style={{ padding: "6px 8px" }}>{c.client}</td>
              <td style={{ padding: "6px 8px", opacity: 0.75 }}>{c.version}</td>
              <td style={{ padding: "6px 8px", fontVariantNumeric: "tabular-nums" }}>{c.bytes.toLocaleString("en-US")}</td>
              <td style={{ padding: "6px 8px", color: c.intact ? "var(--lp-mint, #047857)" : "var(--lp-red, #b91c1c)" }}>
                {c.intact ? "intact" : c.note}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.7 }}>
        The header ends in a known marker, so a truncated copy fails visibly rather than merely being shorter. Reproduce with{" "}
        <code>node scripts/large-header-clients.mjs</code>.
      </p>
    </section>
  );
}

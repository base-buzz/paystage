import SHARES from "@/lib/discovery-shares.generated.json";
import { FigurePopulation } from "@/components/FigurePopulation";

/**
 * What agents actually read, derived from the atlas (#586).
 *
 * The predicate and the denominator are on the page because that is what made the original sentence unquotable: "77% of 1,239 origins" cannot be true,
 * and the figure was only publishable once the atlas supplied both the count and the denominator it divides by.
 */
export function DiscoverySharesPanel() {
  return (
    <section style={{ marginTop: 26 }} data-figure="lab.discovery.origins">
      <FigurePopulation id="lab.discovery.origins" />
      <h2 style={{ fontSize: 17, margin: "0 0 4px" }}>What an agent can find on a seller&apos;s own host</h2>
      <p style={{ margin: "0 0 12px", fontSize: 13.5, lineHeight: 1.6, opacity: 0.85 }}>
        Across <strong>{SHARES.denominator.toLocaleString("en-US")}</strong> origins in the crawl ({SHARES.measuredAt}). An origin counts as publishing a
        surface when the crawler recovered at least one tool <em>through</em> it — a stricter test than the file merely existing.
      </p>

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
        <thead>
          <tr style={{ textAlign: "left", opacity: 0.6 }}>
            <th style={{ padding: "6px 8px" }}>surface</th>
            <th style={{ padding: "6px 8px" }}>origins</th>
            <th style={{ padding: "6px 8px" }}>share</th>
            <th style={{ padding: "6px 8px" }}>what it answers</th>
          </tr>
        </thead>
        <tbody>
          {SHARES.surfaces.map((s) => (
            <tr key={s.id} style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
              <td style={{ padding: "6px 8px" }}>
                <code>{s.label}</code>
              </td>
              <td style={{ padding: "6px 8px", fontVariantNumeric: "tabular-nums" }}>{s.origins.toLocaleString("en-US")}</td>
              <td style={{ padding: "6px 8px", fontVariantNumeric: "tabular-nums" }}>{(s.share * 100).toFixed(1)}%</td>
              <td style={{ padding: "6px 8px", opacity: 0.75 }}>{s.question}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: 1.6, opacity: 0.7 }}>
        {SHARES.predicate}. Source: <code>{SHARES.generatedFrom}</code>. The earlier draft of this figure quoted the same counts against 1,239 origins,
        which cannot be true — 77% of 1,239 is 954 — so the denominator here comes from the same rows as the counts.
      </p>
    </section>
  );
}

import {
  AGENTIC_MARKET_ENRICHED,
  ENRICHED_DISCLOSURE,
  enrichedFlags,
  type AgenticMarketEnrichedRow,
  type AgenticMarketEnrichedSnapshot,
} from "@/lib/agentic-market-enriched";

/**
 * `enriched` is Agentic Market's own per-service flag, not the Bazaar curated list (#1914, R825).
 *
 * The archive capture behind this panel is dated 2026-12-23. `curated` and `enriched` are two separate labels on
 * every row: 8 of the 14 Bazaar curated hosts are enriched and 6 are not, and hosts outside the curated list are
 * enriched too. The disclosure is the guarded constant from the module; never retype it here.
 */
export function EnrichedHostRow({
  row,
  detail,
}: {
  row: Pick<AgenticMarketEnrichedRow, "host" | "curated" | "enriched" | "agenticMarketHost">;
  detail?: React.ReactNode;
}) {
  const flags = enrichedFlags(row);
  return (
    <tr data-host={row.host}>
      <td>{row.host}</td>
      <td>
        <span data-flag="curated">{flags.curated}</span> · <span data-flag="enriched">{flags.enriched}</span>
      </td>
      <td>{detail ?? null}</td>
    </tr>
  );
}

export function AgenticMarketEnrichedPanel({
  data = AGENTIC_MARKET_ENRICHED,
}: {
  data?: AgenticMarketEnrichedSnapshot;
}) {
  return (
    <section
      className="agentic-market-enriched"
      aria-label="Agentic Market enriched flag"
      data-figure="directory.agentic-market.enriched"
    >
      <h2>
        Agentic Market <code>enriched</code> flag
      </h2>

      <p data-figure="agentic-market.enriched.disclosure">{ENRICHED_DISCLOSURE}</p>

      <p className="lp-note">
        Snapshot, not a live walk: {data.source.name} reported {data.counts.servicesAtRead.toLocaleString("en-US")}{" "}
        services, {data.counts.enrichedAtRead} of them enriched, when read on {data.source.readOn} ({data.source.study}).
        The flag is per service — <a href={data.source.url}>{data.source.url}</a>.
      </p>

      <h3>Bazaar curated hosts ({data.curatedHosts.length})</h3>
      <p className="lp-note">
        The 14 hosts curated in the Bazaar list. Every row labels both flags separately; this is not a claim that
        <code>enriched</code> means curated.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Curated host</th>
            <th scope="col">Flags</th>
            <th scope="col">Agentic Market host</th>
          </tr>
        </thead>
        <tbody>
          {data.curatedHosts.map((row) => (
            <EnrichedHostRow
              key={row.host}
              row={row}
              detail={
                row.agenticMarketHost && row.agenticMarketHost !== row.host ? row.agenticMarketHost : "same hostname"
              }
            />
          ))}
        </tbody>
      </table>

      <h3>Enriched outside the curated host list ({data.marketOnlyEnriched.length})</h3>
      <p className="lp-note">
        Hosts carrying Agentic Market&apos;s <code>enriched</code> flag that are not one of the 14 curated hostnames.
        They are labelled <code>curated: no</code> and <code>enriched: yes</code>.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Agentic Market host</th>
            <th scope="col">Flags</th>
            <th scope="col">Note</th>
          </tr>
        </thead>
        <tbody>
          {data.marketOnlyEnriched.map((row) => (
            <EnrichedHostRow key={row.host} row={row} detail={row.note ?? null} />
          ))}
        </tbody>
      </table>

      <h3>Uncurated requesters ({data.requesters.length} present)</h3>
      <p className="lp-note">
        These requesters appear in the Agentic Market and carry <code>enriched: no</code>. The curated and enriched
        flags are still shown separately on every row.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Requester</th>
            <th scope="col">Host</th>
            <th scope="col">Flags</th>
          </tr>
        </thead>
        <tbody>
          {data.requesters.map((requester) => {
            const flags = enrichedFlags(requester);
            return (
              <tr key={requester.host} data-host={requester.host}>
                <td>{requester.name}</td>
                <td>{requester.host}</td>
                <td>
                  <span data-flag="curated">{flags.curated}</span> ·{" "}
                  <span data-flag="enriched">{flags.enriched}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="lp-note">
        Not found in the Agentic Market search:{" "}
        {data.requestersNotFound.map((requester) => `${requester.name} (${requester.host})`).join(", ")}. They are
        absent from the market rather than labelled.
      </p>
    </section>
  );
}

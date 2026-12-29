import {
  type DirectorySnapshot,
  UPSTREAM_UNSTATED,
  categoryLabel,
  demandLabel,
  directoryView,
  priceCell,
  formatBytes,
  resourcePath,
  upstreamLabel,
} from "@/lib/directory";
import { formatPriceWithSettlement } from "@/lib/settlement-cost";

/**
 * The checked-seller directory table (#497, #1253).
 *
 * `upstream` is rendered beside the price on every row; a row whose host catalogue names no upstream shows the literal
 * `unstated`, never a blank, so the gap is visible. The table is exported so a fixture can prove a row naming a vendor
 * renders it without duplicating the markup.
 */
export function DirectoryTable({ snapshot }: { snapshot: DirectorySnapshot }) {
  const view = directoryView(snapshot);
  const { counts } = snapshot;

  return (
    <table>
      <caption className="lp-note">
        {counts.resources} resources across {counts.hosts} hostnames · {counts.withDemand} with an x402scan demand figure,{" "}
        {counts.withoutDemand} <code>not known</code> · {counts.withUpstream} name an upstream, {counts.unstated}{" "}
        <code>unstated</code>.
      </caption>
      <thead>
        <tr>
          <th scope="col">Host</th>
          <th scope="col">What it sells</th>
          <th scope="col">Price</th>
          <th scope="col">Upstream</th>
          <th scope="col">Method</th>
          <th scope="col">Chain</th>
          <th scope="col">Challenge</th>
          <th scope="col">First verified</th>
          <th scope="col">Last verified</th>
          <th scope="col">Demand (x402scan)</th>
        </tr>
      </thead>
      <tbody>
        {view.rows.map((row) => {
          const upstream = upstreamLabel(row.upstream);
          const cell = priceCell(row);
          const upstreamIsLong = upstream.length > 40;
          return (
            <tr key={row.resource} className={upstreamIsLong ? "directory-row-long-upstream" : undefined}>
              <td data-label="Host">
                <a href={row.resource} rel="noopener">
                  {row.host}
                </a>
                <br />
                <span className="lp-note">{resourcePath(row.resource)}</span>
              </td>
              <td data-label="What it sells">{categoryLabel(snapshot, row.category)}</td>
              <td data-label="Price" className={`directory-price${row.dynamic ? " directory-price-dynamic" : ""}`}>
                {row.dynamic ? (
                  <>
                    <strong>{cell.text}</strong>
                    <br />
                    <span className="lp-note">{cell.note}</span>
                  </>
                ) : (
                  <>
                    {formatPriceWithSettlement(row.priceUsd)} <span className="lp-note">/ {row.priceUnit}</span>
                    <br />
                    <span className="lp-note">{cell.note}</span>
                  </>
                )}
              </td>
              <td
                data-label="Upstream"
                className={`directory-upstream${upstream === UPSTREAM_UNSTATED ? " directory-upstream-unstated" : ""}${upstreamIsLong ? " directory-upstream-long" : ""}`}
              >
                {upstream}
              </td>
              <td data-label="Method">{row.method}</td>
              <td data-label="Chain">{row.chain}</td>
              <td data-label="Challenge">
                <span className="directory-nowrap">{formatBytes(row.challengeBytes)}</span>
              </td>
              <td data-label="First verified">{row.firstVerifiedOn}</td>
              <td data-label="Last verified">{row.lastVerifiedOn}</td>
              <td data-label="Demand (x402scan)">
                {row.x402scan ? (
                  <>
                    <a href={row.x402scan.url} rel="noopener">
                      {demandLabel(row.x402scan)}
                    </a>
                    <br />
                    <span className="lp-note">
                      {row.x402scan.source}, {row.x402scan.capturedOn}
                    </span>
                  </>
                ) : (
                  <span className="lp-note">not known</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

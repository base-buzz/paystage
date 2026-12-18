import type { SellerDiscoveryView } from "@/lib/seller-discovery";
import { NOT_PUBLISHED_LABEL } from "@/lib/seller-discovery";
import { shortAddress } from "@/lib/board-model";

/**
 * The discovery-file cell shared by a seller row and a seller card (#1165).
 *
 * It renders three separate facts per file — published / numeric price / payee — and the payee column names every
 * source that produced an address. It is deliberately not a badge or a combined score.
 */
export function SellerDiscovery({
  view,
  compact = false,
  showFilesLabel = true,
}: {
  view: SellerDiscoveryView;
  compact?: boolean;
  showFilesLabel?: boolean;
}) {
  if (!view.probed) {
    return (
      <div className={compact ? "bs-discovery bs-discovery-compact" : "bs-discovery"}>
        <span className="bs-discovery-label">Discovery files</span>
        <span className="bs-discovery-source">not probed — no snapshot entry for this host</span>
      </div>
    );
  }

  return (
    <div className={compact ? "bs-discovery bs-discovery-compact" : "bs-discovery"} aria-label={`Discovery files for ${view.host}`}>
      <div className={showFilesLabel ? "bs-discovery-row" : "bs-discovery-row bs-discovery-row-no-label"}>
        {showFilesLabel ? <span className="bs-discovery-label">Discovery files</span> : null}
        <ul className="bs-discovery-files">
          {view.files.map((file) => (
            <li
              key={file.id}
              className={file.published ? "bs-discovery-file" : "bs-discovery-file bs-discovery-file-absent"}
            >
              <code>{file.path}</code>
              {file.published ? (
                <span className="bs-discovery-state">
                  <span className="bs-discovery-yes">published</span>
                  <span>numeric price: {file.numericPrice ? "yes" : "no"}</span>
                  <span>payee: {file.payee ? "yes" : "no"}</span>
                </span>
              ) : (
                <span className="bs-discovery-state bs-discovery-none">{NOT_PUBLISHED_LABEL}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className={showFilesLabel ? "bs-discovery-row" : "bs-discovery-row bs-discovery-row-no-label"}>
        <span className="bs-discovery-label">Payee (source)</span>
        <span className="bs-discovery-payees">
          {view.payees.length > 0 ? (
            view.payees.map((payee) => (
              <span key={payee.address} className="bs-discovery-payee">
                <code title={payee.address}>{shortAddress(payee.address)}</code>
                <span className="bs-discovery-source"> — {payee.sources.join(", ")}</span>
              </span>
            ))
          ) : (
            <span className="bs-discovery-source">no payee named</span>
          )}
        </span>
      </div>
    </div>
  );
}

import {
  formatLivenessCount,
  handlerLabel,
  sampleText,
  stateLabel,
  type HostLivenessRow,
} from "@/lib/host-liveness";
import type { PayeeQuietFlag } from "@/lib/payee-quiet";

/** A liveness row with the #1903 payee-quiet flag attached (the flag never feeds the state). */
export type LivenessHostRow = HostLivenessRow & {
  payeeQuiet?: PayeeQuietFlag | null;
  payeeQuietAddress?: string | null;
};

/** The count cell: a live row shows the number of its 402 resources beside how many were probed. */
function countText(row: HostLivenessRow): string {
  const resources = formatLivenessCount(row.resourceCount);
  const probed = formatLivenessCount(row.resourcesProbed);
  if (row.state === "live") {
    return `${resources} 402 resource${row.resourceCount === 1 ? "" : "s"} of ${probed} probed`;
  }
  if (row.state === "discovery-only") {
    return row.resourcesProbed > 0 ? `0 402 resources of ${probed} probed` : "0 402 resources · none listed";
  }
  if (row.state === "discovery-unprobed") {
    return `0 402 resources · ${formatLivenessCount(row.resourcesTotal)} listed, none probed`;
  }
  if (row.state === "dead") return "0 402 resources · no discovery file";
  return "0 402 resources · unknown";
}

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/**
 * The liveness rows with the payee-quiet flag BESIDE the liveness state (#1903, R829).
 *
 * The state badge is the host probe and nothing else. A quiet payee prints its own badge
 * (`payee quiet · no transfer in N days`) and never turns the row dead, unknown or 5xx.
 *
 * A host with a live `/mcp` but a dead x402 probe prints its MCP tool count beside the state
 * (`disabled · MCP N tools`), so a disabled manifest is not the last word on whether the host
 * still serves an MCP catalogue (R1386).
 */
function mcpBadge(row: LivenessHostRow): string | null {
  if (row.mcp?.status !== null && row.mcp?.status !== 404 && row.mcp?.toolsCount != null && row.mcp.toolsCount !== 0) {
    return `disabled · MCP ${row.mcp.toolsCount} tool${row.mcp.toolsCount === 1 ? "" : "s"}`;
  }
  return null;
}

export function LivenessHostRows({ rows }: { rows: LivenessHostRow[] }) {
  return (
    <ul className="bs-liveness-list">
      {rows.map((row) => (
        <li className="bs-liveness-row" data-state={row.state} key={row.host}>
          <div className="bs-liveness-main">
            <a className="bs-liveness-host" href={`https://${row.host}`} rel="nofollow noopener">
              {row.host}
            </a>
            <span className="bs-liveness-badges">
              <span className={`bs-liveness-state bs-liveness-state-${row.state}`}>{stateLabel(row.state)}</span>
              {row.state === "live" && row.handlerState ? (
                <span
                  className={`bs-liveness-handler bs-liveness-handler-${row.handlerState}${
                    row.handlerKind ? ` bs-liveness-handler-${row.handlerKind}` : ""
                  }`}
                >
                  {handlerLabel(row.handlerState)}
                  {row.handlerKind ? ` · ${row.handlerKind === "strict" ? "strict" : "host-wide"}` : ""}
                </span>
              ) : null}
              {mcpBadge(row) ? (
                <span className="bs-liveness-mcp" data-mcp="true" data-mcp-tools={row.mcp?.toolsCount}>
                  {mcpBadge(row)}
                </span>
              ) : null}
              {row.payeeQuiet?.quiet ? (
                <span
                  className="bs-liveness-payee-quiet"
                  data-payee-quiet="true"
                  data-payee-quiet-days={row.payeeQuiet.days}
                  title={`Payee ${row.payeeQuietAddress ?? "unknown"} · ${row.payeeQuiet.label} · a payee gap is not a 5xx`}
                >
                  payee quiet · {row.payeeQuiet.label}
                  {row.payeeQuietAddress ? ` · ${shortAddress(row.payeeQuietAddress)}` : ""}
                </span>
              ) : null}
            </span>
          </div>
          <div className="bs-liveness-count" data-live={row.live ? "true" : "false"}>
            {countText(row)}
            {row.mcp?.status !== null && row.mcp?.status !== 404 && row.mcp?.toolsCount != null && row.mcp.toolsCount === 0 ? (
              <span className="bs-liveness-mcp bs-liveness-mcp-empty">MCP endpoint answered — no tools listed</span>
            ) : null}
          </div>
          <div className="bs-liveness-sample" data-sample-source={row.sample?.sampleSource ?? "none"}>
            <span className="bs-liveness-label">Free sample</span>{" "}
            <span className="bs-liveness-sample-text">{sampleText(row)}</span>
          </div>
          <div className="bs-liveness-probed">
            <span>
              <span className="bs-liveness-label">Probed URL</span> <code>{row.probedUrl}</code>
              {row.mcp?.status !== null && row.mcp?.status !== 404 ? (
                <>
                  {" "}
                  <span className="bs-liveness-label">MCP</span> <code>https://${row.host}/mcp</code>
                </>
              ) : null}
            </span>
          </div>
          <p className="bs-liveness-reason">{row.reason}</p>
        </li>
      ))}
    </ul>
  );
}

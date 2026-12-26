import {
  OUTAGE_CLASS_LABELS,
  OUTAGE_REPROBE_LABELS,
  OUTAGE_STATEMENT,
  OUTAGE_THEMONEXUS,
  discoveryAllUp,
  latestReprobe,
  outageLiveFlagSentence,
  outageRows,
  outageSentence,
  outageSummary,
} from "@/lib/outage-class";

/**
 * #1627 — the `outage` class beside the root-404 states: six themonexus.com hosts on one origin and
 * one payee whose paid routes answered 502 while their root and all three discovery files served.
 *
 * The section says three things the state list cannot: an outage is not a dead seller, the class is
 * re-probed and kept apart from dead, and terminal.themonexus.com's live flag is its 502 probe and
 * not the observatory's 2026-12-07 lastCheck that still says 402.
 */
/** A URL that wraps at its path separators instead of mid-segment: a zero-width space after each "/". */
function breakableUrl(url: string): string {
  return url.replace(/\//g, "/\u200b");
}

export function OutageClassSection() {
  const record = OUTAGE_THEMONEXUS;
  const rows = outageRows(record);
  const summary = outageSummary(rows);
  const reprobe = latestReprobe(record);
  const flagSentence = outageLiveFlagSentence(rows);
  return (
    <section
      className="bs-section bs-outage-class"
      id="outage-class"
      aria-labelledby="outage-class-heading"
      data-outage-class
      data-outage-hosts={summary.hosts}
      data-outage-count={summary.outage}
      data-outage-dead={summary.dead}
      data-outage-origin={summary.origins[0] ?? ""}
      data-outage-payee={summary.payees[0] ?? ""}
    >
      <h2 id="outage-class-heading">Outage · six hosts that are down, not dead</h2>
      <p className="bs-prose" data-outage-statement>
        {OUTAGE_STATEMENT}
      </p>
      <p className="bs-prose" data-outage-summary>
        {outageSentence(rows)} Measured {record.measuredOn} and re-probed {reprobe?.measuredOn ?? "not since"}.
      </p>
      {flagSentence ? (
        <p className="bs-prose" data-outage-live-flag>
          {flagSentence}
        </p>
      ) : null}

      <dl className="bs-kv" data-outage-facts>
        <div>
          <dt>Hosts in the class</dt>
          <dd>
            <strong>{summary.hosts}</strong> hosts · {summary.outage} outage · {summary.dead} dead · {summary.unknown} unknown
          </dd>
        </div>
        <div>
          <dt>Origin</dt>
          <dd>
            <strong>{summary.originCount}</strong> origin{summary.originCount === 1 ? "" : "s"} · {summary.origins.join(", ") || "none"}
          </dd>
        </div>
        <div>
          <dt>Payee</dt>
          <dd>
            <strong>{summary.payeeCount}</strong> payee{summary.payeeCount === 1 ? "" : "s"} · {summary.payees.join(", ") || "none"}
          </dd>
        </div>
        <div>
          <dt>First 5xx · last 402</dt>
          <dd>
            {summary.first5xxDate ?? "unrecorded"} · {summary.last402Date ?? "unrecorded"}
          </dd>
        </div>
        <div>
          <dt>Re-probe</dt>
          <dd>
            {reprobe?.measuredOn ?? "not re-probed"} · {summary.cleared} cleared · {summary.stillOutage} still outage
          </dd>
        </div>
      </dl>

      <div className="board-table-wrap">
        <table className="board-table" data-outage-table>
          <caption className="board-caption">
            The six measured hosts. The root and discovery columns are the {record.measuredOn} measurement; the paid
            route column is the latest probe, and the live flag is read from it.
          </caption>
          <thead>
            <tr>
              <th scope="col">Host</th>
              <th scope="col">Class</th>
              <th scope="col">Root</th>
              <th scope="col">Discovery files</th>
              <th scope="col">Paid route</th>
              <th scope="col">Live flag</th>
              <th scope="col">First 5xx · last 402</th>
              <th scope="col">Latest re-probe</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.host}
                data-outage-row={row.host}
                data-outage-class={row.class}
                data-outage-live={row.live ? "true" : "false"}
                data-outage-reprobe={row.reprobeState}
              >
                <th scope="row" data-label="Host">
                  <a className="bs-liveness-host" href={`https://${row.host}`} rel="nofollow noopener">
                    {row.host}
                  </a>
                </th>
                <td data-label="Class">
                  <span className={`bs-liveness-state bs-outage-state-${row.class}`}>{OUTAGE_CLASS_LABELS[row.class]}</span>
                </td>
                <td data-label="Root">{row.rootStatus ?? "no answer"}</td>
                <td data-label="Discovery files">
                  {row.discovery
                    ? Object.entries(row.discovery)
                        .map(([file, status]) => `${file} ${status}`)
                        .join(" · ")
                    : "not probed"}
                  {row.discovery && discoveryAllUp(row.discovery) ? " · all serve" : ""}
                </td>
                <td data-label="Paid route">
                  <code>{breakableUrl(row.paidRouteUrl ?? "no route named")}</code> · {row.paidRouteStatus ?? "no answer"}
                </td>
                <td
                  data-label="Live flag"
                  data-outage-live-from={row.liveFrom}
                  data-liveness-state={
                    row.live ? "live" : row.liveProbeStatus !== null && row.liveProbeStatus >= 500 ? "down" : "not-live"
                  }
                >
                  {row.live ? "live" : row.liveProbeStatus !== null && row.liveProbeStatus >= 500 ? "down" : "not live"} · from the latest probe
                  {row.liveProbeAt ? (
                    <span data-live-probed-at={String(row.liveProbeAt).slice(0, 10)}>
                      {" "}
                      on {String(row.liveProbeAt).slice(0, 10)}
                    </span>
                  ) : null}
                  {row.observatoryLastCheck?.httpStatus ? (
                    <span className="bs-outage-lastcheck">
                      {" "}
                      (observatory lastCheck {row.observatoryLastCheck.httpStatus} on{" "}
                      {String(row.observatoryLastCheck.at ?? "").slice(0, 10)}, not used)
                    </span>
                  ) : null}
                </td>
                <td data-label="First 5xx · last 402">
                  {row.first5xxDate ?? "unrecorded"} · {row.last402Date ?? "unrecorded"}
                </td>
                <td data-label="Latest re-probe">{OUTAGE_REPROBE_LABELS[row.reprobeState]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

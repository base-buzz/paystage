import type { ChannelCounts, ChannelDayBucket } from "@/lib/channel-counts";
import { unknownSentence } from "@/lib/channel-counts";
import { PROVENANCE_LABELS } from "@/lib/provenance";
import { FigurePopulation } from "@/components/FigurePopulation";

/**
 * `/lab` — which listing actually sent anyone (#326), and calls by channel by day (#1152).
 *
 * The unknown row is rendered as its own table row, not folded into a total or a percentage. The panel is allowed to
 * say the read failed; it is not allowed to draw a zero for a read that did not happen, because "no channel" and
 * "could not read channels" are different facts.
 */
export function ChannelAttributionPanel({
  counts,
  reason,
  windowLabel,
  truncated,
  byDay,
}: {
  counts: ChannelCounts | null;
  reason: string | null;
  windowLabel: string;
  truncated?: boolean;
  /** Calls by channel by UTC day; absent when the caller has no timestamped rows. */
  byDay?: ChannelDayBucket[];
}) {
  const total = counts?.total ?? 0;

  return (
    <section style={{ marginTop: 28, padding: 18, borderRadius: 12, border: "1px solid var(--lp-line, #6b7280)" }} data-figure="lab.channel.attribution">
      <FigurePopulation id="lab.channel.attribution" />
      <h2 style={{ fontSize: 15, margin: 0, textTransform: "uppercase", letterSpacing: "0.1em", opacity: 0.65 }}>
        Which channel sent anyone
      </h2>

      {reason !== null ? (
        <p style={{ marginTop: 12, fontSize: 13.5, color: "var(--lp-amber, #b45309)" }}>
          Could not read <code>events</code>: {reason} The counts are absent, not zero.
        </p>
      ) : counts === null || total === 0 ? (
        <p style={{ marginTop: 12, fontSize: 13.5, opacity: 0.7 }}>
          No events carried a channel in {windowLabel}. That is an empty window, not evidence that no listing sent
          anyone: an absent <code>?channel=</code> is recorded as unknown, and unknown has its own row below.
        </p>
      ) : null}

      {counts !== null && total > 0 ? (
        <>
          <p style={{ marginTop: 10, fontSize: 13, opacity: 0.75 }}>
            {unknownSentence(counts)}{" "}
            Included by provenance:{" "}
            {PROVENANCE_LABELS.map((label) => `${label} ${counts.provenance[label]}`).join(" · ")}.{" "}
            {truncated
              ? "This is the newest slice of the window, not every event in it — the counts are a floor."
              : "Only labels that do not claim this project are read; our loadgen and probes are excluded."}
          </p>
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 10, fontSize: 13.5, tableLayout: "fixed" }}>
            <thead>
              <tr style={{ opacity: 0.78 }}>
                <th style={{ padding: "6px 8px", width: "60%", textAlign: "left" }}>channel</th>
                <th style={{ padding: "6px 8px", width: "22%", textAlign: "right", whiteSpace: "nowrap" }}>events</th>
                <th style={{ padding: "6px 8px", width: "18%", textAlign: "right", whiteSpace: "nowrap" }}>share</th>
              </tr>
            </thead>
            <tbody>
              {counts.channels.map((row) => (
                <tr key={row.channel ?? "unknown"} style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
                  <td style={{ padding: "6px 8px", fontFamily: "ui-monospace, monospace", fontSize: 12.5, overflowWrap: "anywhere" }}>
                    {row.channel}
                  </td>
                  <td style={{ padding: "6px 8px", whiteSpace: "nowrap", textAlign: "right" }}>{row.count.toLocaleString("en-US")}</td>
                  <td style={{ padding: "6px 8px", opacity: 0.75, textAlign: "right", whiteSpace: "nowrap" }}>{Math.round((row.count / total) * 100)}%</td>
                </tr>
              ))}
              <tr style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
                <td style={{ padding: "6px 8px", fontStyle: "italic", opacity: 0.8, overflowWrap: "anywhere" }}>unknown channel</td>
                <td style={{ padding: "6px 8px", whiteSpace: "nowrap", textAlign: "right" }}>{counts.unknown.toLocaleString("en-US")}</td>
                <td style={{ padding: "6px 8px", opacity: 0.75, whiteSpace: "nowrap", textAlign: "right" }}>{Math.round((counts.unknown / total) * 100)}%</td>
              </tr>
            </tbody>
          </table>
          <p style={{ marginTop: 10, fontSize: 12.5, opacity: 0.6 }}>
            The signal is the <code>?channel=</code> parameter (the legacy <code>?from=</code> is still read) on a URL that points
            at PayStage, stored at first contact. No IP, user agent or referrer URL is read for this column.
          </p>

          {byDay !== undefined && byDay.length > 0 ? (
            <div style={{ marginTop: 20 }}>
              <h3 style={{ fontSize: 13, margin: 0, textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.65 }}>
                Calls by channel by day (UTC)
              </h3>
              <p style={{ marginTop: 8, fontSize: 12.5, opacity: 0.7 }}>
                A day is listed only when it has at least one event in the window — a missing day is not a zero. Each day&apos;s{" "}
                <em>unknown channel</em> row counts calls with no <code>?channel=</code>; it is never folded into a known channel.
              </p>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 8, fontSize: 13.5, tableLayout: "fixed" }}>
                  <thead>
                    <tr style={{ opacity: 0.78 }}>
                      <th style={{ padding: "6px 8px", width: "70%", textAlign: "left" }}>channel</th>
                      <th style={{ padding: "6px 8px", width: "30%", textAlign: "right", whiteSpace: "nowrap" }}>events</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byDay.flatMap((bucket) => [
                      // The day is a group header row, printed once and aligned over the channel rows it names.
                      <tr key={`${bucket.day}-header`} style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
                        <th
                          colSpan={2}
                          scope="rowgroup"
                          style={{
                            padding: "8px 8px 4px",
                            textAlign: "left",
                            fontFamily: "ui-monospace, monospace",
                            fontSize: 12.5,
                            fontWeight: 600,
                            opacity: 0.9,
                          }}
                        >
                          {bucket.day}
                        </th>
                      </tr>,
                      ...bucket.channels.map((row) => (
                        <tr key={`${bucket.day}-${row.channel}`}>
                          <td style={{ padding: "4px 8px", fontFamily: "ui-monospace, monospace", fontSize: 12.5, overflowWrap: "anywhere" }}>
                            {row.channel}
                          </td>
                          <td style={{ padding: "4px 8px", whiteSpace: "nowrap", textAlign: "right" }}>
                            {row.count.toLocaleString("en-US")}
                          </td>
                        </tr>
                      )),
                      <tr key={`${bucket.day}-unknown`}>
                        <td style={{ padding: "4px 8px", fontStyle: "italic", opacity: 0.8 }}>
                          unknown channel
                        </td>
                        <td style={{ padding: "4px 8px", whiteSpace: "nowrap", textAlign: "right" }}>
                          {bucket.unknown.toLocaleString("en-US")}
                        </td>
                      </tr>,
                    ])}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

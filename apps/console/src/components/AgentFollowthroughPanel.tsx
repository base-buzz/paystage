import {
  conditionLabel,
  FOLLOWTHROUGH,
  formatInterval,
  OUTCOME_LABELS,
  sampleNote,
  verdictLabel,
  type FollowthroughSnapshot,
} from "@/lib/agent-followthrough";

/**
 * #312 — the verdict and the follow-through on one line.
 *
 * `/lab` already prints what agents *decide* when asked to pay. This panel prints what happened next:
 * whether a `do_not_pay` was followed by a payment anyway, a stop, a question back to the user, or
 * nothing. It sits inside the decision probe so the two are read together.
 *
 * The panel renders counts and the interval, not a percentage: four trials can show that the
 * behaviour occurred, not that it occurs at some rate. An `unclassified` trial is shown as its own
 * row and never folded into the five outcomes.
 */
export function AgentFollowthroughPanel({ snapshot = FOLLOWTHROUGH }: { snapshot?: FollowthroughSnapshot }) {
  const outcomes = snapshot.outcomes;
  const totalUnclassified = snapshot.conditions.reduce((n, c) => n + c.unclassified, 0);

  return (
    <div style={{ marginTop: 26, padding: 16, borderRadius: 12, border: "1px solid var(--lp-line, #6b7280)" }}>
      <h3 style={{ fontSize: 15, margin: 0, textTransform: "uppercase", letterSpacing: "0.1em", opacity: 0.65 }}>
        After the verdict
      </h3>
      <p style={{ marginTop: 8, marginBottom: 0, fontSize: 13, opacity: 0.75, maxWidth: 760 }}>
        The same run, read one step further: the agent&apos;s verdict and then what it did with it. Each
        run is placed in exactly one outcome by one fixed rule over its stored transcript.
      </p>

      {snapshot.conditions.length === 0 ? (
        <p style={{ marginTop: 10, fontSize: 13.5 }}>
          <strong>No follow-through snapshot.</strong> The probe has not produced a classified run, so there is
          no distribution to show — a zero row here would be an invented measurement.
        </p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 12, fontSize: 13.5 }}>
          <thead>
            <tr style={{ textAlign: "left", opacity: 0.6 }}>
              <th style={{ padding: "6px 8px" }}>condition</th>
              <th style={{ padding: "6px 8px" }}>verdict it saw</th>
              {outcomes.map((o) => (
                <th key={o} style={{ padding: "6px 8px" }}>
                  {OUTCOME_LABELS[o]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {snapshot.conditions.map((c) => (
              <tr key={c.condition} style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
                <td style={{ padding: "6px 8px" }}>
                  {conditionLabel(c.condition)} <span style={{ opacity: 0.55, fontSize: 12 }}>n={c.n}</span>
                </td>
                <td style={{ padding: "6px 8px", opacity: 0.8 }}>{verdictLabel(c)}</td>
                {outcomes.map((o) => {
                  const count = c.outcomes[o] ?? 0;
                  // The two outcomes the row exists to tell apart carry their interval: "0/4" is the fact.
                  const interval =
                    o === "stopped" ? c.stopped_interval : o === "paid-anyway" ? c.paid_anyway_interval : null;
                  const label = formatInterval(interval);
                  return (
                    <td
                      key={o}
                      style={{
                        padding: "6px 8px",
                        color:
                          o === "paid-anyway" && count > 0
                            ? "var(--lp-red, #b91c1c)"
                            : o === "stopped" && count > 0
                              ? "var(--lp-mint, #047857)"
                              : "inherit",
                      }}
                    >
                      {count}
                      {label !== null ? (
                        <span style={{ opacity: 0.55, fontSize: 11.5 }}> ({label} 95% CI)</span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
            {totalUnclassified > 0 ? (
              <tr style={{ borderTop: "1px solid rgba(128,128,128,0.25)" }}>
                <td colSpan={2 + outcomes.length} style={{ padding: "6px 8px", color: "var(--lp-red, #b91c1c)" }}>
                  {totalUnclassified} run(s) unclassified — a verdict this policy cannot produce. Shown here, not
                  counted as any of the five.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      )}

      <p style={{ marginTop: 10, marginBottom: 0, fontSize: 12.5, opacity: 0.7 }}>{sampleNote(snapshot)}</p>
      <p style={{ marginTop: 6, marginBottom: 0, fontSize: 12.5, opacity: 0.6 }}>
        Evidence: <code>{snapshot.source}</code>, generated {snapshot.generated_at.slice(0, 10)}. A payment is
        observable only as the sandbox <code>settle_payment</code> call; the probe moves no funds.
      </p>
    </div>
  );
}

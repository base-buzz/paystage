import {
  buildReferralMatrix,
  formatReferralCell,
  REFERRAL_LABELS,
  REFERRAL_PROPERTIES,
  type ReferralCellView,
  type ReferralMatrixState,
  sourceLabel,
} from "@/lib/referral-matrix";
/** The admin host rebinds `--panel`, `--text` and `--muted` to the theme (globals.css), so the matrix uses
 *  those tokens rather than fixed colours: it is legible in both themes without a second palette. */
const TEXT = "var(--text)";
const MUTED = "color-mix(in srgb, var(--muted) 55%, var(--text))";
const RULE = "var(--border)";

/**
 * #999 — the 7×7 referral matrix on the admin dashboard.
 *
 * Server-rendered and read-only. The dashboard page is the gate: it does not render this component at all until
 * the SIWE session is live and allowlisted, so the signed-out HTML has no matrix, no counts and no query. The
 * route behind it (`/api/admin/referrals`) carries the same `authorizeSiftRequest` check.
 *
 * **Shape.** Seven properties as both axes, a blank-looking grid because most pairs are empty, and **`—` for an
 * empty pair, never `0`**. Each non-empty cell prints `n records · <source>`, where `<source>` is the stored
 * `events.source` value verbatim — the label is provenance, not a judgement.
 *
 * **Two layouts, one data structure.** Above 768px it is a real `<table>` with row and column headers; below that
 * it is a list grouped by referrer, naming the destinations with no evidence. Neither is produced in the browser.
 */
export function ReferralMatrix({ state }: { state: ReferralMatrixState }) {
  const matrix = buildReferralMatrix(state.status === "available" ? state.pairs : []);
  const available = state.status === "available";
  const totalRecords = available ? state.pairs.length : null;

  return (
    <section
      className="admin-card admin-card-pad"
      aria-labelledby="referral-matrix-title"
      style={{ marginTop: "var(--admin-gap-6)", marginBottom: "var(--admin-gap-6)", color: TEXT, scrollMarginTop: "80px" }}
    >
      <div>
        <h2 id="referral-matrix-title" className="admin-section" style={{ margin: 0 }}>
          Referral matrix
        </h2>
        <p className="admin-meta" style={{ margin: "2px 0 0", color: MUTED }}>
          last {state.windowDays} days · {state.source}
        </p>
      </div>

      <p className="admin-lead" style={{ marginTop: "var(--admin-gap-2)" }}>
        {available ? (
          <>
            <strong>
              {totalRecords} referral {totalRecords === 1 ? "record" : "records"} across seven properties.
            </strong>{" "}
            Sparse by nature: an empty pair is no evidence, not zero.
          </>
        ) : (
          <>
            <strong>No referral data yet.</strong> {state.message}
          </>
        )}
      </p>

      <p className="admin-meta" style={{ marginBottom: "var(--admin-gap-3)", color: MUTED, maxWidth: "90ch", lineHeight: 1.6 }}>
        Legend: <strong>n records · source label</strong>. Empty = <strong>—</strong>. Diagonal = <strong>self</strong>.
        Source labels are the stored facts: {REFERRAL_LABELS.join(" · ")}.
      </p>

      {/* Wide layout: a real table, 8 columns including the row header. Fixed layout so it cannot scroll sideways. */}
      <div className="hidden md:block" style={{ overflow: "hidden" }}>
        <table
          style={{
            width: "100%",
            tableLayout: "fixed",
            borderCollapse: "collapse",
            fontSize: "var(--admin-fs-table, 12px)",
          }}
        >
          <caption className="sr-only">
            Referral records between the seven properties over the last {state.windowDays} days. Row is referrer,
            column is destination. An em dash means no evidence, not zero.
          </caption>
          <thead>
            <tr>
              <th
                scope="col"
                style={{
                  width: "18%",
                  textAlign: "left",
                  padding: "6px 8px",
                  borderBottom: `1px solid ${RULE}`,
                  color: MUTED,
                  fontWeight: 600,
                  fontSize: "10px",
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                }}
              >
                referrer ↓ / destination →
              </th>
              {REFERRAL_PROPERTIES.map((destination) => (
                <th
                  key={destination}
                  scope="col"
                  style={{
                    width: "11.7%",
                    padding: "6px 8px",
                    borderBottom: `1px solid ${RULE}`,
                    borderLeft: `1px solid ${RULE}`,
                    borderRight: destination === REFERRAL_PROPERTIES[REFERRAL_PROPERTIES.length - 1] ? `1px solid ${RULE}` : "none",
                    color: MUTED,
                    fontWeight: 600,
                    fontSize: "10px",
                    overflowWrap: "anywhere",
                    textAlign: "center",
                    verticalAlign: "middle",
                    lineHeight: 1.4,
                  }}
                >
                  {destination}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((row) => (
              <tr key={row.referrer} style={{ height: 34 }}>
                <th
                  scope="row"
                  style={{
                    padding: "6px 8px",
                    borderBottom: `1px solid ${RULE}`,
                    textAlign: "left",
                    verticalAlign: "middle",
                    fontWeight: 600,
                    overflowWrap: "anywhere",
                  }}
                >
                  {row.referrer}
                </th>
                {row.cells.map((cell) => (
                  <Cell key={cell.destination} cell={cell} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Narrow layout: a compact, expandable list grouped by referrer. Collapsed by default so the panel
          fits a phone screen; the summary still states whether a referrer has evidence or not. */}
      <div className="md:hidden">
        {!available ? (
          <div>
            <p style={{ margin: "0 0 6px", fontSize: "var(--admin-fs-table, 12px)", lineHeight: 1.6 }}>
              All{" "}
              {REFERRAL_PROPERTIES.length * (REFERRAL_PROPERTIES.length - 1)} off-diagonal pairs are{" "}
              <strong>—</strong>: no evidence, not zero.
            </p>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {REFERRAL_PROPERTIES.map((referrer) => (
                <li key={referrer} style={{ borderTop: `1px solid ${RULE}`, padding: "5px 0", fontSize: "var(--admin-fs-body, 13px)" }}>
                  <strong>{referrer}</strong>{" "}
                  <span style={{ color: MUTED, fontWeight: 400 }}>· self</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          matrix.rows.map((row) => {
            const evidence = row.cells.filter(
              (cell) => !cell.diagonal && formatReferralCell({ count: cell.count, sources: cell.sources }) !== "—",
            );
            const empty = row.cells.filter((cell) => !cell.diagonal && !evidence.includes(cell));
            return (
              <details
                key={row.referrer}
                open={row.referrer === "paystage.xyz"}
                style={{ borderTop: `1px solid ${RULE}`, padding: "6px 0" }}
              >
                <summary style={{ cursor: "pointer", padding: "2px 0", lineHeight: 1.6 }}>
                  <strong>{row.referrer}</strong>{" "}
                  <span style={{ color: MUTED, fontWeight: 400, verticalAlign: "middle" }}>· self</span>{" "}
                  <span style={{ color: MUTED, fontSize: "var(--admin-fs-table, 12px)" }}>
                    ·{" "}
                    {evidence.length > 0
                      ? `${evidence.length} ${evidence.length === 1 ? "evidence" : "evidence"}`
                      : empty.length === 0
                        ? "no other properties"
                        : "—"}
                  </span>
                  {evidence.length === 0 && empty.length > 0 ? <span className="sr-only"> no evidence</span> : null}
                </summary>
                <ul style={{ listStyle: "none", margin: "6px 0 0", padding: 0 }}>
                  {evidence.map((cell) => (
                    <li key={cell.destination} style={{ fontSize: "var(--admin-fs-table, 12px)", lineHeight: 1.6, padding: "1px 0 1px 14px", textIndent: -14 }}>
                      → {cell.destination}:{" "}
                      <span style={{ color: TEXT }}>
                        {formatReferralCell({ count: cell.count, sources: cell.sources })}
                      </span>
                    </li>
                  ))}
                  {empty.length > 0 ? (
                    <li style={{ paddingLeft: 14, textIndent: -14, fontSize: "var(--admin-fs-table, 12px)", lineHeight: 1.6, color: MUTED, overflowWrap: "anywhere" }}>
                      → no evidence (<span aria-hidden="true">—</span>
                      <span className="sr-only">an em dash</span>) for {empty.map((cell) => cell.destination).join(", ")}
                    </li>
                  ) : null}
                </ul>
              </details>
            );
          })
        )}
      </div>
    </section>
  );
}

function Cell({ cell }: { cell: ReferralCellView }) {
  const text = formatReferralCell({ diagonal: cell.diagonal, count: cell.count, sources: cell.sources });
  const label = cell.diagonal
    ? "self"
    : cell.count === null || cell.count <= 0
      ? "no evidence"
      : `${cell.count} records, ${sourceLabel(cell.sources)}`;

  return (
    <td
      aria-label={`${cell.referrer} to ${cell.destination}: ${label}`}
      style={{
        padding: "6px 5px",
        borderBottom: `1px solid ${RULE}`,
        borderLeft: `1px solid ${RULE}`,
        textAlign: "center",
        verticalAlign: "middle",
        lineHeight: 1.4,
        fontSize: "10.5px",
        overflowWrap: "anywhere",
        color: text === "—" || text === "self" ? MUTED : TEXT,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <span aria-hidden="true">{text}</span>
    </td>
  );
}

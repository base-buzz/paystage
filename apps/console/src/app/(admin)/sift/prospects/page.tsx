import type { Metadata } from "next";

import "../../../landing.css";
import {
  ALL_DEMAND_IS_PROXY,
  TARGETS,
  TARGET_SNAPSHOT,
  categoryCounts,
  groupByCategory,
  reviewedTargets,
  type Target,
} from "@/lib/sift-targets";

/**
 * The researched prospects: public sources that hold valuable data and publish no API (#662).
 *
 * **A different population from Sellers.** Sellers is the market — 2,361 payees, measured demand. These are 106 *targets*: the businesses
 * behind property-tax, court-record, company-registry and unclaimed-property data, ranked by documented agent demand, most with no seller
 * at all. The rename is deliberate: calling both "prospects" made a target look like a customer.
 *
 * Every demand figure here is a **domain-level proxy**, labelled on the row and again above the table, because the ranking cannot be ordered
 * by real hits until #696 fills `events.demand_host`. A list that hides that is a list nobody can trust.
 */
export const metadata: Metadata = {
  title: "Prospects",
  robots: { index: false, follow: false },
};

function easeLabel(ease: string): string {
  if (ease === "E") return "easy";
  if (ease === "M") return "medium";
  if (ease === "H") return "hard";
  return ease;
}

function TargetRow({ target }: { target: Target }) {
  return (
    <tr data-target={target.host}>
      <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", verticalAlign: "top" }}>
        <span className="badge">{target.rank}</span>
      </td>
      <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", verticalAlign: "top" }}>
        <strong>{target.name}</strong>
        <div style={{ fontSize: 12, color: "var(--muted)" }}>{target.host}</div>
      </td>
      <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", verticalAlign: "top", fontSize: 13 }}>
        {target.dataset}
      </td>
      <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", verticalAlign: "top", fontSize: 13 }}>
        {easeLabel(target.ease)}
      </td>
      <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", verticalAlign: "top", fontSize: 13 }}>
        {target.demand.hits}
        <div style={{ fontSize: 11, color: "var(--muted)" }}>{target.demand.proxy}</div>
      </td>
      <td style={{ padding: "8px 10px", borderBottom: "1px solid var(--border)", verticalAlign: "top", fontSize: 13 }}>
        {target.review?.verdict ? (
          <>
            <span className="badge">{target.review.verdict}</span>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{target.review.reason}</div>
          </>
        ) : (
          <span style={{ fontSize: 11, color: "var(--muted)" }}>unreviewed</span>
        )}
      </td>
    </tr>
  );
}

export default function ProspectsPage() {
  const groups = groupByCategory();
  const counts = categoryCounts();
  const reviewed = reviewedTargets();

  return (
    <main className="lp-wide">
      <div className="lp-wide-head">
        <p className="lp-note" style={{ marginBottom: 4 }}>
          Sift · private dashboard
        </p>
        <h1>Prospects</h1>
        <p className="lp-lead">
          {TARGETS.length} public sources that hold valuable data and publish no API, ranked by documented agent demand. These are{" "}
          <strong>targets, not customers</strong> — most have no seller at all. The market view lives under{" "}
          <a href="/sift/sellers">Sellers</a>.
        </p>
        <p className="lp-note">
          {counts.map((c) => `${c.category} ${c.count}`).join(" · ")} · snapshot {TARGET_SNAPSHOT.generatedOn} from{" "}
          {TARGET_SNAPSHOT.sourceRow}
        </p>
        <p className="lp-note">
          <strong>Every demand figure is a domain-level proxy</strong>
          {ALL_DEMAND_IS_PROXY ? " (labelled on each row)" : ""} — a paying-wrapper count for the domain, not a request log for the dataset.
          The ranking cannot be ordered by real hits until #696 fills <code>events.demand_host</code>.
        </p>
      </div>

      {reviewed.length > 0 && (
        <section className="panel" style={{ padding: 16, marginBottom: 20 }}>
          <h2 className="panel-title">The ten that were read, not just scanned</h2>
          <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
            {reviewed.map((t) => (
              <li key={t.host}>
                <strong>
                  #{t.rank} {t.name}
                </strong>{" "}
                <span className="badge">{t.review.verdict}</span>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{t.review.reason}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {groups.map((group) => (
        <section key={group.category} style={{ marginBottom: 28 }}>
          <h2 className="panel-title" style={{ textTransform: "capitalize" }}>
            {group.category} <span className="badge">{group.targets.length}</span>
          </h2>
          <div className="panel" style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--muted)", fontSize: 11, textTransform: "uppercase" }}>
                  <th style={{ padding: "8px 10px" }}>#</th>
                  <th style={{ padding: "8px 10px" }}>Source</th>
                  <th style={{ padding: "8px 10px" }}>Dataset</th>
                  <th style={{ padding: "8px 10px" }}>Ease</th>
                  <th style={{ padding: "8px 10px" }}>Demand (proxy)</th>
                  <th style={{ padding: "8px 10px" }}>Verdict</th>
                </tr>
              </thead>
              <tbody>
                {group.targets.map((t) => (
                  <TargetRow key={t.host} target={t} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </main>
  );
}

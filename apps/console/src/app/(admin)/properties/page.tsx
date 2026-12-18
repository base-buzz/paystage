import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import {
  COST_NOTE,
  FIRST_DATE_NOTE,
  LOOP_NO_ITEM_ROWS,
  LOOP_NOT_CONFIGURED,
  PROPERTIES,
  PROPERTY_NOT_REPORTED,
  countBasisNote,
  readLoopClosedRows,
  type LoopClosedRows,
  type PropertyFact,
} from "@/lib/properties-query";

/**
 * `/properties` — the seven domains, one row each, judged by their own success sentence.
 *
 * The page is a table and two notes, because the product decision is already made: no pagination, no sort controls, no rank column. Four
 * columns are static facts written down once in `lib/properties-query.ts`; two are measurements, and the page has to be as useful when it
 * cannot measure as when it can. A `0` is never printed for an unread value — the cell says `—` and the caption under it names the reason.
 *
 * The first-date column is deliberately blank on every row today. Seven blanks, and one property whose sentence is about money, is the
 * state worth seeing at a glance; an estimated date would hide it.
 */
export const metadata: Metadata = {
  title: "Properties",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

function ClosedRowsCell({ loop, property }: { loop: LoopClosedRows; property: PropertyFact }) {
  if (loop.state === "measured") {
    const measured = loop.closed[property.domain];
    return (
      <div data-property-closed={property.domain} data-property-basis={measured?.basis ?? "absent"}>
        {measured ? (
          measured.count
        ) : (
          <>
            <span aria-hidden="true">—</span>
            <span className="visually-hidden">not measured</span>
          </>
        )}
        {/* The sentence follows the basis the loop reported: an exact count is never captioned as a proxy. */}
        <div className="admin-cell-sub">
          {measured ? countBasisNote(measured.basis) : PROPERTY_NOT_REPORTED}
        </div>
      </div>
    );
  }
  return (
    <div data-property-closed={property.domain} data-loop-state={loop.state}>
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">not measured</span>
      <div className="admin-cell-sub">
        {loop.state === "no_item_rows" ? LOOP_NO_ITEM_ROWS : LOOP_NOT_CONFIGURED}
      </div>
    </div>
  );
}

export default async function PropertiesPage() {
  const loop = await readLoopClosedRows();

  return (
    <main>
      <h1 className="admin-title">
        Properties <span className="admin-title-note">{PROPERTIES.length} domains</span>
      </h1>
      <p className="admin-lead">
        One row per property, with the sentence that would make it a success — the objective itself, not a summary of it.{" "}
        <Link href="/dashboard?tab=properties">Key numbers for every property</Link> live on the dashboard&apos;s
        Properties tab.
      </p>
      <p className="admin-meta">
        State, sentence and first date are product facts, written once in the admin&apos;s query module. The last two columns are
        measurements, and a value that has not been read says so instead of reading as zero.
      </p>

      <section className="admin-card" style={{ overflowX: "auto" }}>
        <h2 className="visually-hidden">The properties table</h2>
        <p className="visually-hidden">{PROPERTIES.length} domains · success sentence, first date, revenue, rows closed and cost</p>
        <table className="admin-table">
          <caption className="visually-hidden">
            The seven PayStage properties, their state, success sentence, first date, revenue flag, rows closed in the last 30 days, and
            cost
          </caption>
          <thead>
            <tr>
              <th scope="col">Property</th>
              <th scope="col">State</th>
              <th scope="col">Success sentence</th>
              <th scope="col">First date</th>
              <th scope="col">Revenue</th>
              <th scope="col">Rows closed (30d)</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {/* Each row's id is the anchor `/plan` links to, so a cross-page link lands on the property it names. */}
            {PROPERTIES.map((property) => (
              <tr key={property.domain} id={property.domain} data-property={property.domain}>
                <td data-label="Property">
                  <strong>{property.domain}</strong>
                </td>
                <td data-label="State">{property.state}</td>
                <td data-label="Success sentence" style={{ maxWidth: "42ch" }}>{property.successSentence}</td>
                {/* A blank cell is the honest value: no date is invented for a sentence that has never come true. */}
                <td data-label="First date" data-property-first-date={property.domain}>{property.firstDate ?? ""}</td>
                <td data-label="Revenue">{property.revenue ? "yes" : "no"}</td>
                <td data-label="Rows closed (30d)">
                  <ClosedRowsCell loop={loop} property={property} />
                </td>
                <td data-label="Cost">
                  <span aria-hidden="true">—</span>
                  <span className="visually-hidden">not measured</span>
                  <div className="admin-cell-sub">{COST_NOTE}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)" }}>
        {FIRST_DATE_NOTE}
      </p>
    </main>
  );
}

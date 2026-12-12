import type { Metadata } from "next";

import "../../landing.css";
import {
  COST_NOTE,
  PROPERTY_ARTEFACT,
  readLoopClosedRows,
  type LoopClosedRows,
  type PropertyFactValue,
  type PropertyRecord,
} from "@/lib/properties-query";

/**
 * `/properties` — the seven domains, one row each, showing the four editorial facts from the committed artefact.
 *
 * The facts (state, the success sentence, the first date, the revenue flag) are generated from the property record by
 * `apps/console/scripts/emit-properties.mjs` into `lib/properties.generated.json`; none of them is typed into this file. Each
 * cell prints the source file and field the artefact carried, so a reader can trace a sentence back to the record that owns it.
 *
 * A fact the record does not carry renders `missing` and names the fact — never a blank cell and never an invented value. First
 * date is that case for all seven properties today, and it is the state worth seeing: a sentence that has never come true is the
 * only thing that distinguishes a plan from a claim.
 *
 * The last two columns are measurements. Rows closed (30d) reads the loop API and prints `—` with the reason when it cannot
 * measure; cost is `not measured yet` for every property.
 */
export const metadata: Metadata = {
  title: "Properties",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * One editorial fact, or `missing` and its name. A value that is `null`, absent or empty is the missing branch: the page must not
 * render a blank cell, because a blank reads as a measured zero or an omission rather than as "the record does not say".
 */
export function FactCell<T>({ fact, name }: { fact: PropertyFactValue<T>; name: string }) {
  const absent =
    fact.missing === true ||
    fact.value === null ||
    fact.value === undefined ||
    (typeof fact.value === "string" && fact.value.trim() === "");
  if (absent) {
    return (
      <div data-property-missing={name}>
        <strong>missing</strong>
        <div className="admin-cell-sub">{name} is not in the record</div>
      </div>
    );
  }
  return (
    <div data-property-fact={name}>
      {name === "revenue" ? (fact.value ? "yes" : "no") : String(fact.value)}
      <div className="admin-cell-sub">
        <code>{fact.source}</code>
      </div>
    </div>
  );
}

function ClosedRowsCell({ loop, domain }: { loop: LoopClosedRows; domain: string }) {
  if (loop.state === "measured") {
    const count = loop.closed[domain];
    return (
      <div data-property-closed={domain}>
        {typeof count === "number" ? (
          count
        ) : (
          <>
            <span aria-hidden="true">—</span>
            <span className="visually-hidden">not measured</span>
          </>
        )}
        {/* The API's basis sentence, verbatim: "a proxy until …" is the column's honesty, not a footnote. */}
        <div className="admin-cell-sub">{loop.caption}</div>
      </div>
    );
  }
  return (
    <div data-property-closed={domain} data-loop-state={loop.state}>
      <span aria-hidden="true">—</span>
      <span className="visually-hidden">not measured</span>
      <div className="admin-cell-sub">
        {loop.state === "no_item_rows" ? "the loop API reports hourly totals, not item rows" : "loop API not configured"}
      </div>
    </div>
  );
}

/**
 * The table, exported so a test can render it with a tampered fact set and prove a missing sentence becomes `missing` rather
 * than a blank or a stand-in. The page below only supplies the artefact and the measured column.
 */
export function PropertiesTable({
  properties,
  loop,
}: {
  properties: readonly PropertyRecord[];
  loop: LoopClosedRows;
}) {
  return (
    <section className="admin-card" style={{ overflowX: "auto" }}>
      <table className="admin-table">
        <caption className="visually-hidden">
          The {properties.length} PayStage properties, their state, success sentence, first date, revenue flag, rows closed in
          the last 30 days, and cost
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
          {properties.map((property) => (
            <tr key={property.domain} id={property.domain} data-property={property.domain}>
              <td>
                <strong>{property.domain}</strong>
                <div className="admin-cell-sub">
                  <code>{property.recordFile}</code>
                </div>
              </td>
              <td>
                <FactCell fact={property.state} name="state" />
              </td>
              <td style={{ maxWidth: "42ch" }}>
                <FactCell fact={property.successSentence} name="success sentence" />
              </td>
              <td>
                <FactCell fact={property.firstDate} name="first date" />
              </td>
              <td>
                <FactCell fact={property.revenue} name="revenue" />
              </td>
              <td>
                <ClosedRowsCell loop={loop} domain={property.domain} />
              </td>
              <td>
                <span aria-hidden="true">—</span>
                <span className="visually-hidden">not measured</span>
                <div className="admin-cell-sub">{COST_NOTE}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default async function PropertiesPage() {
  const loop = await readLoopClosedRows();
  const { counts, generatedFrom, properties, readOn } = PROPERTY_ARTEFACT;
  const missing = counts.missingFacts;

  return (
    <main>
      <h1 className="admin-title">
        Properties <span className="admin-title-note">{properties.length} domains</span>
      </h1>
      <p className="admin-lead">
        One row per property, with the sentence that would make it a success — the objective itself, not a summary of it.
      </p>
      <p className="admin-meta" data-property-artefact="properties.generated.json">
        State, sentence, first date and revenue come from the generated artefact, emitted from {generatedFrom.records} by{" "}
        <code>apps/console/scripts/emit-properties.mjs</code> and read {readOn ?? "undated"}. Each cell names the file and field it
        came from. {missing} fact{missing === 1 ? "" : "s"} {missing === 1 ? "is" : "are"} missing in the record and say so in the
        table; nothing is typed into this page.
      </p>

      <PropertiesTable loop={loop} properties={properties} />

      <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)" }}>
        First date is the date each success sentence first came true. No record carries one today, so the cell says{" "}
        <strong>missing</strong> and names it — the plan and the 2026-12-12 review both keep that cell blank rather than estimated.
      </p>
    </main>
  );
}

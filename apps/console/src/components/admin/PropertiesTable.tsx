import type { LoopClosedRows, PropertyFactValue, PropertyRecord } from "@/lib/properties-query";

/**
 * The `/properties` table, rendered from the generated artefact.
 *
 * Extracted from the page module so a test can render the table with a tampered fact set and prove a missing sentence becomes
 * `missing` rather than a blank or a stand-in. Every editorial cell prints the source file and field the artefact carried.
 */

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
      {name === "revenue flag" ? (fact.value ? "yes" : "no") : String(fact.value)}
      <div className="admin-cell-sub">
        <code>{fact.source}</code>
      </div>
    </div>
  );
}

export function ClosedRowsCell({ loop, domain }: { loop: LoopClosedRows; domain: string }) {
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

export function PropertiesTable({
  properties,
  loop,
  costNote,
}: {
  properties: readonly PropertyRecord[];
  loop: LoopClosedRows;
  costNote: string;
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
            <th scope="col">Revenue flag</th>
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
                <FactCell fact={property.revenue} name="revenue flag" />
              </td>
              <td>
                <ClosedRowsCell loop={loop} domain={property.domain} />
              </td>
              <td>
                <span aria-hidden="true">—</span>
                <span className="visually-hidden">not measured</span>
                <div className="admin-cell-sub">{costNote}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

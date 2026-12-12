import type { Metadata } from "next";

import "../../landing.css";
import { PropertiesTable } from "@/components/admin/PropertiesTable";
import { COST_NOTE, PROPERTY_ARTEFACT, readLoopClosedRows } from "@/lib/properties-query";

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
        State, sentence, first date and the revenue flag come from the generated artefact, emitted from {generatedFrom.records} by{" "}
        <code>apps/console/scripts/emit-properties.mjs</code> and read {readOn ?? "undated"}. Each cell names the file and field it
        came from. {missing} fact{missing === 1 ? "" : "s"} {missing === 1 ? "is" : "are"} missing in the record and say so in the
        table; nothing is typed into this page.
      </p>

      <PropertiesTable loop={loop} properties={properties} costNote={COST_NOTE} />

      <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)" }}>
        First date is the date each success sentence first came true. No record carries one today, so the cell says{" "}
        <strong>missing</strong> and names it — the plan and the 2026-12-12 review both keep that cell blank rather than estimated.
      </p>
    </main>
  );
}

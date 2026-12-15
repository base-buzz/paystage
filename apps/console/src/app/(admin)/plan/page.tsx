import type { Metadata } from "next";
import Link from "next/link";

import "../../landing.css";
import { getDocument, type DocumentResult } from "@/lib/documents-query";
import {
  PILLARS,
  PLAN_DOCUMENT_SLUG,
  PLAN_PROPERTIES,
  checkPropertyDrift,
  proseAfterPropertyTable,
} from "@/lib/master-plan";

/**
 * `/plan` — the master plan as a page in admin, so the plan and the properties can never disagree silently.
 *
 * Three things, in the operator's order: the three pillars, the seven-property table, and the plan's prose below the table. The first two
 * are rendered from the typed constant in `lib/master-plan.ts` (verbatim from `docs/plan/MASTER-PLAN.md`), so the admin cannot paraphrase
 * the plan; the prose is fetched from the document store through the loop API and rendered as `<pre>`, the same honest choice as
 * `/documents` — the stored text is the artefact, not a markdown pass over it.
 *
 * **When `LOOP_API_URL` is unset the page still renders both tables.** It shows a caption saying the prose is not loaded and why. It never
 * throws, never renders an empty page, and never substitutes invented text for the prose.
 *
 * The banner at the top is the #737 guard: the plan says seven properties, `/properties` renders its own seven rows, and this page compares
 * the two counts on every render. If they ever differ, both numbers are printed in red.
 */
export const metadata: Metadata = {
  title: "Plan",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** A caption for the prose's state: loaded, or not loaded and the one fact that explains it. */
function proseState(plan: DocumentResult): { loaded: boolean; caption: string } {
  if (plan.state === "found") {
    return {
      loaded: true,
      caption: `Loaded from the document store: ${PLAN_DOCUMENT_SLUG}. Rendered as stored, without a markdown pass.`,
    };
  }
  if (plan.state === "not_configured") {
    return {
      loaded: false,
      caption:
        "The prose is not loaded: LOOP_API_URL and LOOP_API_TOKEN are not set on this deployment. The two tables above come from the typed constant in lib/master-plan.ts, not from an empty read.",
    };
  }
  if (plan.state === "not_found") {
    return {
      loaded: false,
      caption: `The prose is not loaded: the document store has no ${PLAN_DOCUMENT_SLUG}. The two tables above come from the typed constant in lib/master-plan.ts.`,
    };
  }
  return {
    loaded: false,
    caption: `The prose is not loaded: ${plan.reason}. The two tables above come from the typed constant in lib/master-plan.ts.`,
  };
}

export default async function PlanPage() {
  const [plan, drift] = [await getDocument(PLAN_DOCUMENT_SLUG), checkPropertyDrift()];

  const prose = plan.state === "found" ? proseAfterPropertyTable(plan.document.body) : "";
  const caption = proseState(plan);

  return (
    <main>
      <h1 className="admin-title">
        The master plan <span className="admin-title-note">{PILLARS.length} pillars · {PLAN_PROPERTIES.length} properties</span>
      </h1>
      <p className="admin-lead">
        The plan and the properties on one page, copied verbatim from the plan so a sentence here cannot disagree with the plan or with
        /properties without the page saying so.
      </p>

      {/* The drift banner is first because a contradiction outranks the plan it is about. */}
      <p
        className="admin-meta"
        data-plan-drift={drift.agrees ? "agrees" : "drift"}
        role={drift.agrees ? undefined : "alert"}
        style={drift.agrees ? undefined : { color: "#b00020", fontWeight: 600 }}
      >
        {drift.line}
      </p>

      <h2 className="admin-section">The three pillars</h2>
      <section className="admin-card" style={{ overflowX: "auto" }}>
        <h2 className="visually-hidden">The three pillars table</h2>
        <p className="visually-hidden">{PILLARS.length} pillars · each with one number and the plan file that owns it</p>
        <table className="admin-table">
          <caption className="visually-hidden">
            The master plan&apos;s three pillars: what each one is, its one number, and the plan file that owns it
          </caption>
          <thead>
            <tr>
              <th scope="col">Pillar</th>
              <th scope="col">What it is</th>
              <th scope="col">The one number</th>
              <th scope="col">The plan file</th>
            </tr>
          </thead>
          <tbody>
            {PILLARS.map((pillar) => (
              <tr key={pillar.name} data-pillar={pillar.name}>
                <td data-label="Pillar">
                  <strong>{pillar.name}</strong>
                </td>
                <td data-label="What it is" style={{ maxWidth: "48ch" }}>{pillar.whatItIs}</td>
                <td data-label="The one number">{pillar.oneNumber}</td>
                <td data-label="The plan file">
                  <code>{pillar.planFile}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <h2 className="admin-section">The properties</h2>
      <section className="admin-card" style={{ overflowX: "auto" }}>
        <h2 className="visually-hidden">The properties table</h2>
        <p className="visually-hidden">{PLAN_PROPERTIES.length} properties · state, audience and one job each</p>
        <table className="admin-table">
          <caption className="visually-hidden">
            The master plan&apos;s seven properties, their state, audience and one job
          </caption>
          <thead>
            <tr>
              <th scope="col">Property</th>
              <th scope="col">State</th>
              <th scope="col">Audience</th>
              <th scope="col">Its one job</th>
            </tr>
          </thead>
          <tbody>
            {PLAN_PROPERTIES.map((property) => (
              <tr key={property.domain} data-property={property.domain}>
                <td data-label="Property">
                  {/* The row anchor is real: `/properties` gives each <tr> its domain as its id. */}
                  <Link href={`/properties#${property.domain}`}>
                    <strong>{property.domain}</strong>
                  </Link>
                </td>
                <td data-label="State">{property.state}</td>
                <td data-label="Audience">{property.audience}</td>
                <td data-label="Its one job" style={{ maxWidth: "42ch" }}>{property.oneJob}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <h2 className="admin-section">The plan below the table</h2>
      <p className="admin-meta" data-plan-prose={caption.loaded ? "loaded" : "not-loaded"}>
        {caption.caption}
      </p>
      {caption.loaded && (
        <section className="admin-card" style={{ marginTop: "var(--admin-gap-3)", overflow: "hidden" }}>
          <h2 className="visually-hidden">The plan prose</h2>
          <p className="visually-hidden">The narrative below the property table, copied from the stored plan</p>
          {prose ? (
            <pre className="admin-doc-body" data-document-body={PLAN_DOCUMENT_SLUG}>
              {prose}
            </pre>
          ) : (
            <p className="admin-card-pad admin-meta" style={{ marginBottom: 0 }}>
              The document store returned the plan but no prose below its property table; the tables above are the typed constant, and no
              prose is invented to fill the gap.
            </p>
          )}
        </section>
      )}
    </main>
  );
}

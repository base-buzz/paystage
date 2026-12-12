/**
 * Derive the four editorial facts on `/properties` from the ops property records, not from a hand-kept list.
 *
 * The record is `docs/plan/properties/<domain>.md` (audience, one success sentence, what it must never be, its plan, its rows) and
 * `docs/plan/MASTER-PLAN.md` is the index that must agree with it — the division of authority written down in
 * `bin/check-properties.mjs` on 2026-12-03: **a property that is not on a page with a success sentence does not exist.**
 *
 * This module reads those files (they live in the ops tree, read-only) and returns the four facts the admin renders:
 *
 *   1. `state` — the plan's property-table state cell, narrowed to the four honest values `property-value.md` §5 names:
 *      `live`, `live-but-promise-broken`, `registered-no-site`, `planned`;
 *   2. `successSentence` — the record's `success looks like` row, verbatim: the objective, never a summary of it;
 *   3. `firstDate` — the date the sentence first came true. **No file records one today**, so the value is `null` and the
 *      caller renders `missing` and names it. `property-value.md` §5.3 and the 2026-12-12 review both say the cell stays
 *      blank rather than estimated; this module never invents a date;
 *   4. `revenue` — the boolean the review §1 defines: **true only for `mint402.xyz`**, read from that sentence rather than
 *      curated per property.
 *
 * Every fact carries the source file and field it came from, so the artefact can be traced back to the record that owns it.
 * The records are not in the public repo; `scripts/fixtures/properties-records.json` is the verbatim CI copy, and
 * `emit-properties.mjs --from-ops <root>` is the only writer of it.
 *
 *   node apps/console/scripts/emit-properties.mjs --from-ops /work/ops   # refresh the fixture from the record
 *   node apps/console/scripts/emit-properties.mjs                        # fixture → generated artefact
 *   node apps/console/scripts/emit-properties.mjs --check                # exit 1 when the artefact is stale
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Where the record lives when the ops tree is mounted. Overridable for a scratch tree in tests. */
export const DEFAULT_OPS_ROOT = process.env.PROPERTY_DOCS_ROOT || "/work/ops";

/** The four values `property-value.md` §5 names, in its order. */
export const PROPERTY_STATES = ["live", "live-but-promise-broken", "registered-no-site", "planned"];

const stripMarkdown = (value) =>
  String(value ?? "")
    .replace(/\*\*/g, "")
    .replace(/~~/g, "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();

const frontmatter = (page) => {
  const body = /^---\n([\s\S]*?)\n---\n/.exec(page)?.[1] ?? "";
  return (key) => (new RegExp(`^${key}:\\s*(.+)$`, "m").exec(body)?.[1] ?? "").trim();
};

/**
 * The plan's property table row: | [`domain`](properties/slug.md) | **state** | audience | its one job |
 * The state cell is returned verbatim so the artefact can say which words were narrowed.
 */
function masterPlanTable(plan) {
  const rows = new Map();
  for (const line of plan.split("\n")) {
    const m = /^\|\s*\[`([^`]+)`\]\(properties\/([^)]+)\)\s*\|\s*([^|]*)\|/.exec(line);
    if (m) rows.set(m[1].toLowerCase(), { file: `${m[2].endsWith(".md") ? m[2] : `${m[2]}.md`}`, stateCell: m[3].trim() });
  }
  return rows;
}

/** Map the plan's prose state cell onto the four values §5 of `property-value.md` allows. */
export function canonicalState(stateCell) {
  const text = stripMarkdown(stateCell).toLowerCase();
  if (!text) return null;
  if (/routes not deployed|promise broken/.test(text)) return "live-but-promise-broken";
  if (/registered|no site/.test(text)) return "registered-no-site";
  if (/planned|not bought/.test(text)) return "planned";
  if (/^live\b/.test(text)) return "live";
  return null;
}

/** The order the plan's own §1 table uses, so the page is not a second opinion on importance. */
function planOrder(propertyValue) {
  const order = [];
  for (const line of propertyValue.split("\n")) {
    const m = /^\|\s*\*\*`([^`]+)`\*\*(?:[^|]*)\|/.exec(line);
    if (m && !order.includes(m[1].toLowerCase())) order.push(m[1].toLowerCase());
  }
  return order;
}

/** The one revenue property, read from the review's own sentence: "true only for `mint402`". */
function revenueProperty(review) {
  const m = /true only for\s+`([^`]+)`/i.exec(review);
  return m ? m[1].trim().toLowerCase() : null;
}

/**
 * Read the ops tree into the fixture shape. This is the only function that touches the record; `deriveProperties` is pure so a
 * test can hand it a tampered document.
 */
export function readOpsRecords(root = DEFAULT_OPS_ROOT) {
  const recordsDir = join(root, "docs/plan/properties");
  const plan = readFileSync(join(root, "docs/plan/MASTER-PLAN.md"), "utf8");
  const propertyValue = readFileSync(join(root, "docs/plan/property-value.md"), "utf8");
  const review = readFileSync(join(root, "docs/state/property-value-review.md"), "utf8");
  const table = masterPlanTable(plan);

  const files = readdirSync(recordsDir)
    .filter((file) => file.endsWith(".md"))
    .sort();

  const records = [];
  for (const file of files) {
    const page = readFileSync(join(recordsDir, file), "utf8");
    const declared = frontmatter(page);
    const domain = declared("domain").toLowerCase();
    if (!domain) continue;
    const indexRow = table.get(domain);
    const success = /^\|\s*\*\*success looks like\*\*\s*\|\s*(.+?)\s*\|$/m.exec(page)?.[1] ?? null;
    const firstDate = declared("first-date") || declared("first_date") || null;
    records.push({
      domain,
      recordFile: `docs/plan/properties/${file}`,
      recordState: declared("state").toLowerCase() || null,
      masterPlanState: indexRow?.stateCell ?? null,
      successSentence: success === null ? null : stripMarkdown(success),
      firstDate,
    });
  }

  const order = planOrder(propertyValue);
  records.sort((a, b) => {
    const ai = order.indexOf(a.domain);
    const bi = order.indexOf(b.domain);
    return (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi) || a.domain.localeCompare(b.domain);
  });

  const readOn = /^\*\*(\d{4}-\d{2}-\d{2})/m.exec(review)?.[1] ?? null;

  return {
    note:
      "Verbatim excerpts of the four editorial facts on /properties, read from the ops property records (read-only). " +
      "The records themselves are not in the public repo; this fixture is the CI copy, refreshed only by " +
      "`node apps/console/scripts/emit-properties.mjs --from-ops /work/ops`.",
    readOn,
    sources: {
      records: "docs/plan/properties/<domain>.md",
      index: "docs/plan/MASTER-PLAN.md · properties table",
      stateVocabulary: "docs/plan/property-value.md §5.1",
      successSentence: "docs/plan/properties/<domain>.md · success looks like",
      firstDate: "docs/plan/property-value.md §5.3",
      revenue: "docs/state/property-value-review.md §1",
    },
    revenueOnlyProperty: revenueProperty(review),
    properties: records,
  };
}

/**
 * Pure derivation: fixture document → the artefact the console imports.
 *
 * A fact that is absent is written as `{ value: null, missing: true, name }` — never as an empty string and never as an
 * invented value. The page renders `missing` and the fact's name for exactly these entries.
 */
export function deriveProperties(document) {
  const income = String(document?.sources?.revenue ?? "").toLowerCase();
  const revenueDomain = document?.revenueOnlyProperty ? String(document.revenueOnlyProperty).toLowerCase() : null;
  const records = Array.isArray(document?.properties) ? document.properties : [];

  const properties = records.map((record) => {
    const domain = String(record.domain ?? "").toLowerCase();
    const recordFile = record.recordFile ?? document?.sources?.records ?? "";
    const state = canonicalState(record.masterPlanState ?? record.recordState ?? "");
    const sentence = typeof record.successSentence === "string" && record.successSentence.trim() ? record.successSentence : null;

    const facts = {
      state: state
        ? {
            value: state,
            source: `docs/plan/MASTER-PLAN.md · properties table · state cell “${stripMarkdown(record.masterPlanState ?? "")}”`,
          }
        : {
            value: null,
            missing: true,
            name: "state",
            source: `${recordFile} · state (no value in the plan's four honest values)`,
          },
      successSentence: sentence
        ? {
            value: sentence,
            source: `${recordFile} · success looks like`,
          }
        : {
            value: null,
            missing: true,
            name: "success sentence",
            source: `${recordFile} · success looks like (absent)`,
          },
      firstDate:
        typeof record.firstDate === "string" && record.firstDate.trim()
          ? { value: record.firstDate.trim(), source: `${recordFile} · first-date` }
          : {
              value: null,
              missing: true,
              name: "first date",
              source: "docs/plan/property-value.md §5.3 · no file records the date the sentence first came true",
            },
      revenue: {
        // The review names the property by its short alias (`mint402`), so a domain's first label counts as the same property.
        value: Boolean(revenueDomain && (domain === revenueDomain || domain.split(".")[0] === revenueDomain)),
        source: `${income || "docs/state/property-value-review.md §1"} · true only for ${revenueDomain ?? "no property"}`,
      },
    };

    return { domain, recordFile, ...facts };
  });

  const missingFacts = properties.reduce(
    (total, property) => total + Object.values(property).filter((fact) => fact && typeof fact === "object" && fact.missing).length,
    0,
  );

  return {
    generatedFrom: {
      records: document?.sources?.records ?? "docs/plan/properties/<domain>.md",
      index: document?.sources?.index ?? "docs/plan/MASTER-PLAN.md",
      plan: document?.sources?.stateVocabulary ?? "docs/plan/property-value.md §5",
      review: "docs/state/property-value-review.md §1",
    },
    readOn: document?.readOn ?? null,
    counts: { properties: properties.length, missingFacts },
    properties,
  };
}

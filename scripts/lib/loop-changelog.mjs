/**
 * Derive the loop changelog (#980).
 *
 * One entry per **closed row that carries a closure sha**, joined to the backlog mirror for its title.
 * Nothing here is typed: the ids, timestamps and shas come from the committed store snapshot, and the
 * title comes from the mirror by id. A row id the mirror does not know gets `title: null` and a note —
 * never an invented title.
 *
 * The `~~` markers around a completed row are the mirror's status decoration, not part of its name, so
 * they are stripped. Everything else in the line is kept verbatim.
 */
export const LOOP_CHANGELOG_SCHEMA = "paystage-loop-changelog/v1";

/** `/^<id>. <title>` blocks, the shape of every row heading in docs/backlog.md. */
const ROW_HEADING = /^(\d+)\.\s+(.*)$/;

/** Row titles as the mirror states them, keyed by id string (the heading's number). */
export function parseBacklogTitles(markdown) {
  const titles = new Map();
  for (const line of String(markdown).split("\n")) {
    const match = ROW_HEADING.exec(line);
    if (!match) continue;
    // The first heading wins if a row heading is duplicated: a duplicate is a mirror defect, and the
    // changelog should stay stable rather than flip between copies.
    if (titles.has(match[1])) continue;
    titles.set(match[1], cleanTitle(match[2]));
  }
  return titles;
}

export function cleanTitle(raw) {
  const title = String(raw).replace(/~~/g, "").replace(/\s+/g, " ").trim();
  return title.length > 0 ? title : null;
}

/** True when the snapshot row is a closure that carries the sha the changelog is about. */
export function isClosedWithSha(row) {
  return Boolean(row && row.state === "closed" && typeof row.sha === "string" && row.sha.length > 0 && row.closed_at);
}

/**
 * @param {{at: string, rows: Record<string, {state?: string, sha?: string|null, closed_at?: string|null}>}} snapshot
 * @param {Map<string, string|null>} titles
 */
export function deriveLoopChangelog(snapshot, titles) {
  if (!snapshot || typeof snapshot.at !== "string") {
    throw new Error("loop-changelog: the snapshot has no `at` timestamp, so the artefact has no provenance");
  }
  if (!snapshot.rows || typeof snapshot.rows !== "object") {
    throw new Error("loop-changelog: the snapshot has no `rows` object");
  }
  const entries = [];
  for (const [id, row] of Object.entries(snapshot.rows)) {
    if (!isClosedWithSha(row)) continue;
    const numericId = Number(id);
    if (!Number.isInteger(numericId)) throw new Error(`loop-changelog: row key ${JSON.stringify(id)} is not an id`);
    const title = titles.get(String(numericId)) ?? null;
    const entry = { id: numericId, title, closedAt: row.closed_at, sha: row.sha };
    if (title === null) {
      entry.titleNote = "no title found for this row id in docs/backlog.md; title left null rather than invented";
    }
    entries.push(entry);
  }
  entries.sort((a, b) => a.id - b.id);
  return {
    schema: LOOP_CHANGELOG_SCHEMA,
    generatedFrom: { snapshot: { path: "loop-snapshot.json", at: snapshot.at } },
    count: entries.length,
    entries,
  };
}

/** JSON with one entry per line: reviewable, and stable enough for a byte comparison. */
export function serialiseLoopChangelog(record) {
  const lines = ["{", `  "schema": ${JSON.stringify(record.schema)},`];
  lines.push(`  "generatedFrom": ${JSON.stringify(record.generatedFrom, null, 2).split("\n").join("\n  ")},`);
  lines.push(`  "count": ${record.count},`);
  lines.push('  "entries": [');
  lines.push(record.entries.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n"));
  lines.push("  ]");
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

/** Shape assertions shared by the generator's `--check` and the console test. Returns the published count. */
export function assertLoopChangelog(record) {
  if (record?.schema !== LOOP_CHANGELOG_SCHEMA) throw new Error(`unexpected schema ${String(record?.schema)}`);
  if (!Array.isArray(record.entries)) throw new Error("entries is not an array");
  if (record.count !== record.entries.length) {
    throw new Error(`count ${String(record.count)} disagrees with entries.length ${record.entries.length}`);
  }
  let previous = -Infinity;
  const seen = new Set();
  for (const entry of record.entries) {
    if (!Number.isInteger(entry.id) || entry.id < 1) throw new Error(`entry has no integer id: ${JSON.stringify(entry)}`);
    if (entry.id <= previous) throw new Error(`entries are not in ascending id order at ${entry.id}`);
    if (seen.has(entry.id)) throw new Error(`duplicate id ${entry.id}`);
    seen.add(entry.id);
    previous = entry.id;
    if (typeof entry.sha !== "string" || entry.sha.length === 0) throw new Error(`entry ${entry.id} has no sha`);
    if (typeof entry.closedAt !== "string" || Number.isNaN(Date.parse(entry.closedAt))) {
      throw new Error(`entry ${entry.id} has no readable closedAt`);
    }
    if (entry.title !== null && (typeof entry.title !== "string" || entry.title.length === 0)) {
      throw new Error(`entry ${entry.id} has an unusable title`);
    }
  }
  return record.count;
}

/**
 * A stored snapshot must be able to prove it is whole — #742 / R91 / R93.
 *
 * R91 found the class: **one** HTTP pager asserted the observatory's own `total`, and every other
 * consumer read a stored file that could not say whether its walk finished. That is how the
 * 2026-12-01 partial read — 4,948 providers recorded against a later 5,073 — became a published
 * number. The rule is the same one the ops tree adopted in `bin/lib/provenance.mjs`: **an assertion
 * belongs with the artefact, not with the process that produced it.**
 *
 * A proven snapshot carries:
 *
 *   { at, sourceTotal, fetched, complete, rows: [...] }
 *
 * `complete` is only ever `fetched === sourceTotal`. It is a derived fact, not a second opinion:
 * **the count outranks the flag**, so a writer cannot emit `complete: true` over a short capture and
 * a reader rejects that shape even if a hand-edited file claims it.
 *
 * The reader is deliberately strict and there is no `allowLegacy` escape hatch in the repo tree:
 * a reader that trusts an unproven file has to change its source to say so, which is reviewable.
 */

import { readFileSync } from "node:fs";

/** The four fields every stored snapshot must carry. `rows` is the payload they describe. */
export const SNAPSHOT_PROOF_FIELDS = Object.freeze(["at", "sourceTotal", "fetched", "complete"]);

/**
 * Thrown when a snapshot cannot prove it is whole. Named so a caller can catch this case without
 * catching a syntax error or a missing file, and carrying the offending field for the message.
 */
export class UnprovenSnapshotError extends Error {
  constructor(message, { path, field, reason } = {}) {
    super(message);
    this.name = "UnprovenSnapshotError";
    this.path = path;
    this.field = field;
    this.reason = reason;
  }
}

const isDate = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/.test(value) &&
  !Number.isNaN(Date.parse(value));

const isCount = (value) => Number.isInteger(value) && value >= 0;

/**
 * Why this object is not a proof, or null when it is.
 *
 * Order is the contract: a missing field is named before a value is judged, and a short count is
 * refused before `complete` is believed.
 */
function proofProblem(data) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return { field: "snapshot", reason: "not a JSON object" };
  }
  for (const field of SNAPSHOT_PROOF_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(data, field)) return { field, reason: "missing" };
  }
  if (!isDate(data.at)) return { field: "at", reason: "date" };
  for (const field of ["sourceTotal", "fetched"]) {
    if (!isCount(data[field])) return { field, reason: "count" };
  }
  if (typeof data.complete !== "boolean") return { field: "complete", reason: "boolean" };
  /** The count outranks the flag — either direction of mismatch is a capture that did not close. */
  if (data.fetched !== data.sourceTotal) return { field: "fetched", reason: "mismatch" };
  if (data.complete !== true) return { field: "complete", reason: "false" };
  return null;
}

const messageFor = (path, data, problem) => {
  switch (problem.reason) {
    case "missing":
      return `${path}: unproven snapshot — missing "${problem.field}"`;
    case "date":
      return `${path}: unproven snapshot — "at" is not a usable date`;
    case "count":
      return `${path}: unproven snapshot — "${problem.field}" is not a non-negative integer`;
    case "boolean":
      return `${path}: unproven snapshot — "complete" is not a boolean`;
    case "mismatch":
      return `${path}: unproven snapshot — fetched ${data.fetched} != sourceTotal ${data.sourceTotal}; the count outranks the complete flag`;
    case "false":
      return `${path}: unproven snapshot — complete is false (fetched ${data.fetched} of ${data.sourceTotal})`;
    default:
      return `${path}: unproven snapshot — not a JSON object`;
  }
};

/**
 * Read a stored snapshot and refuse it unless it proves it is whole.
 *
 * Returns the whole parsed object (not just `rows`): readers of derived artefacts also need the
 * provenance block beside the payload. Throws an {@link UnprovenSnapshotError} naming the missing
 * field, the false flag, or the short count.
 *
 *   readProvenSnapshot("apps/console/src/lib/directory.generated.json")
 */
export function readProvenSnapshot(path) {
  const data = JSON.parse(readFileSync(path, "utf8"));
  const problem = proofProblem(data);
  if (problem) throw new UnprovenSnapshotError(messageFor(path, data, problem), { path, ...problem });
  return data;
}

/**
 * Build the proof fields a writer must store, so forgetting one is a thrown error rather than a
 * snapshot that looks complete and is not.
 *
 * `rows` is the payload the proof describes. It is returned unchanged so a writer can spread the
 * envelope; it is not required to have `fetched` entries, because a capture may account for a
 * population larger than the rows it publishes (a directory records its unanswered rows beside it).
 * The reader checks the envelope; the artefact's own guard checks that the payload closes.
 *
 * `fetched` defaults to `rows.length`. `complete` is derived, never accepted from the caller.
 */
export function withProof({ at, sourceTotal, fetched, rows } = {}) {
  if (!Array.isArray(rows)) throw new TypeError("withProof: `rows` must be an array — the payload the proof describes");
  const counted = fetched ?? rows.length;
  const candidate = { at, sourceTotal, fetched: counted, complete: counted === sourceTotal, rows };
  /**
   * A writer may legitimately store a short capture — it is a real file that must be visible and
   * refused, not one that should fail to be written. So only the *shape* is enforced here; the
   * count-to-flag relationship is derived, and `readProvenSnapshot` is what refuses the result.
   */
  const shape = !isDate(at) ? { field: "at", reason: "date" } : !isCount(sourceTotal) ? { field: "sourceTotal", reason: "count" } : !isCount(counted) ? { field: "fetched", reason: "count" } : null;
  if (shape) {
    const detail = messageFor("snapshot", candidate, shape).replace(/^snapshot: /, "");
    throw new UnprovenSnapshotError(`withProof: ${detail}`, { path: "snapshot", ...shape });
  }
  return { at: candidate.at, sourceTotal: candidate.sourceTotal, fetched: candidate.fetched, complete: candidate.complete, rows };
}

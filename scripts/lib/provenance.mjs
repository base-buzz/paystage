/**
 * The one writer for a stored snapshot — #745 / #742 / R93.
 *
 * R93 found 65 state files and not one completeness proof: a stored file could not say whether the
 * walk that produced it had finished. #742 built the reader (`readProvenSnapshot`) and the shape
 * (`at`, `sourceTotal`, `fetched`, `complete`, `rows`); every writer still wrote its own bytes. This
 * module is the writer. **A capture that stops early is refused unless the caller says, in writing,
 * that it is allowed to be short** — and then the file records `complete: false` and the reason, so
 * a reader inherits the truth instead of a reassuring flag.
 *
 * Two entry points, one validation core:
 *
 *   writeSnapshot({path, at, source, sourceTotal, fetched, rows})
 *     the #742 envelope itself, for a file whose payload *is* the captured rows;
 *
 *   writeProvenArtefact({path, at, sourceTotal, fetched, payload})
 *     a derived artefact that carries its source's proof beside its own fields (the shape
 *     `directory.generated.json` already used).
 *
 * Both refuse `fetched !== sourceTotal` unless `allowPartial: true` **and** a written `reason` are
 * passed. The count outranks the flag: `complete` is derived from the counts here and nowhere else.
 */

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { UnprovenSnapshotError, withProof } from "./snapshot-proof.mjs";

/** The envelope version a proven snapshot carries. `snapshot/1` is R93's name for this shape. */
export const SNAPSHOT_SCHEMA = "snapshot/1";

/** The shortest reason that is a sentence rather than a shrug. */
export const MIN_PARTIAL_REASON = 12;

/**
 * Thrown when a writer is asked to store a capture that did not close. Named separately from a
 * shape error so a caller can decide whether a short capture is expected, without catching a
 * programming mistake.
 */
export class PartialSnapshotError extends UnprovenSnapshotError {
  constructor(message, { path, sourceTotal, fetched } = {}) {
    super(message, { path, field: "fetched", reason: "mismatch" });
    this.name = "PartialSnapshotError";
    this.sourceTotal = sourceTotal;
    this.fetched = fetched;
  }
}

const isCount = (value) => Number.isInteger(value) && value >= 0;

function assertSource(source) {
  if (source === undefined || source === null) {
    throw new TypeError("provenance: `source` is required — a snapshot that cannot name where it came from is not provenance");
  }
  if (typeof source === "string" && source.trim() === "") {
    throw new TypeError("provenance: `source` is an empty string");
  }
  if (typeof source !== "string" && typeof source !== "object") {
    throw new TypeError("provenance: `source` must be a string or an object");
  }
}

/**
 * Validate the counts and derive `complete`. This is the only place the flag is computed.
 *
 * A short capture is a real file that must be visible and refused by a reader — not a file that
 * quietly never gets written. So a writer may store one, but only through `allowPartial` plus a
 * reason; the caller has to say the shortfall is known and acceptable.
 */
function resolveCounts({ sourceTotal, fetched, rows, allowPartial = false, reason, label = "snapshot" }) {
  if (!Array.isArray(rows)) throw new TypeError(`provenance: \`rows\` must be an array (${label})`);
  if (!isCount(sourceTotal)) throw new TypeError(`provenance: \`sourceTotal\` must be a non-negative integer (${label})`);
  const counted = fetched ?? rows.length;
  if (!isCount(counted)) throw new TypeError(`provenance: \`fetched\` must be a non-negative integer (${label})`);
  if (counted !== sourceTotal) {
    if (!allowPartial) {
      throw new PartialSnapshotError(
        `provenance: refusing ${label} — fetched ${counted} of ${sourceTotal}; ` +
          "pass `allowPartial: true` with a written `reason` only when the shortfall is known and acceptable",
        { sourceTotal, fetched: counted },
      );
    }
    if (typeof reason !== "string" || reason.trim().length < MIN_PARTIAL_REASON) {
      throw new PartialSnapshotError(
        `provenance: ${label} is short (${counted} of ${sourceTotal}) and \`allowPartial\` needs a reason of at least ` +
          `${MIN_PARTIAL_REASON} characters explaining why the short capture is being stored`,
        { sourceTotal, fetched: counted },
      );
    }
  }
  return { fetched: counted, complete: counted === sourceTotal, reason: counted === sourceTotal ? null : reason.trim() };
}

const assertAt = (at, label) => {
  // `withProof` owns the date rule; passing a matched empty payload exercises the shape only.
  withProof({ at, sourceTotal: 0, fetched: 0, rows: [] });
  return at;
};

/** The #742 envelope object, built in one place so a writer cannot reorder or forget a field. */
export function snapshotEnvelope({ at, source, sourceTotal, fetched, rows, allowPartial = false, reason } = {}) {
  assertSource(source);
  assertAt(at, "snapshot");
  const counts = resolveCounts({ sourceTotal, fetched, rows, allowPartial, reason, label: "snapshot" });
  const envelope = {
    schema: SNAPSHOT_SCHEMA,
    at,
    source,
    sourceTotal,
    fetched: counts.fetched,
    complete: counts.complete,
  };
  if (counts.reason !== null) envelope.reason = counts.reason;
  envelope.rows = rows;
  return envelope;
}

/** Render a snapshot to the exact bytes `writeSnapshot` would store. Useful for `--check`. */
export function renderSnapshot(args = {}) {
  return `${JSON.stringify(snapshotEnvelope(args), null, 2)}\n`;
}

/**
 * Write a proven snapshot. Refuses a short capture unless `allowPartial` and `reason` are supplied,
 * in which case the stored file says `complete: false` and carries the reason.
 */
export function writeSnapshot({ path, at, source, sourceTotal, fetched, rows, allowPartial = false, reason } = {}) {
  if (typeof path !== "string" || path.trim() === "") throw new TypeError("provenance: `path` is required");
  const envelope = snapshotEnvelope({ at, source, sourceTotal, fetched, rows, allowPartial, reason });
  writeJsonAtomic(path, envelope);
  return envelope;
}

/** The proof fields a derived artefact carries beside its own payload. */
export function artefactProof({ at, sourceTotal, fetched, allowPartial = false, reason, label = "artefact" } = {}) {
  assertAt(at, label);
  const counts = resolveCounts({ sourceTotal, fetched, rows: [], allowPartial, reason, label });
  const proof = { at, sourceTotal, fetched: counts.fetched, complete: counts.complete };
  if (counts.reason !== null) proof.reason = counts.reason;
  return proof;
}

/** Render a derived artefact with its proof fields. The payload's own fields are preserved. */
export function renderProvenArtefact({ payload, at, sourceTotal, fetched, allowPartial = false, reason, label = "artefact" } = {}) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError(`provenance: \`payload\` must be an object (${label})`);
  }
  const proof = artefactProof({ at, sourceTotal, fetched, allowPartial, reason, label });
  const out = { ...payload };
  for (const [key, value] of Object.entries(proof)) out[key] = value;
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** Write a derived artefact with proof fields. Same refusal rules as {@link writeSnapshot}. */
export function writeProvenArtefact({ path, payload, at, sourceTotal, fetched, allowPartial = false, reason, label = "artefact" } = {}) {
  if (typeof path !== "string" || path.trim() === "") throw new TypeError("provenance: `path` is required");
  const text = renderProvenArtefact({ payload, at, sourceTotal, fetched, allowPartial, reason, label });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return text;
}

/**
 * Write JSON through a temporary file in the same directory, then rename. A reader never sees a
 * half-written snapshot, and a failed write leaves the old one intact.
 */
function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, path);
}

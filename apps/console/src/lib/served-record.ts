/**
 * #669 — the record endpoint's half of the ETL contract.
 *
 * The generated table is written by `bin/socrata-snapshot.mjs --records`, which calls
 * `scripts/lib/etl-contract.mjs`. This file carries the same rule into the served path: a record
 * without a `snapshot_id` that agrees with its own hash and date is refused, not rendered.
 *
 * Keep the pattern in step with `SERVED_SNAPSHOT_ID_PATTERN` in `scripts/lib/etl-contract.mjs`;
 * `scripts/check-etl-contract.mjs` reads both and fails when they drift.
 */

export const SERVED_SNAPSHOT_ID_PATTERN = /^[a-z0-9][a-z0-9-]*@\d{4}-\d{2}-\d{2}#sha256:[0-9a-f]{64}$/;

export type ServedRecord = {
  dataset: string;
  key: string;
  snapshot_id: string;
  snapshot_date: string;
  content_hash: string;
  snapshot_file: string;
  values: Record<string, unknown>;
};

export type ServedTable = {
  schemaVersion: number;
  generatedAt: string | null;
  source: string;
  cap: number;
  records: ServedRecord[];
};

export class MissingSnapshotIdError extends Error {
  readonly code = "MISSING_SNAPSHOT_ID";

  constructor(message: string) {
    super(message);
    this.name = "MissingSnapshotIdError";
  }
}

/** Fail closed: a served record with no provenance is not served. */
export function assertServedRecord(record: unknown): asserts record is ServedRecord {
  if (!record || typeof record !== "object") throw new MissingSnapshotIdError("served record is not an object");
  const candidate = record as Partial<ServedRecord>;
  const id = candidate.snapshot_id;
  if (typeof id !== "string" || id.trim() === "") {
    throw new MissingSnapshotIdError(`served record ${JSON.stringify(candidate.key ?? null)} has no snapshot_id`);
  }
  if (!SERVED_SNAPSHOT_ID_PATTERN.test(id)) {
    throw new MissingSnapshotIdError(`served record ${JSON.stringify(candidate.key ?? null)} has a malformed snapshot_id: ${id}`);
  }
  if (typeof candidate.content_hash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(candidate.content_hash)) {
    throw new MissingSnapshotIdError(`served record ${JSON.stringify(candidate.key ?? null)} has no content_hash`);
  }
  const expected = `${candidate.dataset}@${candidate.snapshot_date}#${candidate.content_hash}`;
  if (id !== expected) {
    throw new MissingSnapshotIdError(
      `served record ${JSON.stringify(candidate.key ?? null)} carries ${id}, which does not match ${expected}`,
    );
  }
}

export type RecordQuery = { dataset: string; key: string; date?: string };

/**
 * Resolve the newest capture on or before `date` for one key. The served view is a projection over
 * the history, so the answer is the capture that covered the date asked for — never "the latest".
 */
export function findServedRecord(records: readonly ServedRecord[], query: RecordQuery): ServedRecord | null {
  const date = query.date ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError(`date must be YYYY-MM-DD, got ${JSON.stringify(query.date)}`);
  let found: ServedRecord | null = null;
  for (const record of records) {
    if (record.dataset !== query.dataset) continue;
    if (record.key !== String(query.key)) continue;
    if (record.snapshot_date > date) continue;
    assertServedRecord(record);
    if (!found || record.snapshot_date > found.snapshot_date) found = record;
  }
  return found;
}

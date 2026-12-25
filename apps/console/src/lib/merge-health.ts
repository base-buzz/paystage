/**
 * Merge health for the admin Machine surface (#1211), read from the committed snapshot.
 *
 * The measurement itself runs where the lane branches live (the host ops repo), against
 * **`origin/main`** and never the local `main` ref. This module is the rendering-side guard: a
 * merge figure cannot be rendered without a `base.ref` of `origin/main`, and the snapshot's
 * buckets, abandoned tail and sole-blocker table must re-derive from its lane rows before they
 * are shown.
 */

export const MERGE_HEALTH_SCHEMA = "paystage-admin-merge-health/v1";
export const REQUIRED_BASE_REF = "origin/main";

export type MergeLaneClass = "clean" | "one" | "few" | "abandoned" | "empty" | "error";

export interface MergeBase {
  ref: string;
  sha: string;
  committed: string;
}

export interface MergeLane {
  lane: string;
  ahead: number;
  conflictCount: number;
  conflictFiles: string[];
  soleBlocker: string | null;
  classification: MergeLaneClass;
}

export interface MergeFileRow {
  file: string;
  soleBlockers: number;
  incidence: number;
}

export interface MergeBucketCounts {
  clean: number;
  one: number;
  few: number;
  abandoned: number;
  empty: number;
  error: number;
  populated: number;
  conflicted: number;
  mergeWork: number;
}

export interface MergeHealthRecord {
  schema: string;
  base: MergeBase;
  measuredAt: string;
  abandonedAbove: number;
  laneCount: number;
  buckets: MergeBucketCounts;
  lanes: MergeLane[];
  files: MergeFileRow[];
}

export function isAllowedBaseRef(ref: unknown): ref is string {
  return ref === REQUIRED_BASE_REF;
}

/** Refuse to draw any merge figure when the base ref is missing or is local `main`. */
export function assertMergeFigureBaseRef(baseRef: unknown): asserts baseRef is string {
  if (!isAllowedBaseRef(baseRef)) {
    throw new Error(
      `merge-health panel: a merge figure needs base ref ${REQUIRED_BASE_REF}; got ${JSON.stringify(baseRef)}`,
    );
  }
}

export function classifyMergeLane(input: { ahead: number; conflicts: number; abandonedAbove: number }): MergeLaneClass {
  if (input.ahead === 0) return "empty";
  if (input.conflicts === 0) return "clean";
  if (input.conflicts === 1) return "one";
  if (input.conflicts <= input.abandonedAbove) return "few";
  return "abandoned";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isWhole(value: unknown, min = 0): value is number {
  return Number.isInteger(value) && (value as number) >= min;
}

export function buildMergeFiles(lanes: MergeLane[]): MergeFileRow[] {
  const rows = new Map<string, MergeFileRow>();
  for (const lane of lanes) {
    if (lane.classification === "empty" || lane.classification === "error") continue;
    for (const file of lane.conflictFiles) {
      const row = rows.get(file) ?? { file, soleBlockers: 0, incidence: 0 };
      row.incidence += 1;
      if (lane.soleBlocker === file) row.soleBlockers += 1;
      rows.set(file, row);
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.soleBlockers - a.soleBlockers || b.incidence - a.incidence || a.file.localeCompare(b.file),
  );
}

export function buildMergeBuckets(lanes: MergeLane[]): MergeBucketCounts {
  const buckets: MergeBucketCounts = { clean: 0, one: 0, few: 0, abandoned: 0, empty: 0, error: 0, populated: 0, conflicted: 0, mergeWork: 0 };
  for (const lane of lanes) buckets[lane.classification] += 1;
  buckets.populated = buckets.clean + buckets.one + buckets.few + buckets.abandoned;
  buckets.conflicted = buckets.one + buckets.few + buckets.abandoned;
  buckets.mergeWork = buckets.clean + buckets.one + buckets.few;
  return buckets;
}

/** Build a validated record from lane rows — used by the fixture and by tests. */
export function buildMergeHealthRecord(input: {
  base: MergeBase;
  lanes: MergeLane[];
  abandonedAbove: number;
  measuredAt: string;
}): MergeHealthRecord {
  const lanes = input.lanes;
  return assertMergeHealthRecord({
    schema: MERGE_HEALTH_SCHEMA,
    base: input.base,
    measuredAt: input.measuredAt,
    abandonedAbove: input.abandonedAbove,
    laneCount: lanes.length,
    buckets: buildMergeBuckets(lanes),
    lanes,
    files: buildMergeFiles(lanes),
  });
}

/**
 * Validate the snapshot before the panel uses it. Every failure names the field, and a lane
 * conflicted on more than `abandonedAbove` files classified as anything but `abandoned` throws.
 */
export function assertMergeHealthRecord(input: unknown): MergeHealthRecord {
  if (!isObject(input)) throw new Error("merge-health: record is not an object");
  const record = input as unknown as MergeHealthRecord;
  if (record.schema !== MERGE_HEALTH_SCHEMA) {
    throw new Error(`merge-health: schema is ${JSON.stringify(record.schema)}, expected ${MERGE_HEALTH_SCHEMA}`);
  }
  if (!isObject(record.base)) throw new Error("merge-health: base ref is missing");
  if (!isAllowedBaseRef(record.base.ref)) {
    throw new Error(
      `merge-health: base ref must be ${REQUIRED_BASE_REF}, got ${JSON.stringify(record.base.ref)} (local main is never a base)`,
    );
  }
  if (typeof record.base.sha !== "string" || !/^[0-9a-f]{40}$/.test(record.base.sha)) {
    throw new Error("merge-health: base sha must be a 40-character commit sha");
  }
  if (typeof record.base.committed !== "string" || !Number.isFinite(Date.parse(record.base.committed))) {
    throw new Error("merge-health: base.committed is not an ISO timestamp");
  }
  if (typeof record.measuredAt !== "string" || !Number.isFinite(Date.parse(record.measuredAt))) {
    throw new Error("merge-health: measuredAt is not an ISO timestamp");
  }
  if (!isWhole(record.abandonedAbove, 1)) {
    throw new Error("merge-health: abandonedAbove must be a positive whole number");
  }
  if (!Array.isArray(record.lanes)) throw new Error("merge-health: lanes must be an array");
  if (!isWhole(record.laneCount, 0) || record.laneCount !== record.lanes.length) {
    throw new Error(`merge-health: laneCount ${record.laneCount} does not equal ${record.lanes.length} lane rows`);
  }

  const seen = new Set<string>();
  for (const lane of record.lanes) {
    if (!isObject(lane) || typeof lane.lane !== "string" || lane.lane.trim() === "") {
      throw new Error("merge-health: a lane row has no lane name");
    }
    if (seen.has(lane.lane)) throw new Error(`merge-health: lane ${lane.lane} appears twice`);
    seen.add(lane.lane);
    if (!isWhole(lane.ahead, 0) || !isWhole(lane.conflictCount, 0)) {
      throw new Error(`merge-health: ${lane.lane} has a non-whole ahead/conflict count`);
    }
    if (!Array.isArray(lane.conflictFiles) || lane.conflictFiles.length !== lane.conflictCount) {
      throw new Error(`merge-health: ${lane.lane} conflictFiles length does not equal conflictCount`);
    }
    if (lane.conflictFiles.some((file) => typeof file !== "string" || file.trim() === "")) {
      throw new Error(`merge-health: ${lane.lane} has an empty conflict path`);
    }
    const expected = classifyMergeLane({
      ahead: lane.ahead,
      conflicts: lane.conflictCount,
      abandonedAbove: record.abandonedAbove,
    });
    if (lane.classification !== expected) {
      throw new Error(
        `merge-health: ${lane.lane} has ${lane.conflictCount} conflicted file(s) but is classified ${JSON.stringify(lane.classification)}; expected ${JSON.stringify(expected)}`,
      );
    }
    if (lane.conflictCount === 1) {
      if (lane.soleBlocker !== lane.conflictFiles[0]) {
        throw new Error(`merge-health: ${lane.lane} sole blocker must be its one conflicted file`);
      }
    } else if (lane.soleBlocker !== null) {
      throw new Error(`merge-health: ${lane.lane} has ${lane.conflictCount} conflicts so it has no single blocker`);
    }
  }

  const buckets = buildMergeBuckets(record.lanes);
  if (!isObject(record.buckets)) throw new Error("merge-health: buckets are missing");
  for (const key of Object.keys(buckets) as (keyof MergeBucketCounts)[]) {
    if (record.buckets[key] !== buckets[key]) {
      throw new Error(`merge-health: bucket ${key} is ${record.buckets[key]}, but the lanes sum to ${buckets[key]}`);
    }
  }
  if (buckets.populated + buckets.empty !== buckets.error + record.laneCount) {
    throw new Error("merge-health: populated + empty does not close to laneCount");
  }

  const files = buildMergeFiles(record.lanes);
  if (!Array.isArray(record.files) || record.files.length !== files.length) {
    throw new Error("merge-health: files table does not match the conflict rows");
  }
  for (let index = 0; index < files.length; index++) {
    const got = record.files[index];
    const want = files[index];
    if (!isObject(got) || got.file !== want.file || got.soleBlockers !== want.soleBlockers || got.incidence !== want.incidence) {
      throw new Error(`merge-health: files row ${index} does not re-derive from the lane rows (sorted by sole-blockers, then incidence)`);
    }
  }
  const soleSum = files.reduce((sum, row) => sum + row.soleBlockers, 0);
  if (soleSum !== buckets.one) {
    throw new Error(`merge-health: sole blockers sum to ${soleSum}, expected the ${buckets.one} one-conflict lane(s)`);
  }
  return record;
}

/** Rows with at least one lane freed; the table is not a per-file conflict histogram. */
export function soleBlockerRows(record: MergeHealthRecord): MergeFileRow[] {
  return record.files.filter((row) => row.soleBlockers > 0);
}

export function mergeDistribution(record: MergeHealthRecord): { key: string; label: string; count: number; note: string }[] {
  const b = record.buckets;
  const above = record.abandonedAbove;
  return [
    { key: "clean", label: "clean", count: b.clean, note: "0 conflicts — merge work" },
    { key: "one", label: "1 conflict", count: b.one, note: "merge work" },
    { key: "few", label: `2–${above} conflicts`, count: b.few, note: "merge work" },
    { key: "abandoned", label: `abandoned >${above}`, count: b.abandoned, note: "more than 10 conflicts — labelled abandoned, not merge work" },
  ];
}

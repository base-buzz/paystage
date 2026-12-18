/**
 * Merge health for the admin Machine surface (#1211).
 *
 * The measurement lives here because it has to run on a host that holds the lane branches
 * (`/work/ops`), while the console is a Worker with no git. The generator commits one dated
 * snapshot into the console, and the panel names the ref it was measured against on every row
 * (`origin/main`, never the local `main`, whose staleness is the bug this panel exists to show).
 *
 * **What the buckets mean.** A lane with more than `abandonedAbove` conflicted files (10 by default)
 * is labelled `abandoned` and kept out of `mergeWork`. It is still a conflicted lane; it is not a
 * merge job. "More than ten" is strict: `> 10`, not `>= 10`.
 */

export const MERGE_HEALTH_SCHEMA = "paystage-admin-merge-health/v1";
export const REQUIRED_BASE_REF = "origin/main";
export const DEFAULT_ABANDONED_ABOVE = 10;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/;
const SHA40 = /^[0-9a-f]{40}$/;

export function isAllowedBaseRef(ref) {
  return ref === REQUIRED_BASE_REF;
}

/** One lane's bucket. `ahead` is commits ahead of the base; an empty branch is not `clean`. */
export function classifyLane({ ahead, conflicts, abandonedAbove = DEFAULT_ABANDONED_ABOVE }) {
  if (ahead === 0) return "empty";
  if (conflicts === 0) return "clean";
  if (conflicts === 1) return "one";
  if (conflicts <= abandonedAbove) return "few";
  return "abandoned";
}

/** Parse `git merge-tree --write-tree --name-only --no-messages`. */
export function parseMergeTree(stdout, status) {
  const lines = String(stdout).split("\n").map((line) => line.trim()).filter(Boolean);
  if (status === 0) return { clean: true, files: [] };
  if (status === 1) return { clean: false, files: lines.slice(1) };
  throw new Error(`git merge-tree exited ${status}`);
}

export function summariseLanes(lanes) {
  const buckets = { clean: 0, one: 0, few: 0, abandoned: 0, empty: 0, error: 0 };
  for (const lane of lanes) {
    if (!(lane.classification in buckets)) throw new Error(`unknown lane classification ${lane.classification}`);
    buckets[lane.classification] += 1;
  }
  const populated = buckets.clean + buckets.one + buckets.few + buckets.abandoned;
  const conflicted = buckets.one + buckets.few + buckets.abandoned;
  return {
    ...buckets,
    populated,
    conflicted,
    mergeWork: buckets.clean + buckets.one + buckets.few,
  };
}

/** Sole-blocker count is the sort key; incidence is the secondary column and can disagree. */
export function buildSoleBlockerTable(lanes) {
  const rows = new Map();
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

export function buildMergeHealthRecord({ base, lanes, abandonedAbove = DEFAULT_ABANDONED_ABOVE, measuredAt }) {
  const record = {
    schema: MERGE_HEALTH_SCHEMA,
    base,
    measuredAt,
    abandonedAbove,
    laneCount: lanes.length,
    buckets: summariseLanes(lanes),
    lanes,
    files: buildSoleBlockerTable(lanes),
  };
  assertMergeHealthRecord(record);
  return record;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isWhole(value, min = 0) {
  return Number.isInteger(value) && value >= min;
}

/**
 * Validate every published figure against the lanes it claims to summarise. Throws a sentence
 * naming the field, so a guard or test fails with the reason rather than a generic mismatch.
 */
export function assertMergeHealthRecord(record) {
  if (!isPlainObject(record)) throw new Error("merge-health: record is not an object");
  if (record.schema !== MERGE_HEALTH_SCHEMA) {
    throw new Error(`merge-health: schema is ${JSON.stringify(record.schema)}, expected ${MERGE_HEALTH_SCHEMA}`);
  }
  if (!isPlainObject(record.base)) throw new Error("merge-health: base ref is missing");
  if (!isAllowedBaseRef(record.base.ref)) {
    throw new Error(
      `merge-health: base ref must be ${REQUIRED_BASE_REF}, got ${JSON.stringify(record.base.ref)} (local main is never a base)`,
    );
  }
  if (typeof record.base.sha !== "string" || !SHA40.test(record.base.sha)) {
    throw new Error("merge-health: base sha must be a 40-character commit sha");
  }
  for (const field of ["committed", "measuredAt"]) {
    const value = field === "committed" ? record.base.committed : record.measuredAt;
    if (typeof value !== "string" || !ISO_DATE.test(value) || !Number.isFinite(Date.parse(value))) {
      throw new Error(`merge-health: ${field} is not an ISO timestamp`);
    }
  }
  if (!isWhole(record.abandonedAbove, 1)) {
    throw new Error("merge-health: abandonedAbove must be a positive whole number");
  }
  if (!Array.isArray(record.lanes)) throw new Error("merge-health: lanes must be an array");
  if (!isWhole(record.laneCount, 0) || record.laneCount !== record.lanes.length) {
    throw new Error(`merge-health: laneCount ${record.laneCount} does not equal ${record.lanes.length} lane rows`);
  }

  const seen = new Set();
  for (const lane of record.lanes) {
    if (!isPlainObject(lane) || typeof lane.lane !== "string" || lane.lane.trim() === "") {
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
    const expected = classifyLane({ ahead: lane.ahead, conflicts: lane.conflictCount, abandonedAbove: record.abandonedAbove });
    if (lane.classification !== expected) {
      throw new Error(
        `merge-health: ${lane.lane} has ${lane.conflictCount} conflicted file(s) but is classified ${JSON.stringify(lane.classification)}; expected ${JSON.stringify(expected)}`,
      );
    }
    if (lane.ahead === 0 && lane.conflictCount !== 0) {
      throw new Error(`merge-health: empty lane ${lane.lane} carries conflict files`);
    }
    if (lane.conflictCount === 1) {
      if (lane.soleBlocker !== lane.conflictFiles[0]) {
        throw new Error(`merge-health: ${lane.lane} sole blocker must be its one conflicted file`);
      }
    } else if (lane.soleBlocker !== null) {
      throw new Error(`merge-health: ${lane.lane} has ${lane.conflictCount} conflicts so it has no single blocker`);
    }
  }

  const derived = summariseLanes(record.lanes);
  if (!isPlainObject(record.buckets)) throw new Error("merge-health: buckets are missing");
  for (const key of Object.keys(derived)) {
    if (record.buckets[key] !== derived[key]) {
      throw new Error(`merge-health: bucket ${key} is ${record.buckets[key]}, but the lanes sum to ${derived[key]}`);
    }
  }
  if (derived.mergeWork + derived.abandoned !== derived.populated) {
    throw new Error("merge-health: abandoned lanes must not be counted in mergeWork");
  }
  if (derived.populated + derived.empty !== derived.error + record.laneCount) {
    throw new Error("merge-health: populated + empty does not close to laneCount");
  }

  const files = buildSoleBlockerTable(record.lanes);
  if (!Array.isArray(record.files)) throw new Error("merge-health: files table is missing");
  if (record.files.length !== files.length) {
    throw new Error(`merge-health: files table has ${record.files.length} rows, expected ${files.length}`);
  }
  for (let index = 0; index < files.length; index++) {
    const got = record.files[index];
    const want = files[index];
    if (!isPlainObject(got)) throw new Error(`merge-health: files row ${index} is not an object`);
    if (got.file !== want.file) {
      throw new Error(`merge-health: files row ${index} is ${JSON.stringify(got.file)}, expected ${JSON.stringify(want.file)} (sort by sole-blockers, then incidence)`);
    }
    if (!isWhole(got.soleBlockers, 0) || !isWhole(got.incidence, 0) || got.soleBlockers > got.incidence) {
      throw new Error(`merge-health: files row ${got.file} has impossible sole-blocker/incidence counts`);
    }
    if (got.soleBlockers !== want.soleBlockers || got.incidence !== want.incidence) {
      throw new Error(
        `merge-health: files row ${got.file} says ${got.soleBlockers}/${got.incidence}, expected ${want.soleBlockers}/${want.incidence}`,
      );
    }
  }
  const soleSum = files.reduce((sum, row) => sum + row.soleBlockers, 0);
  if (soleSum !== derived.one) {
    throw new Error(`merge-health: sole blockers sum to ${soleSum}, expected the ${derived.one} one-conflict lane(s)`);
  }
  return record;
}

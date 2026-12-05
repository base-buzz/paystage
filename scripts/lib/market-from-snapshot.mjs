/**
 * Re-derive a market-series line from the provider snapshot the capture stored beside it (#726).
 *
 * `/work/ops/bin/market-from-snapshot.mjs` is the operational tool; this is the same arithmetic in the repo so
 * the append guard and its tests run without the ops volume mounted. The rule is R77's: the line is the counts
 * over the captured provider rows, with income per payout address and the R13 outlier cut (anything above
 * **100× the median of the top 20** by `income7dUsd` is excluded from the counted sum).
 *
 * ## The tolerance is a number with a reason, not a feel
 *
 * `REDERIVE_TOLERANCE` is **0.1%**. A line re-derived from its *own* input must equal itself: providers,
 * `withTransfer` and `transfers7d` are integer counts, and `income7dCounted` is rounded to whole dollars, so a
 * correct re-derivation lands on the recorded figures exactly (measured: 0 on all three snapshot-bearing lines).
 *
 * R77 measured **1.7%** between the 2026-12-01 line and a *later refresh* of the same day (5,073 providers
 * against the recorded 4,948). That 1.7% is the size of a different input, not rounding. The guard therefore
 * has to sit well below it: 0.1% is about 17× below R77's measurement, which leaves room for whole-dollar
 * rounding but cannot admit a refreshed snapshot as the capture's own input.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

export const REDERIVE_TOLERANCE = 0.001;

/** The sentence that explains the number; rendered beside the label and printed by the guard. */
export const REDERIVE_TOLERANCE_REASON =
  "0.1% — a line re-derived from its own stored input matches exactly (integer counts; income rounded to whole dollars), while R77 measured 1.7% between the 12-01 line and a later refresh of the same day; 0.1% is roughly 17× below that measured refresh variance, so a refreshed snapshot cannot pass as the capture's input";

/** The four figures the re-derivation is required to reproduce. */
export const REDERIVED_FIELDS = ["providers", "withTransfer", "transfers7d", "income7dCounted"];

const num = (value) => Number(value || 0);

/** The inverse of the capture's rounding: a positive integer, never a negative or fractional count. */
const roundInt = (value) => Math.round(value);

/**
 * Recompute the line from provider rows.
 *
 * `rows` is the array stored in the snapshot (the capture writes `JSON.stringify(rows)`), not the API envelope.
 * The return shape deliberately names the same fields the series line uses, so a divergence can be reported
 * field by field rather than as "it differs".
 */
export function deriveFromSnapshot(rows) {
  if (!Array.isArray(rows)) throw new Error("snapshot is not an array of provider rows");

  const top20 = [...rows]
    .map((row) => num(row?.income7dUsd))
    .sort((a, b) => b - a)
    .slice(0, 20)
    .sort((a, b) => a - b);
  const medianTop20 = top20[Math.floor(top20.length / 2)] ?? 0;
  const outlierCutUsd = medianTop20 * 100;

  const counted = rows.filter((row) => num(row?.income7dUsd) <= outlierCutUsd);
  const excluded = rows.filter((row) => num(row?.income7dUsd) > outlierCutUsd);

  return {
    providers: rows.length,
    withTransfer: rows.filter((row) => num(row?.transfers7d) > 0).length,
    transfers7d: roundInt(rows.reduce((sum, row) => sum + num(row?.transfers7d), 0)),
    income7dCounted: roundInt(counted.reduce((sum, row) => sum + num(row?.income7dUsd), 0)),
    income7dNaive: roundInt(rows.reduce((sum, row) => sum + num(row?.income7dUsd), 0)),
    outlierCutUsd: roundInt(outlierCutUsd),
    excludedProviders: excluded.map((row) => ({
      host: String(row?.host ?? ""),
      income7dUsd: roundInt(num(row?.income7dUsd)),
    })),
  };
}

/** The relative difference between a recorded and a re-derived figure; a zero baseline admits only exactness. */
function relativeDifference(recorded, derived) {
  const base = Math.abs(num(recorded));
  if (base === 0) return num(derived) === 0 ? 0 : Number.POSITIVE_INFINITY;
  return Math.abs(num(derived) - num(recorded)) / base;
}

/**
 * Compare a recorded line with its re-derivation.
 *
 * Returns `{ ok, divergences }`, where each divergence names the field, both values, the relative gap and the
 * tolerance that was exceeded. `ok` is false when the two disagree on any re-derived field beyond the tolerance.
 */
export function compareDerivedLine(recorded, derived, tolerance = REDERIVE_TOLERANCE) {
  const divergences = [];
  for (const field of REDERIVED_FIELDS) {
    const gap = relativeDifference(recorded?.[field], derived?.[field]);
    if (!(gap <= tolerance)) {
      divergences.push({
        field,
        recorded: recorded?.[field] ?? null,
        derived: derived?.[field] ?? null,
        difference: Number.isFinite(gap) ? gap : null,
        tolerance,
      });
    }
  }
  return { ok: divergences.length === 0, divergences };
}

/** One-line text for a refusal or a report: `income7dCounted: recorded 487,091 vs re-derived 498,269 (+2.30%)`. */
export function formatDivergence(divergence) {
  const pct = divergence.difference === null ? "unbounded" : `${(divergence.difference * 100).toFixed(2)}%`;
  const show = (value) => (typeof value === "number" ? value.toLocaleString("en-US") : String(value));
  return `${divergence.field}: recorded ${show(divergence.recorded)} vs re-derived ${show(divergence.derived)} (${pct}, tolerance ${(divergence.tolerance * 100).toFixed(2)}%)`;
}

/**
 * Resolve a line's `snapshot` reference to a readable file.
 *
 * The committed copy names `docs/state/market-snapshots/<file>` — an ops path. The repo root does not carry the
 * snapshots, so resolution tries, in order: the directory the candidate row came from (tests), the repo root,
 * the ops root when the volume is mounted, and the checkout's parent. Returns null when nothing exists, which is
 * a "cannot verify" state, never a pass.
 */
export function resolveSnapshotPath(reference, { candidateDir, root, opsRoot = "/work/ops" } = {}) {
  if (typeof reference !== "string" || reference.trim() === "") return null;
  const bases = [];
  if (isAbsolute(reference)) bases.push("");
  else {
    if (candidateDir) bases.push(candidateDir);
    if (root) bases.push(root);
    if (opsRoot) bases.push(opsRoot);
    if (root) bases.push(resolve(root, ".."));
  }
  for (const base of bases) {
    const path = base === "" ? reference : resolve(base, reference);
    if (existsSync(path)) return path;
  }
  return null;
}

/** Parse a stored snapshot: plain JSON or the gzip the capture writes. */
export function readSnapshot(path) {
  const buffer = readFileSync(path);
  const text = path.endsWith(".gz") ? gunzipSync(buffer).toString("utf8") : buffer.toString("utf8");
  return JSON.parse(text);
}

/**
 * Verify one recorded line against its stored input.
 *
 * `snapshotPath` may be omitted, in which case the line's own `snapshot` reference is resolved. The result says
 * explicitly which of the three states it is in — `verified`, `diverged` or `unverifiable` — because a missing
 * file must never be reported as a pass (#726).
 */
export function verifyLineAgainstSnapshot(line, { snapshotPath, candidateDir, root, opsRoot, tolerance = REDERIVE_TOLERANCE } = {}) {
  const path = snapshotPath ?? resolveSnapshotPath(line?.snapshot, { candidateDir, root, opsRoot });
  if (path === null) {
    return {
      status: "unverifiable",
      ok: false,
      path: null,
      reason: `no stored input for ${line?.at ?? "this line"}: ${line?.snapshot ? `the referenced snapshot ${line.snapshot} is missing` : "the line carries no snapshot reference"}`,
      divergences: [],
      derived: null,
    };
  }

  let derived;
  try {
    derived = deriveFromSnapshot(readSnapshot(path));
  } catch (error) {
    return {
      status: "unverifiable",
      ok: false,
      path,
      reason: `snapshot ${path} is unreadable: ${error instanceof Error ? error.message : String(error)}`,
      divergences: [],
      derived: null,
    };
  }

  const comparison = compareDerivedLine(line, derived, tolerance);
  return comparison.ok
    ? { status: "verified", ok: true, path, reason: null, divergences: [], derived }
    : { status: "diverged", ok: false, path, reason: "the stored input does not re-derive the recorded line", divergences: comparison.divergences, derived };
}

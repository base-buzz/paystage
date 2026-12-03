#!/usr/bin/env node
/**
 * The number that decides whether a fourth session is worth adding (#merge-window speed lever, 2026-12-03).
 *
 * **Median seconds per item is the deliverable**, and it is the reason this exists: 31 items at a median of 25 minutes means the queue is not the
 * constraint and another lane would mostly add coordination cost. A report that shows only totals hides exactly that.
 *
 *   node bin/tick-report.mjs              # the last 24 hours
 *   node bin/tick-report.mjs --hours 168  # a week
 *   node bin/tick-report.mjs --json
 *
 * Reads `docs/state/backlog-ticks.jsonl` (items, outcomes, seconds) and `docs/state/push-bypasses.jsonl` (a bypass with a reason, when one was given).
 * Nothing here is inferred: an item with no `seconds` is counted as **unmeasured** rather than as zero, because a zero would quietly drag the median down
 * and make the operation look faster than it is.
 */
import { existsSync, readFileSync } from "node:fs";

/**
 * The ledgers live in the **ops tree**, not the repo: they are shared state written by every session, and a repo-local copy would be a second record of the
 * same fact — the mistake the merge window made an hour ago.
 */
const STATE = process.env.PAYSTAGE_STATE_DIR ?? "/work/ops/docs/state";
const TICKS = `${STATE}/backlog-ticks.jsonl`;
const BYPASSES = `${STATE}/push-bypasses.jsonl`;
const args = process.argv.slice(2);
const hoursIndex = args.indexOf("--hours");
const hours = hoursIndex >= 0 ? Number(args[hoursIndex + 1]) || 24 : 24;
const asJson = args.includes("--json");
const since = Date.now() - hours * 3_600_000;

const readJsonl = (path) => {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

const ticks = readJsonl(TICKS).filter((tick) => {
  const at = Date.parse(tick.at ?? "");
  return Number.isFinite(at) && at >= since;
});
const bypasses = readJsonl(BYPASSES).filter((row) => {
  const at = Date.parse(String(row.at ?? row[0] ?? ""));
  return Number.isFinite(at) && at >= since;
});


/**
 * The turn clock, measured rather than remembered (#740, rail 3).
 *
 * The Master-session rule is ~90 seconds a turn; it was broken twice today and only noticed because the operator asked why a session had blocked. A rule with
 * no instrument is a preference, so this prints the median and the worst turn from the ledger's `turn-yield` rows and names the ones that overran.
 */
const turns = ticks
  .filter((tick) => tick.kind === "turn-yield" && Number.isFinite(Number(tick.seconds)))
  .map((tick) => ({ at: String(tick.at ?? ""), seconds: Number(tick.seconds) }))
  .sort((a, b) => a.seconds - b.seconds);
const over = turns.filter((tick) => tick.seconds > 90);

const shipped = ticks.filter((tick) => tick.outcome === "shipped");
const measured = shipped.map((tick) => Number(tick.seconds)).filter((s) => Number.isFinite(s) && s >= 0).sort((a, b) => a - b);
const unmeasured = shipped.length - measured.length;
const gateFailures = ticks.filter((tick) => /gate|ci-local|red/i.test(String(tick.reason ?? ""))).length;
const blocked = ticks.filter((tick) => tick.outcome === "blocked").length;

const quantile = (values, q) => {
  if (values.length === 0) return null;
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(q * values.length) - 1));
  return values[index];
};

const median = quantile(measured, 0.5);
const p90 = quantile(measured, 0.9);
const total = measured.reduce((sum, value) => sum + value, 0);

const headline = median === null
  ? `tick-report: ${shipped.length} shipped in the last ${hours}h, none with a measured span`
  : `tick-report: ${shipped.length} shipped in the last ${hours}h · median ${Math.round(median / 60)} min/item · p90 ${Math.round(p90 / 60)} min · ${unmeasured} unmeasured · ${bypasses.length} bypass(es)`;

if (asJson) {
  console.log(JSON.stringify({ hours, shipped: shipped.length, medianSeconds: median, p90Seconds: p90, totalSeconds: total, unmeasured, blocked, gateFailures, bypasses: bypasses.length }, null, 2));
  process.exit(0);
}

console.log(headline);
if (median !== null) {
  console.log(`  measured spans: ${measured.length} · total ${Math.round(total / 60)} min · slowest ${Math.round((measured[measured.length - 1] ?? 0) / 60)} min`);
}
if (unmeasured > 0) console.log(`  ${unmeasured} shipped item(s) carry no seconds — counted as unmeasured, never as zero`);
console.log(`  blocked: ${blocked} · gate failures: ${gateFailures} · pushes with a recorded bypass reason: ${bypasses.length}`);
if (turns.length > 0) {
  const turnMedian = quantile(turns.map((tick) => tick.seconds), 0.5);
  const worst = turns[turns.length - 1];
  console.log(`  turn clock: ${turns.length} turn(s) · median ${turnMedian}s · worst ${worst.seconds}s · ${over.length} over 90s`);
  if (over.length > 0) {
    const slowest = over.slice(-3).map((tick) => `${tick.at.slice(11, 16)} ${tick.seconds}s`).join(", ");
    console.log(`  over 90s: ${slowest} — a rule with no instrument is a preference`);
  }
} else {
  console.log("  turn clock: no measured turns in this window");
}
if (measured.length === 0) {
  /**
   * **No data is not "fast".** The first run of this report against the live ledger found zero measured spans in a week, because nothing has been writing
   * `backlog-ticks.jsonl` — so the honest reading names the missing writer instead of quietly concluding the operation is efficient.
   */
  console.log("  reading: no measured spans in this window — the tick ledger has no writer, so per-item cost is unmeasured rather than good");
} else if (median > 20 * 60) {
  console.log("  reading: per-item wall clock is the constraint — batching the gate is the lever, not another lane");
} else {
  console.log("  reading: per-item wall clock is inside a window; adding a lane would mostly add coordination cost");
}

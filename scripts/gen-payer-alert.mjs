#!/usr/bin/env node
/**
 * Copy the payer-alert state into the repo so `/lab` can show it.
 *
 * The detector writes `docs/state/` in the ops tree, which the deployed console cannot read. This mirrors the one fact the page needs — has a
 * stranger settled, and when was the check — into a committed JSON, with a `--check` that fails when the mirror goes stale (#561).
 *
 *   node scripts/gen-payer-alert.mjs           # write apps/console/src/lib/payer-alert.generated.json
 *   node scripts/gen-payer-alert.mjs --check   # fail when the committed file disagrees with the ops state
 *
 * Exit 0 written/in step · 10 out of step (with --check) · 2 could not read.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url).pathname;
const OPS = "/work/ops/docs/state";
const OUT = `${ROOT}apps/console/src/lib/payer-alert.generated.json`;
const CHECK = process.argv.includes("--check");

const read = (name) => {
  const p = `${OPS}/${name}`;
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; }
};

const seen = read("payers-seen.json");
const alert = read("payer-alert.json");

/**
 * `unknown` is a state, not an error: before the detector has ever run there is no check time, and the page must say so rather than render a
 * reassuring zero it cannot support.
 */
const snapshot = {
  schema: 1,
  state: !seen ? "unknown" : alert?.fresh?.length ? "external" : "none",
  lastCheckedAt: seen?.lastCheckedAt ?? null,
  knownPayers: seen?.knownPayers ?? null,
  external: alert?.fresh?.length
    ? { payer: alert.fresh[0].payer, amount: alert.fresh[0].amount_usdc, tool: alert.fresh[0].tool, ts: alert.fresh[0].ts }
    : null,
  generatedAt: new Date().toISOString(),
};

const serialise = (o) => `${JSON.stringify(o, null, 2)}\n`;

if (CHECK) {
  if (!existsSync(OUT)) { console.error("payer-alert: the generated file is missing — run without --check"); process.exit(10); }
  const prev = JSON.parse(readFileSync(OUT, "utf8"));
  /**
   * Compare the **state**, not the clock (#559 follow-up).
   *
   * The detector runs hourly, so `lastCheckedAt` is stale within the hour and a check that compared it went red on a clean tree every time a
   * dependency bump was tested — the lane that upgraded vitest hit it, and confirmed the same failure on a pristine `origin/main`. A gate
   * that fails because a healthy hourly job ran is not a gate; it is noise that teaches people to pass `--no-verify`.
   */
  const same = prev.state === snapshot.state && JSON.stringify(prev.external) === JSON.stringify(snapshot.external);
  if (!same) { console.error(`payer-alert: out of step — committed ${prev.state}, ops ${snapshot.state}`); process.exit(10); }
  console.log("payer-alert: the page's copy matches the detector's state");
  process.exit(0);
}

writeFileSync(OUT, serialise(snapshot));
console.log(`payer-alert: ${snapshot.state}${snapshot.lastCheckedAt ? `, last checked ${snapshot.lastCheckedAt}` : ""} → apps/console/src/lib/payer-alert.generated.json`);

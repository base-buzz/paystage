#!/usr/bin/env node
/**
 * A dead work loop must be red, not quiet (#755, first slice).
 *
 * The operator, 2026-12-04: *"why no build since 1300 — was there a problem?"* There was, and nothing was red: the worker and long-lane ticks lived in a session
 * that had run out of context, the schedules kept firing, and the board showed only `market-contact` and `handover`. **A dead loop looks exactly like a quiet
 * one**, which is the failure shape this project keeps paying for — the same as the page that returned 200 with nothing in it.
 *
 *   node bin/check-work-alive.mjs            # exit 0 work landed recently · 1 the loop is dead · 2 cannot tell
 *   node bin/check-work-alive.mjs --hours 4  # a different tolerance
 *
 * **Only during a cheap window**, because a window that is not cheap is a window nobody is meant to be working in: outside off-peak, an idle loop is the plan
 * and calling it dead would make the check red every evening until someone switched it off.
 *
 * "Product commit" means one that touches `apps/`, `packages/` or `docs/registry/` — the surfaces a user can see. Docs, ops state and the queue are work too, but a
 * week of tidy-ups with no product commit is exactly what this is meant to catch.
 */
import { execFileSync } from "node:child_process";

const hoursIndex = process.argv.indexOf("--hours");
const hours = hoursIndex >= 0 ? Number(process.argv[hoursIndex + 1]) || 4 : 4;
const ROOT = process.env.PAYSTAGE_REPO ?? "/work/paystage";

/** Off-peak is the gate for *work*, so it is the gate for this check: a quiet peak window is not a fault. */
const offPeak = (() => {
  try {
    const out = execFileSync("node", ["/work/ops/bin/offpeak-now.mjs", "--json"], { encoding: "utf8", timeout: 20_000 });
    return JSON.parse(out).offPeak === true;
  } catch {
    return null;
  }
})();

if (offPeak === null) {
  console.error("work-alive: cannot read the off-peak gate — the check cannot say whether silence is expected");
  process.exit(2);
}
if (!offPeak) {
  console.log("work-alive: outside a cheap window, an idle loop is the plan — nothing to report");
  process.exit(0);
}

const since = new Date(Date.now() - hours * 3_600_000).toISOString();
let commit = null;
try {
  const out = execFileSync(
    "git",
    ["-C", ROOT, "log", "--since", since, "--format=%h %cI %s", "--", "apps", "packages", "docs/registry"],
    { encoding: "utf8", timeout: 30_000 },
  ).trim();
  commit = out.split("\n").filter(Boolean)[0] ?? null;
} catch (error) {
  console.error(`work-alive: cannot read the repo's history — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

if (!commit) {
  console.error(`work-alive: NO product commit in the last ${hours}h inside a cheap window — the loop is dead, not quiet`);
  console.error("work-alive: the tick owner may be out of context; the schedules keep firing into a session that cannot work them (#755)");
  process.exit(1);
}

console.log(`work-alive: last product commit inside ${hours}h — ${commit.slice(0, 80)}`);
process.exit(0);

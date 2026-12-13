#!/usr/bin/env node
/**
 * Trigger the property-conversion producers (#1099) from a scheduled job.
 *
 *   PROPERTY_CONVERSION_TOKEN=… node scripts/sync-property-conversions.mjs [--only installs|citations] [--base <url>]
 *
 * This is the "scheduled npm-registry sync" half of #1099: GitHub Actions runs it daily
 * (`.github/workflows/property-conversions-sync.yml`), and the Worker route it calls reads npm and writes the rows —
 * that is where the `events` credential lives, so the runner never holds it. The script posts once to each producer
 * and prints the outcome, including what the run skipped and why, so the job summary is a report rather than a green
 * tick.
 *
 * Exit codes: 0 a run happened (even if it wrote nothing) · 1 a producer refused (the body says why) · 2 the token or
 * response is missing/unreadable. A missing token fails before any network call.
 */
const TOKEN = (process.env.PROPERTY_CONVERSION_TOKEN ?? "").trim();
const RUN_ID = (process.env.SYNC_RUN_ID ?? "").trim() || `manual-${new Date().toISOString()}`;

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const only = valueOf("--only");
const base = (valueOf("--base") ?? process.env.CONSOLE_URL ?? "https://paystage.xyz").replace(/\/+$/, "");

if (only !== undefined && only !== "installs" && only !== "citations") {
  console.error("sync-property-conversions: --only must be installs or citations");
  process.exit(2);
}
if (TOKEN === "") {
  console.error(
    "sync-property-conversions: PROPERTY_CONVERSION_TOKEN is not set; the producer route refuses unauthenticated writes, so nothing was attempted",
  );
  process.exit(2);
}

const routes = only === undefined ? ["installs", "citations"] : [only];
let failed = false;

for (const route of routes) {
  const url = `${base}/api/property/${route}`;
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
        "x-run-id": RUN_ID,
      },
      body: JSON.stringify({ runId: RUN_ID }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    console.error(`sync-property-conversions: ${route}: could not reach ${url} — ${error instanceof Error ? error.message : String(error)}`);
    failed = true;
    continue;
  }

  let body;
  try {
    body = await res.json();
  } catch {
    console.error(`sync-property-conversions: ${route}: HTTP ${res.status} with no readable JSON body`);
    failed = true;
    continue;
  }

  console.log(`sync-property-conversions: ${route}: HTTP ${res.status}`);
  console.log(JSON.stringify(body, null, 2));
  if (!res.ok) failed = true;
}

process.exit(failed ? 1 : 0);

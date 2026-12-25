#!/usr/bin/env node
/**
 * Scheduled caller for the two property conversion producers (#1099).
 *
 * The producers live in the console (`apps/console/src/lib/property-producers.ts`) where `recordConversion` is, and
 * its `/api/property-sync` route authenticates this job with `PROPERTY_CONVERSION_TOKEN`. This script is only the
 * scheduler's transport: it sends the run id as evidence and fails loudly when either producer refuses or writes
 * with errors. It prints the outcome JSON without the token.
 *
 *   PROPERTY_CONVERSION_TOKEN=… node scripts/sync-property-conversions.mjs --run-id <run id>
 *
 * Exit 0 both producers accepted · 1 refused or an error was reported · 2 not configured.
 */
const consoleOrigin = (process.env.PAYSTAGE_CONSOLE_ORIGIN ?? "https://paystage.xyz").replace(/\/+$/, "");
const token = (process.env.PROPERTY_CONVERSION_TOKEN ?? "").trim();

const args = process.argv.slice(2);
const runIdFlag = args.indexOf("--run-id");
const runId =
  runIdFlag >= 0 && args[runIdFlag + 1]
    ? args[runIdFlag + 1].trim()
    : `local-${new Date().toISOString()}`;

if (token === "") {
  console.error(
    "property-conversions-sync: PROPERTY_CONVERSION_TOKEN is required; refusing to call the producer with no credential",
  );
  process.exit(2);
}

async function run(action) {
  const res = await fetch(`${consoleOrigin}/api/property-sync`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ action, runId }),
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { action, status: res.status, body };
}

let failed = false;
for (const action of ["installs", "citations"]) {
  let outcome;
  try {
    outcome = await run(action);
  } catch {
    console.error(`property-conversions-sync: ${action}: the console could not be reached; nothing was recorded`);
    failed = true;
    continue;
  }
  const body = outcome.body;
  if (outcome.status < 200 || outcome.status >= 300 || body === null || body.ok !== true) {
    const reason = body && typeof body === "object" ? body.reason ?? "http_error" : "http_error";
    const error = body && typeof body === "object" ? body.error ?? "" : "";
    console.error(`property-conversions-sync: ${action}: HTTP ${outcome.status} ${reason} ${error}`.trim());
    failed = true;
    continue;
  }
  if (Array.isArray(body.errors) && body.errors.length > 0) {
    console.error(`property-conversions-sync: ${action}: ${body.errors.length} error(s)`);
    for (const error of body.errors) console.error(`  - ${error}`);
    failed = true;
  }
  console.log(
    JSON.stringify({
      action,
      status: outcome.status,
      runId: body.runId,
      written: body.written,
      skipped: body.skipped,
      errors: body.errors,
    }),
  );
}

if (failed) process.exit(1);

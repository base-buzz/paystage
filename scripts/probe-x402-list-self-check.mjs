#!/usr/bin/env node
/**
 * #1564 / R547 / #1597 — capture PayStage's own read of x402-list's 14 published compliance checks.
 *
 *   node scripts/probe-x402-list-self-check.mjs            # probe the seven paid routes, write the capture
 *   node scripts/probe-x402-list-self-check.mjs --dry      # probe and print, write nothing
 *   node scripts/probe-x402-list-self-check.mjs --no-listing  # skip x402-list's own service search
 *
 * Each of the seven paid routes is called twice with the same request and no payment; the 402
 * envelope is decoded from the `payment-required` response header (x402 v2 delivers it there, not
 * in the body). The 14 ids/labels are x402-list's published checks, read once from its service JSON
 * and frozen in `scripts/lib/x402-list-self-check.mjs`. "402 terms unchanged since <date>" is NOT
 * one of the 14 checks and is recorded separately.
 *
 * What this NEVER does: write x402-list's own grade into our result, or claim it graded us. The
 * listing block is x402-list's record of PayStage, attributed, and the self-check is ours.
 *
 * The capture is dated and never rewritten in place: a changed envelope is a failure the guard
 * reports, not something this script hides by re-running.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  API_BASE,
  CHECK_IDS,
  CHECK_LABELS,
  NETWORK,
  PAID_ROUTES,
  PAY_TO,
  SELF_CHECK_SCHEMA,
  TERMS_UNCHANGED,
  USDC,
  X402_LIST_CHECKS_SOURCE,
  X402_LIST_SERVICE_URL,
  X402_LIST_SERVICES_API,
  X402_LIST_SITE,
  captureRoute,
  listingLine,
  validateCapture,
} from "./lib/x402-list-self-check.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const DRY = argv.includes("--dry");
const NO_LISTING = argv.includes("--no-listing");
const OUT = resolve(join(ROOT, "apps/console/src/lib/x402-list-self-check.generated.json"));
const UA = "PayStageResearch/1.0 (+https://paystage.xyz; #1564 x402-list self-check)";
const ATTRIBUTION = "Data: x402-list.com (CC BY 4.0)";

async function call(route) {
  const response = await fetch(`${API_BASE}${route.path}`, {
    method: route.method,
    headers: { "user-agent": UA },
  });
  const header = response.headers.get("payment-required");
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, header, body };
}

/** x402-list's own record of PayStage: listed or not, and its own grade when it publishes one. */
async function readListing() {
  const checkedOn = new Date().toISOString().slice(0, 10);
  try {
    const search = await fetch(`${X402_LIST_SERVICES_API}?search=paystage`, { headers: { "user-agent": UA } });
    if (!search.ok) throw new Error(`${X402_LIST_SERVICES_API} answered HTTP ${search.status}`);
    const body = await search.json();
    const rows = Array.isArray(body?.data) ? body.data : [];
    const ours = rows.find((row) => row?.slug === "paystage") ?? null;
    const listing = {
      read: true,
      checkedOn,
      source: X402_LIST_SERVICES_API,
      attribution: ATTRIBUTION,
      search: `${X402_LIST_SERVICES_API}?search=paystage`,
      searchResult: `${rows.length} result${rows.length === 1 ? "" : "s"}`,
      listed: Boolean(ours),
      url: X402_LIST_SERVICE_URL,
      grade: ours?.assessment?.compliance_grade ?? null,
      passed: ours?.assessment?.compliance_passed ?? null,
      total: ours?.assessment?.compliance_total ?? null,
      failedChecks: Array.isArray(ours?.assessment?.compliance_failed_checks)
        ? ours.assessment.compliance_failed_checks.map(String)
        : null,
      envelopeCapturedAt: ours?.assessment?.compliance_staleness?.envelope_captured_at ?? null,
      lastSuccessAt: ours?.assessment?.compliance_staleness?.last_success_at ?? null,
      gradeNote: "x402-list's own compliance field for its listing of PayStage, carried as published; it is not our self-check.",
    };
    return { ...listing, line: listingLine(listing) };
  } catch (error) {
    const listing = { read: false, checkedOn, source: X402_LIST_SERVICES_API, error: String(error?.message ?? error) };
    return { ...listing, line: listingLine(listing) };
  }
}

const startedAt = new Date();
const routes = [];
for (const route of PAID_ROUTES) {
  const first = await call(route);
  const second = await call(route);
  routes.push(captureRoute({ ...route, first, second }));
}

const listing = NO_LISTING
  ? { read: false, error: "not read (--no-listing)", line: listingLine({ read: false, error: "not read (--no-listing)" }) }
  : await readListing();

const failures = routes.flatMap((route) => [
  ...route.failed.map((id) => `${route.path} ${id}`),
  ...route.secondFailed.map((id) => `${route.path} second call ${id}`),
  ...(route.byteIdentical ? [] : [`${route.path} two calls differ`]),
  ...(route.statusFirst === 402 && route.statusSecond === 402 ? [] : [`${route.path} status ${route.statusFirst}/${route.statusSecond}`]),
]);

const at = startedAt.toISOString();
const capture = {
  schema: SELF_CHECK_SCHEMA,
  at,
  readOn: at.slice(0, 10),
  readAt: at,
  source: {
    list: X402_LIST_SITE,
    checks: X402_LIST_CHECKS_SOURCE,
    labelsReadOn: listing.checkedOn,
    attribution: ATTRIBUTION,
    note: `The 14 check ids/labels are x402-list's published assessment.compliance.checks (${X402_LIST_CHECKS_SOURCE}); each result is our reading of that label against our seven paid routes at ${API_BASE}. The checklist is our self-check, not a directory grade.`,
  },
  method: {
    ids: [...CHECK_IDS],
    labels: [...CHECK_LABELS],
    termsUnchanged: {
      ...TERMS_UNCHANGED,
      date: listing.envelopeCapturedAt ?? "unlisted",
      note: `"${TERMS_UNCHANGED.statement} <date>" is a dated statement printed below x402-list's checklist, not one of the 14 scored checks; its date is ${TERMS_UNCHANGED.dateField}.`,
    },
  },
  routes,
  summary: {
    routes: routes.length,
    all14: routes.filter((route) => route.passed === route.total).length,
    failures,
    minPassed: Math.min(...routes.map((route) => route.passed)),
    termsUnchangedCounted: false,
  },
  listing,
  termsUnchangedCaveat: `"402 terms unchanged since" is not one of x402-list's 14 scored checks: it is a dated statement whose date is ${TERMS_UNCHANGED.dateField}, and it is not counted in 14/14. Our half of it is that our two calls per route are byte-identical (envelope sha256 recorded per route); x402-list's historical monitor capture is theirs${listing.envelopeCapturedAt ? ` (envelope_captured_at ${listing.envelopeCapturedAt})` : ""}.`,
  note: `Our seven paid routes (POST /v1/evaluate_mcp_payment, POST /v1/paid/evaluate_mcp_payment, POST /v1/evaluate_outstanding_auths, GET /v1/gleif/entity, POST /v1/intel402/seller, POST /v1/intel402/category, POST /v1/intel402/cost) read against x402-list's 14 published checks, two 402 calls each, no payment. Base mainnet USDC ${USDC}, payTo ${PAY_TO} on ${NETWORK}.`,
};

const problems = validateCapture(capture);
if (problems.length > 0) {
  console.error(`capture is invalid (${problems.length}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
}

if (DRY) {
  console.log(JSON.stringify({ summary: capture.summary, listing: capture.listing.line, routes: routes.map((r) => `${r.method} ${r.path} ${r.statusFirst}/${r.statusSecond} ${r.passed}/${r.total} ${r.byteIdentical ? "identical" : "CHANGED"}`) }, null, 2));
} else {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(capture, null, 1)}\n`);
  console.log(`wrote ${OUT}`);
  console.log(`${capture.summary.all14}/${capture.summary.routes} routes pass 14/14 · ${capture.summary.failures.length} failure(s)`);
}

process.exit(problems.length > 0 || failures.length > 0 ? 1 : 0);

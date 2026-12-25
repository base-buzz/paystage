#!/usr/bin/env node
/**
 * #1564 / R547 / #1597 / #1613 — guard PayStage's own read of x402-list's 14 published compliance checks.
 *
 *   node scripts/check-x402-list-self-check.mjs                 # re-probe the seven paid routes and compare
 *   node scripts/check-x402-list-self-check.mjs --artifact-only # offline: capture, labels, page copy
 *
 * The default run calls each of the seven paid routes twice (no payment), re-reads the 14 checks
 * from the 402 header, and FAILS (exit 1) if any of the 14 fails, if the two calls are not
 * byte-identical, or if any amount/payTo/asset/network/scheme/extra/status/sha changed from the
 * recorded capture. It never rewrites the capture.
 *
 * The offline run proves the committed capture re-derives from the frozen 14 labels and the
 * seven-route table, that "terms unchanged" is stored as NOT one of the checks, and that the page
 * renders the 14 labels, the seven amounts and payTo, the read date, the check-14 caveat and the
 * listing line without claiming x402-list graded us.
 *
 * Exit 0 green · 1 a failure or a change · 2 an input is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  API_BASE,
  CHECK_IDS,
  CHECK_LABELS,
  PAID_ROUTES,
  SELF_CHECK_SCHEMA,
  captureRoute,
  diffRoute,
  validateCapture,
} from "./lib/x402-list-self-check.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const ARTIFACT_ONLY = argv.includes("--artifact-only");
const AS_JSON = argv.includes("--json");
const CAPTURE = resolve(join(ROOT, "apps/console/src/lib/x402-list-self-check.generated.json"));
const COMPONENT = resolve(join(ROOT, "apps/console/src/components/board-site/X402ListSelfCheck.tsx"));
const PAGE = resolve(join(ROOT, "apps/console/src/app/board-site/sellers/page.tsx"));
const UA = "PayStageResearch/1.0 (+https://paystage.xyz; #1564 x402-list self-check)";

const problems = [];
const fail = (message) => problems.push(message);

if (!existsSync(CAPTURE)) {
  console.error(`x402-list self-check: capture ${CAPTURE} is missing`);
  process.exit(2);
}
let capture;
try {
  capture = JSON.parse(readFileSync(CAPTURE, "utf8"));
} catch (error) {
  console.error(`x402-list self-check: capture is unreadable (${error.message})`);
  process.exit(2);
}

// 1. The capture re-derives from the frozen labels and the seven-route table.
problems.push(...validateCapture(capture));
if (capture.schema !== SELF_CHECK_SCHEMA) fail(`schema ${capture.schema} is not ${SELF_CHECK_SCHEMA}`);
if (capture.method?.ids?.join(",") !== CHECK_IDS.join(",")) fail("capture check ids are not the 14 published ids");
if (capture.method?.labels?.join("|") !== CHECK_LABELS.join("|")) fail("capture labels are not the 14 published labels");

// 2. The page renders every required piece from the capture, and claims no directory grade.
let component = "";
let page = "";
try {
  component = readFileSync(COMPONENT, "utf8");
  page = readFileSync(PAGE, "utf8");
} catch (error) {
  fail(`the page source is unreadable (${error.message})`);
}
if (component) {
  for (const marker of [
    "data-paystage-x402-list-self-check",
    "data-paystage-x402-list-read-date",
    "data-paystage-x402-list-listing",
    "data-paystage-x402-list-labels",
    "data-paystage-x402-list-routes",
    "data-paystage-x402-list-terms-unchanged",
    "data-paystage-x402-list-caveat",
    "data-route-amount",
    "data-route-payto",
  ]) {
    if (!component.includes(marker)) fail(`the self-check component does not render ${marker}`);
  }
  if (!/SELF_CHECK\.method\.labels\.map/.test(component)) fail("the component does not list the 14 labels from the capture");
  if (!/SELF_CHECK\.routes\.map/.test(component)) fail("the component does not render the seven routes from the capture");
  for (const forbidden of [/\bgraded us\b/i, /x402-list (?:confirms|verifies) (?:our|us)/i, /independent verification(?! of)/i]) {
    if (forbidden.test(component.replace(/not independent verification/gi, ""))) {
      fail(`the component claims more than a self-check (${forbidden})`);
    }
  }
  if (!/not (?:that|our) grade|not a directory grade/i.test(component)) fail("the component does not say the result is not a directory grade");
}
if (page && !page.includes("<X402ListSelfCheck />")) fail("the sellers page does not render X402ListSelfCheck");

// 3. Live: re-probe the seven paid routes twice each and compare with the capture.
const live = [];
if (!ARTIFACT_ONLY) {
  for (const route of PAID_ROUTES) {
    let first;
    let second;
    try {
      const call = async () => {
        const response = await fetch(`${API_BASE}${route.path}`, { method: route.method, headers: { "user-agent": UA } });
        const header = response.headers.get("payment-required");
        let body = null;
        try {
          body = await response.json();
        } catch {
          body = null;
        }
        return { status: response.status, header, body };
      };
      first = await call();
      second = await call();
    } catch (error) {
      fail(`${route.method} ${route.path} is unreachable (${error?.message ?? error})`);
      continue;
    }
    const observed = captureRoute({ ...route, first, second });
    live.push({ path: route.path, passed: observed.passed, total: observed.total, byteIdentical: observed.byteIdentical });
    for (const id of observed.failed) fail(`${route.path} fails check ${id}`);
    for (const id of observed.secondFailed) fail(`${route.path} second call fails check ${id}`);
    if (observed.statusFirst !== 402 || observed.statusSecond !== 402) {
      fail(`${route.path} answered ${observed.statusFirst}/${observed.statusSecond}, expected 402/402`);
    }
    if (!observed.byteIdentical) fail(`${route.path} two calls are not byte-identical`);
    const recorded = capture.routes?.find((row) => row.path === route.path);
    if (!recorded) fail(`${route.path} is not in the capture`);
    else for (const change of diffRoute(recorded, observed)) fail(`${route.path} changed — ${change}`);
  }
}

if (AS_JSON) {
  console.log(JSON.stringify({ ok: problems.length === 0, artifactOnly: ARTIFACT_ONLY, live, problems }, null, 2));
} else if (problems.length === 0) {
  console.log(
    `x402-list self-check OK${ARTIFACT_ONLY ? " (artifact only)" : `: ${capture.summary.routes} routes · 402/402 · ${capture.summary.all14}/${capture.summary.routes} × 14/14 · byte-identical · unchanged`} · read ${capture.readOn}`,
  );
} else {
  console.error(`x402-list self-check FAILED (${problems.length}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
}
process.exit(problems.length === 0 ? 0 : 1);

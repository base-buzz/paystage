/**
 * #1564: our x402-list self-check, offline.
 *
 * Fixtures inject the 402 header and body, so no socket is opened: the 14 checks pass on a v2
 * envelope, a missing header or a version-1 payload fails the checks it should, a changed
 * amount/payTo/second-call envelope is reported as a change, and a capture that drifts from the
 * frozen 14 labels or claims x402-list graded us is refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHECK_IDS,
  CHECK_LABELS,
  PAID_ROUTES,
  PAY_TO,
  SELF_CHECK_SCHEMA,
  TERMS_UNCHANGED,
  USDC,
  captureRoute,
  decodePaymentRequired,
  diffRoute,
  evaluateChecks,
  listingLine,
  sha256,
  validateCapture,
} from "./lib/x402-list-self-check.mjs";

const URL = "https://api.paystage.xyz/v1/intel402/cost";
const RESOURCE = { url: URL, description: "fixture", mimeType: "" };
const EXACT = {
  scheme: "exact",
  network: "eip155:8453",
  amount: "10000",
  asset: USDC,
  payTo: PAY_TO,
  maxTimeoutSeconds: 300,
  extra: { name: "USD Coin", version: "2" },
};
const BATCH = {
  scheme: "batch-settlement",
  network: "eip155:8453",
  amount: "10000",
  asset: USDC,
  payTo: PAY_TO,
  maxTimeoutSeconds: 300,
  extra: { name: "USD Coin", version: "2", channel: "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003", receiverAuthorizer: PAY_TO, withdrawDelay: 900, minDeposit: "100000" },
};

function header(payload) {
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

function v2(overrides = {}) {
  return { x402Version: 2, error: "Payment required", resource: RESOURCE, accepts: [EXACT, BATCH], ...overrides };
}

const observation = (payload = v2(), { status = 402, body = { error: "Payment required" } } = {}) => ({
  status,
  header: header(payload),
  body,
});

test("the 14 published ids and labels are frozen in x402-list's order", () => {
  assert.equal(CHECK_IDS.length, 14);
  assert.equal(CHECK_LABELS.length, 14);
  assert.equal(CHECK_IDS[0], "payload_captured");
  assert.equal(CHECK_IDS[13], "version_channel_coherent");
  assert.equal(CHECK_LABELS[0], "402 payload captured");
  assert.match(CHECK_LABELS[13], /payment-required header/);
  assert.equal(new Set(CHECK_IDS).size, 14);
});

test("the seven paid routes carry their expected atomic amounts", () => {
  assert.deepEqual(
    PAID_ROUTES.map((route) => route.amount),
    ["2000", "2000", "2000", "50000", "20000", "30000", "10000"],
  );
  assert.equal(PAID_ROUTES.length, 7);
});

test("a v2 header envelope passes all 14 checks", () => {
  const result = evaluateChecks({ header: header(v2()), status: 402, url: URL, body: { error: "Payment required" } });
  assert.deepEqual(result.failed, []);
  assert.equal(result.passed, 14);
  assert.equal(result.accepts.length, 2);
});

test("a missing header fails payload and channel checks, never throws", () => {
  const result = evaluateChecks({ header: null, status: 402, url: URL, body: null });
  // Only `transport_https` is independent of the envelope: the route is HTTPS whatever the header says.
  assert.equal(result.passed, 1);
  assert.deepEqual(result.checks.filter((c) => c.ok).map((c) => c.id), ["transport_https"]);
  assert.ok(result.failed.includes("payload_captured"));
  assert.ok(result.failed.includes("version_channel_coherent"));
  assert.equal(result.error, "no payment-required header");
});

test("a v1 payload in the body fails version and channel coherence", () => {
  const body = { x402Version: 1, accepts: [EXACT] };
  const result = evaluateChecks({ header: header(body), status: 200, url: URL, body });
  assert.ok(result.failed.includes("x402_version_current"));
  assert.ok(result.failed.includes("version_channel_coherent"));
});

test("a malformed accept fails the named checks", () => {
  const bad = { ...EXACT, network: "base-mainnet", amount: "0", asset: "0xnope", payTo: "0x123", extra: {} };
  const result = evaluateChecks({ header: header(v2({ accepts: [bad] })), status: 402, url: URL, body: {} });
  for (const id of ["payto_shape", "price_sane", "asset_declared", "network_caip2", "eip712_domain_extra"]) {
    assert.ok(result.failed.includes(id), `${id} should fail`);
  }
  assert.ok(!result.failed.includes("scheme_declared"));
});

test("an http url fails transport_https", () => {
  const result = evaluateChecks({ header: header(v2()), status: 402, url: "http://api.paystage.xyz/x", body: {} });
  assert.ok(result.failed.includes("transport_https"));
});

test("decodePaymentRequired refuses a non-base64/JSON header", () => {
  assert.equal(decodePaymentRequired("!!!").payload, null);
  assert.equal(decodePaymentRequired(Buffer.from("not json").toString("base64")).error, "header does not decode to JSON");
});

test("captureRoute records both calls, the sha and byte identity", () => {
  const first = observation();
  const second = observation();
  const row = captureRoute({ method: "POST", path: "/v1/intel402/cost", first, second });
  assert.equal(row.passed, 14);
  assert.equal(row.byteIdentical, true);
  assert.equal(row.envelopeSha256, sha256(first.header));
  assert.equal(row.accepts[0].amount, "10000");
  assert.equal(row.accepts[1].scheme, "batch-settlement");
});

test("diffRoute reports a changed amount, payTo and a moved second-call envelope", () => {
  const recorded = captureRoute({ method: "POST", path: "/v1/intel402/cost", first: observation(), second: observation() });
  const changedPayload = v2({ accepts: [{ ...EXACT, amount: "20000", payTo: "0x0000000000000000000000000000000000000001" }, BATCH] });
  const observed = captureRoute({
    method: "POST",
    path: "/v1/intel402/cost",
    first: observation(changedPayload),
    second: observation(v2({ accepts: [EXACT] })),
  });
  const changes = diffRoute(recorded, observed);
  assert.ok(changes.some((line) => line.startsWith("accepts:")));
  assert.ok(changes.some((line) => line.startsWith("envelope sha256:")));
  assert.ok(changes.some((line) => line.includes("byte-identical")));
  assert.deepEqual(diffRoute(recorded, recorded), []);
});

test("listingLine states x402-list's own grade beside ours, or that it is not listed", () => {
  const listed = listingLine({ read: true, listed: true, checkedOn: "2026-12-25", url: "https://x402-list.com/services/paystage", grade: "A", passed: 14, total: 14 });
  assert.match(listed, /listed in x402-list/);
  assert.match(listed, /its field/);
  assert.match(listed, /not that grade/);
  const missing = listingLine({ read: true, listed: false, checkedOn: "2026-12-25", searchResult: "0 results" });
  assert.match(missing, /not in x402-list/);
  assert.match(missing, /not a directory grade/);
  const unread = listingLine({ read: false, error: "HTTP 503" });
  assert.match(unread, /could not be read/);
});

function validCapture() {
  const routes = PAID_ROUTES.map((route) => {
    const first = observation(v2({ resource: { ...RESOURCE, url: `https://api.paystage.xyz${route.path}` }, accepts: [{ ...EXACT, amount: route.amount }, { ...BATCH, amount: route.amount }] }));
    return captureRoute({ ...route, first, second: first });
  });
  return {
    schema: SELF_CHECK_SCHEMA,
    at: "2026-12-25T22:15:20.538Z",
    readOn: "2026-12-25",
    method: {
      ids: [...CHECK_IDS],
      labels: [...CHECK_LABELS],
      termsUnchanged: { ...TERMS_UNCHANGED, date: "2026-12-18" },
    },
    routes,
    summary: { routes: 7, all14: 7, failures: [], minPassed: 14, termsUnchangedCounted: false },
    listing: { read: true, listed: true, line: "PayStage is listed in x402-list … not that grade." },
    termsUnchangedCaveat: '"402 terms unchanged since" is not one of x402-list\'s 14 scored checks: it is a dated statement.',
    note: "fixture",
  };
}

test("validateCapture accepts a capture that re-derives", () => {
  assert.deepEqual(validateCapture(validCapture()), []);
});

test("validateCapture refuses a drifted label list, a counted check 14, a changed amount and a grade claim", () => {
  const labels = validCapture();
  labels.method.labels = labels.method.labels.map((label, index) => (index === 3 ? "payTo somewhere" : label));
  assert.ok(validateCapture(labels).some((p) => p.includes("method.labels")));

  const counted = validCapture();
  counted.method.termsUnchanged = { ...counted.method.termsUnchanged, isCheck: true, countedInChecks: true };
  const countedProblems = validateCapture(counted);
  assert.ok(countedProblems.some((p) => p.includes("not a check")));
  assert.ok(countedProblems.some((p) => p.includes("not be counted")));

  const amount = validCapture();
  amount.routes[0].accepts[0].amount = "999";
  assert.ok(validateCapture(amount).some((p) => p.includes("amount")));

  const grade = validCapture();
  grade.note = "x402-list graded us A";
  assert.ok(validateCapture(grade).some((p) => p.includes("graded or verified us")));
});

test("validateCapture refuses a route with a failed check or a non-identical second call", () => {
  const capture = validCapture();
  capture.routes[2].passed = 13;
  capture.routes[2].failed = ["price_sane"];
  capture.routes[4].byteIdentical = false;
  const problems = validateCapture(capture);
  assert.ok(problems.some((p) => p.includes("passed 13/14")));
  assert.ok(problems.some((p) => p.includes("not byte-identical")));
});

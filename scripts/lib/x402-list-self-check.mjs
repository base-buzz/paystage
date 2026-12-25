/**
 * #1564 / R547 / #1597 — PayStage's own read of x402-list's 14 published compliance checks.
 *
 * Shared by the probe (`scripts/probe-x402-list-self-check.mjs`), the offline guard
 * (`scripts/check-x402-list-self-check.mjs`) and its tests, so the page, the capture and the check
 * cannot drift apart.
 *
 * The 14 ids/labels are x402-list's `assessment.compliance.checks` on its service JSON
 * (`https://x402-list.com/api/v1/services/x402pulse`, read 2026-12-25): `payload_captured` first and
 * `version_channel_coherent` last. "402 terms unchanged since <date>" is NOT one of the 14 checks:
 * it is a dated statement printed below the list whose date is
 * `assessment.compliance.staleness.envelope_captured_at`, and it is never counted in 14/14.
 *
 * Each check here is OUR reading of x402-list's published label against our own seven paid routes.
 * It is a self-check, never a directory grade: x402-list's grade is x402-list's own field.
 */
import { createHash } from "node:crypto";

export const SELF_CHECK_SCHEMA = "paystage-x402-list-self-check/v1";
export const API_BASE = "https://api.paystage.xyz";
export const X402_LIST_SITE = "https://x402-list.com";
export const X402_LIST_SERVICE_URL = "https://x402-list.com/services/paystage";
export const X402_LIST_SERVICES_API = "https://x402-list.com/api/v1/services";
export const X402_LIST_CHECKS_SOURCE = "https://x402-list.com/api/v1/services/x402pulse";
export const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const PAY_TO = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";
export const NETWORK = "eip155:8453";

/** The 14 scored checks, in x402-list's published order. */
export const CHECK_IDS = Object.freeze([
  "payload_captured",
  "accepts_present",
  "payto_recoverable",
  "payto_conformant",
  "payto_shape",
  "price_present",
  "price_sane",
  "asset_declared",
  "network_caip2",
  "scheme_declared",
  "transport_https",
  "x402_version_current",
  "eip712_domain_extra",
  "version_channel_coherent",
]);

export const CHECK_LABELS = Object.freeze([
  "402 payload captured",
  "accepts[] array present",
  "payTo address recoverable",
  "payTo at accepts[0].payTo (conformant shape)",
  "payTo is a valid on-chain address",
  "atomic price declared",
  "atomic price in a sane range",
  "asset (token) address declared",
  "network resolves to CAIP-2",
  "payment scheme declared",
  "served over HTTPS",
  "declares the current x402 version (2)",
  "EIP-712 domain parameters present on every EVM entry",
  "x402 v2 envelope delivered in the payment-required header",
]);

/** The seven paid routes and their expected exact-accept amount in atomic USDC (6 decimals). */
export const PAID_ROUTES = Object.freeze([
  { method: "POST", path: "/v1/evaluate_mcp_payment", amount: "2000" },
  { method: "POST", path: "/v1/paid/evaluate_mcp_payment", amount: "2000" },
  { method: "POST", path: "/v1/evaluate_outstanding_auths", amount: "2000" },
  { method: "GET", path: "/v1/gleif/entity", amount: "50000" },
  { method: "POST", path: "/v1/intel402/seller", amount: "20000" },
  { method: "POST", path: "/v1/intel402/category", amount: "30000" },
  { method: "POST", path: "/v1/intel402/cost", amount: "10000" },
]);

export const TERMS_UNCHANGED = Object.freeze({
  statement: "402 terms unchanged since",
  dateField: "assessment.compliance.staleness.envelope_captured_at",
  isCheck: false,
  countedInChecks: false,
});

const EVM = /^0x[0-9a-fA-F]{40}$/;
const CAIP2 = /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,64}$/;
const PRICE_SANE_MAX = 1_000_000_000; // $1,000 at 6 decimals

export function sha256(text) {
  return createHash("sha256").update(String(text)).digest("hex");
}

/** Decode the base64 `payment-required` header into the x402 v2 payload. */
export function decodePaymentRequired(header) {
  if (!header || typeof header !== "string") return { payload: null, error: "no payment-required header" };
  let text;
  try {
    text = Buffer.from(header, "base64").toString("utf8");
  } catch {
    return { payload: null, error: "header is not base64" };
  }
  try {
    const payload = JSON.parse(text);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { payload: null, error: "header is not a JSON object" };
    }
    return { payload, error: null };
  } catch {
    return { payload: null, error: "header does not decode to JSON" };
  }
}

/**
 * Run our reading of the 14 published checks against one 402 observation.
 *
 * `header` is the raw `payment-required` value, `status` the HTTP status, `url` the route URL and
 * `body` the parsed response body (x402 v2 must deliver the envelope in the header, not the body).
 */
export function evaluateChecks({ header, status, url, body } = {}) {
  const { payload, error } = decodePaymentRequired(header);
  const accepts = Array.isArray(payload?.accepts) ? payload.accepts : [];
  const first = accepts[0];
  const evm = accepts.filter((a) => typeof a?.network === "string" && a.network.startsWith("eip155:"));
  const every = (predicate) => accepts.length > 0 && accepts.every(predicate);
  const results = {
    payload_captured: Boolean(payload) && Array.isArray(payload?.accepts) && Boolean(payload?.resource),
    accepts_present: accepts.length > 0,
    payto_recoverable: typeof first?.payTo === "string" && first.payTo.length > 0,
    payto_conformant: accepts.length > 0 && accepts.every((a) => a?.payTo === first?.payTo),
    payto_shape: EVM.test(String(first?.payTo ?? "")),
    price_present: every((a) => /^\d+$/.test(String(a?.amount ?? ""))),
    price_sane: every((a) => {
      const n = Number(a?.amount);
      return Number.isSafeInteger(n) && n > 0 && n <= PRICE_SANE_MAX;
    }),
    asset_declared: every((a) => EVM.test(String(a?.asset ?? ""))),
    network_caip2: every((a) => CAIP2.test(String(a?.network ?? ""))),
    scheme_declared: every((a) => typeof a?.scheme === "string" && a.scheme.length > 0),
    transport_https: typeof url === "string" && url.startsWith("https://"),
    x402_version_current: payload?.x402Version === 2,
    eip712_domain_extra:
      evm.length > 0 &&
      evm.every(
        (a) =>
          typeof a?.extra?.name === "string" &&
          a.extra.name.length > 0 &&
          typeof a?.extra?.version === "string" &&
          a.extra.version.length > 0,
      ),
    version_channel_coherent:
      status === 402 &&
      Boolean(header) &&
      payload?.x402Version === 2 &&
      !Array.isArray(body?.accepts),
  };
  const checks = CHECK_IDS.map((id, index) => ({ id, label: CHECK_LABELS[index], ok: Boolean(results[id]) }));
  const failed = checks.filter((c) => !c.ok).map((c) => c.id);
  return {
    payload,
    error,
    accepts,
    checks,
    passed: checks.length - failed.length,
    total: checks.length,
    failed,
  };
}

function acceptRecord(accept) {
  const record = {
    scheme: accept?.scheme ?? null,
    network: accept?.network ?? null,
    amount: accept?.amount ?? null,
    asset: accept?.asset ?? null,
    payTo: accept?.payTo ?? null,
    maxTimeoutSeconds: Number.isInteger(accept?.maxTimeoutSeconds) ? accept.maxTimeoutSeconds : null,
    extraName: typeof accept?.extra?.name === "string" ? accept.extra.name : null,
    extraVersion: typeof accept?.extra?.version === "string" ? accept.extra.version : null,
  };
  for (const key of ["channel", "receiverAuthorizer", "withdrawDelay", "minDeposit"]) {
    const value = accept?.extra?.[key];
    if (typeof value === "string" || Number.isInteger(value)) record[key] = value;
  }
  return record;
}

/**
 * Turn one route's two 402 observations into the row the capture stores.
 *
 * `first`/`second` are `{ status, header, body }`; both calls use the same request. `byteIdentical`
 * is the check-14 half we can own: our envelope did not move between two calls.
 */
export function captureRoute({ method, path, first, second }) {
  const url = `${API_BASE}${path}`;
  const evaluated = evaluateChecks({ header: first?.header, status: first?.status, url, body: first?.body });
  const secondEvaluated = evaluateChecks({ header: second?.header, status: second?.status, url, body: second?.body });
  return {
    path,
    method,
    url,
    statusFirst: first?.status ?? null,
    statusSecond: second?.status ?? null,
    headerName: "payment-required",
    x402Version: evaluated.payload?.x402Version ?? null,
    accepts: evaluated.accepts.map(acceptRecord),
    checks: evaluated.checks,
    passed: evaluated.passed,
    total: evaluated.total,
    failed: evaluated.failed,
    envelopeSha256: first?.header ? sha256(first.header) : null,
    secondEnvelopeSha256: second?.header ? sha256(second.header) : null,
    byteIdentical: Boolean(first?.header) && first.header === second?.header,
    secondFailed: secondEvaluated.failed,
  };
}

/**
 * Every difference between the recorded row and a fresh observation, as readable lines.
 *
 * A change is a failure: a price, payTo, asset, network, scheme, extra field, status or check
 * outcome that moved means the self-check no longer describes the routes, and the capture must be
 * re-read (and the change explained) before it is green again.
 */
export function diffRoute(recorded, observed) {
  const changes = [];
  const compare = (label, a, b) => {
    const left = JSON.stringify(a);
    const right = JSON.stringify(b);
    if (left !== right) changes.push(`${label}: recorded ${left} · now ${right}`);
  };
  compare("status first call", recorded?.statusFirst, observed?.statusFirst);
  compare("status second call", recorded?.statusSecond, observed?.statusSecond);
  compare("x402 version", recorded?.x402Version, observed?.x402Version);
  compare("accepts", recorded?.accepts, observed?.accepts);
  compare("failed checks", recorded?.failed, observed?.failed);
  compare("second call failed checks", recorded?.secondFailed, observed?.secondFailed);
  compare("envelope sha256", recorded?.envelopeSha256, observed?.envelopeSha256);
  if (recorded?.byteIdentical !== observed?.byteIdentical) {
    changes.push(`two calls byte-identical: recorded ${recorded?.byteIdentical} · now ${observed?.byteIdentical}`);
  }
  return changes;
}

/** The listing line: x402-list's own record of PayStage, attributed and never merged with our grade. */
export function listingLine(listing) {
  if (!listing || listing.read !== true) {
    return `x402-list's service search could not be read from here (${listing?.error ?? "unreadable"}); our self-check is independent of it and is not a directory grade.`;
  }
  if (!listing.listed) {
    return `PayStage is not in x402-list: ${listing.searchResult ?? "0 results"} for "paystage" on ${listing.checkedOn}. Our checklist is our reading of its public checks, not a directory grade.`;
  }
  const own =
    typeof listing.grade === "string"
      ? `x402-list's own record shows grade ${listing.grade} (${listing.passed}/${listing.total} checks, its field, read ${listing.checkedOn})`
      : `listed, with no compliance grade published yet (read ${listing.checkedOn})`;
  return `PayStage is listed in x402-list at ${listing.url}: ${own}. The 7 × 14/14 above is our own self-check, not that grade.`;
}

/** Offline validation of a capture against the frozen 14 labels and the seven-route table. */
export function validateCapture(capture) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!capture || typeof capture !== "object") return ["capture is not an object"];
  if (capture.schema !== SELF_CHECK_SCHEMA) fail(`schema ${JSON.stringify(capture.schema)} is not ${SELF_CHECK_SCHEMA}`);
  if (typeof capture.at !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(capture.at)) fail("capture has no ISO read time");
  if (capture.readOn !== String(capture.at).slice(0, 10)) fail(`readOn ${capture.readOn} does not match at ${capture.at}`);
  const method = capture.method ?? {};
  if (!Array.isArray(method.ids) || method.ids.length !== CHECK_IDS.length) fail(`method.ids must list all ${CHECK_IDS.length} check ids`);
  else if (method.ids.join(",") !== CHECK_IDS.join(",")) fail("method.ids does not match the published check order");
  if (!Array.isArray(method.labels) || method.labels.length !== CHECK_LABELS.length) {
    fail(`method.labels must list all ${CHECK_LABELS.length} labels`);
  } else if (method.labels.join("|") !== CHECK_LABELS.join("|")) {
    fail("method.labels does not match the 14 published labels");
  }
  if (method.termsUnchanged?.isCheck !== false) fail("terms unchanged must be recorded as not a check");
  if (method.termsUnchanged?.countedInChecks !== false) fail("terms unchanged must not be counted in 14/14");
  if (method.termsUnchanged?.dateField !== TERMS_UNCHANGED.dateField) fail("terms unchanged must name its date field");
  const routes = Array.isArray(capture.routes) ? capture.routes : [];
  if (routes.length !== PAID_ROUTES.length) fail(`capture has ${routes.length} routes, expected ${PAID_ROUTES.length}`);
  for (const expected of PAID_ROUTES) {
    const route = routes.find((row) => row.path === expected.path);
    if (!route) {
      fail(`missing route ${expected.path}`);
      continue;
    }
    if (route.method !== expected.method) fail(`${expected.path} method ${route.method} != ${expected.method}`);
    const exact = route.accepts?.[0];
    if (exact?.amount !== expected.amount) fail(`${expected.path} amount ${exact?.amount} != ${expected.amount}`);
    if (exact?.payTo !== PAY_TO) fail(`${expected.path} payTo ${exact?.payTo} != ${PAY_TO}`);
    if (exact?.asset !== USDC) fail(`${expected.path} asset ${exact?.asset} != ${USDC}`);
    if (exact?.network !== NETWORK) fail(`${expected.path} network ${exact?.network} != ${NETWORK}`);
    if (route.passed !== CHECK_IDS.length) fail(`${expected.path} passed ${route.passed}/${route.total}, expected ${CHECK_IDS.length}`);
    if (Array.isArray(route.failed) && route.failed.length > 0) fail(`${expected.path} failed ${route.failed.join(",")}`);
    if (route.byteIdentical !== true) fail(`${expected.path} two calls are not byte-identical`);
    if (!Array.isArray(route.checks) || route.checks.length !== CHECK_IDS.length) fail(`${expected.path} does not store all 14 check results`);
  }
  const summary = capture.summary ?? {};
  if (summary.routes !== PAID_ROUTES.length) fail(`summary.routes ${summary.routes} != ${PAID_ROUTES.length}`);
  if (summary.all14 !== PAID_ROUTES.length) fail(`summary.all14 ${summary.all14} != ${PAID_ROUTES.length}`);
  if (!Array.isArray(summary.failures) || summary.failures.length > 0) fail("summary records failures");
  if (!capture.listing || typeof capture.listing.line !== "string" || capture.listing.line.length === 0) {
    fail("capture has no listing line");
  }
  if (typeof capture.termsUnchangedCaveat !== "string" || !/not one of (?:x402-list(?:\u2019s|'s) )?14/i.test(capture.termsUnchangedCaveat)) {
    fail("capture has no check-14 caveat");
  }
  if (typeof capture.note !== "string" || capture.note.length === 0) fail("capture has no note");
  for (const [key, value] of Object.entries(capture)) {
    if (typeof value === "string" && /graded us|x402-list (?:confirms|verifies) (?:our|us)/i.test(value)) {
      fail(`${key} claims x402-list graded or verified us`);
    }
  }
  return problems;
}

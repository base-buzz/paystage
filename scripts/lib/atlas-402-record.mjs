/**
 * The atlas 402 record (#1404) — what one route's 402 challenge says about its payee, and how a host's
 * routes fold into one host-level payee record.
 *
 * R476 probed 42 MCP hosts and 213 routes: 36 hosts answered 402 with a payTo, every one of those hosts
 * named exactly one payTo across its sampled routes, and `api.cleave.fi` named the zero address. The rules
 * this module encodes, so a future atlas run cannot quietly turn one route into a whole host:
 *
 *   - **The zero address is not a payee.** `0x000…000` is where an unfilled payee field points; a route
 *     that names it is labelled `payTo: zero` and contributes no payee.
 *   - **A host's payee is recorded once, with its sample count.** Two routes that name the same address
 *     are one payee with `sampleCount: 2`, not two entries.
 *   - **Multi-payee needs a second distinct payTo across routes.** A host with one payee is not
 *     multi-payee; a host with one sampled route is not multi-payee however many accepts that route
 *     carries. Only a second distinct payTo on a second sampled route flips `multiPayee`.
 *
 * Pure and offline: the probe supplies the 402 response, the tests supply fixtures, and the committed
 * atlas snapshot records the result.
 */
import { readChallenge } from "./challenge-reader.mjs";

/** A zero EVM address in either case. The zero address is a sink, never a receivable payee. */
export const ZERO_ADDRESS = /^0x0{40}$/i;

/** The exact label a route with a zero payTo carries in the atlas. */
export const PAY_TO_ZERO_LABEL = "payTo: zero";

/** True when a value is a string naming the zero address (whitespace-trimmed, case-insensitive). */
export function isZeroAddress(value) {
  return typeof value === "string" && ZERO_ADDRESS.test(value.trim());
}

/**
 * Classify one `accepts[].payTo`.
 *
 * A valid payee is normalised to lower case because EVM checksum casing is presentation, not identity.
 * The zero address is a named invalid value, not a payee and not an empty field.
 */
export function classifyPayTo(value) {
  if (typeof value !== "string") return { state: "missing", payee: null, label: null };
  const trimmed = value.trim();
  if (trimmed === "") return { state: "missing", payee: null, label: null };
  if (ZERO_ADDRESS.test(trimmed)) return { state: "zero", payee: null, label: PAY_TO_ZERO_LABEL };
  return { state: "valid", payee: trimmed.toLowerCase(), label: null };
}

function headersLike(headers) {
  if (headers && typeof headers.get === "function") return headers;
  if (headers && typeof headers === "object") return new Headers(headers);
  return null;
}

/**
 * Record one route probe's 402 challenge. Non-402 responses keep a null payee record; a 402 response is
 * read with the shared `challenge-reader` (x402 v1/v2, header or body).
 *
 * The route is labelled `payTo: zero` when any `accepts[].payTo` is the zero address; `payees` holds the
 * distinct valid non-zero addresses only, so a zero address can never become a host payee.
 */
export function recordRoute402({ url, method = null, status = null, headers = null, body = null } = {}) {
  const base = {
    url: typeof url === "string" ? url : "",
    method: typeof method === "string" ? method : null,
    status: status === null || status === undefined ? null : Number(status),
    payTo: null,
    payees: [],
    payToLabel: null,
    zeroPayTo: false,
    challengeVersion: null,
    challengeSource: null,
    /**
     * A 402 with no payment challenge is not a paid seller (2026-12-20, R672): the Vercel
     * `DEPLOYMENT_DISABLED` wall and the quota/trial walls answer 402 with no `PAYMENT-REQUIRED`, no
     * accepts and no payee. `paymentChallenge` is true only when this response carried one, and the
     * header error is kept beside it so the wall can be named rather than guessed.
     */
    paymentChallenge: false,
    xVercelError: null,
  };
  if (base.status !== 402) return base;

  const headerMap = headersLike(headers);
  const parsed = readChallenge({
    body: typeof body === "string" ? body : "",
    headers: headerMap,
  });
  const paymentRequiredHeader = headerMap?.get("payment-required") ?? headerMap?.get("x-payment-required") ?? null;
  const accepts = Array.isArray(parsed?.accepts) ? parsed.accepts : [];
  const paymentChallenge =
    (typeof paymentRequiredHeader === "string" && paymentRequiredHeader.trim() !== "") || accepts.length > 0;
  const xVercelError = headerMap?.get("x-vercel-error") ?? null;
  const valid = [];
  let zeroPayTo = false;
  for (const accept of accepts) {
    const classified = classifyPayTo(accept?.payTo);
    if (classified.state === "zero") zeroPayTo = true;
    else if (classified.state === "valid" && !valid.includes(classified.payee)) valid.push(classified.payee);
  }
  valid.sort();

  return {
    ...base,
    payTo: valid[0] ?? null,
    payees: valid,
    payToLabel: zeroPayTo ? PAY_TO_ZERO_LABEL : null,
    zeroPayTo,
    challengeVersion: parsed?.version ?? null,
    challengeSource: parsed?.source ?? null,
    paymentChallenge,
    xVercelError: typeof xVercelError === "string" && xVercelError.trim() !== "" ? xVercelError.trim() : null,
  };
}

/** The valid payees one route record carries, case-normalised and distinct. */
export function routePayees(route) {
  const candidates = [];
  if (Array.isArray(route?.payees)) candidates.push(...route.payees);
  else if (typeof route?.payTo === "string") candidates.push(route.payTo);
  const out = [];
  for (const candidate of candidates) {
    const classified = classifyPayTo(candidate);
    if (classified.state === "valid" && !out.includes(classified.payee)) out.push(classified.payee);
  }
  return out.sort();
}

function routeNamesPayTo(route) {
  if (route?.zeroPayTo === true || route?.payToLabel === PAY_TO_ZERO_LABEL) return true;
  if (isZeroAddress(route?.payTo)) return true;
  if (Array.isArray(route?.payees) && route.payees.some((value) => typeof value === "string" && value.trim() !== "")) {
    return true;
  }
  return typeof route?.payTo === "string" && route.payTo.trim() !== "";
}

/**
 * Fold every sampled route on one host into the host-level payee record.
 *
 * `sampleCount` is how many sampled routes answered 402 with a readable `payTo` field (including a zero
 * address, which is recorded as the route label rather than as a payee). `payee` is set only when every
 * valid route names the same address; `payees` lists the distinct valid addresses seen. `multiPayee` is
 * true only when at least two distinct valid payees were seen across at least two sampled routes — a
 * single route cannot call a host multi-payee.
 */
export function aggregateHostPayee(routes) {
  const list = Array.isArray(routes) ? routes : [];
  const distinct = new Set();
  let sampleCount = 0;
  let routesWithPayee = 0;
  let zeroPayToRoutes = 0;
  const payToLabels = [];

  for (const route of list) {
    if (!route || typeof route !== "object") continue;
    if (route.status !== 402) continue;
    const payees = routePayees(route);
    const zero = route?.zeroPayTo === true || route?.payToLabel === PAY_TO_ZERO_LABEL || isZeroAddress(route?.payTo);
    if (zero) {
      zeroPayToRoutes += 1;
      if (typeof route.url === "string" && route.url !== "" && !payToLabels.some((entry) => entry.url === route.url)) {
        payToLabels.push({ url: route.url, label: PAY_TO_ZERO_LABEL });
      }
    }
    if (payees.length > 0) routesWithPayee += 1;
    if (!routeNamesPayTo(route) && !zero) continue;
    sampleCount += 1;
    for (const payee of payees) distinct.add(payee);
  }

  const payees = [...distinct].sort();
  const multiPayee = payees.length > 1 && routesWithPayee >= 2;
  return {
    payee: payees.length === 1 ? payees[0] : null,
    payees,
    sampleCount,
    multiPayee,
    zeroPayToRoutes,
    payToLabels,
  };
}

/**
 * Assert the host-level payee record obeys the three rules. The atlas guard and the tests call this so a
 * future edit that records a zero address as a payee or calls a one-route host multi-payee is red.
 */
export function assertHostPayeeRecord(record) {
  if (record === null || typeof record !== "object") throw new Error("atlas-402-record: host payee record is not an object");
  if (record.payee !== null && isZeroAddress(record.payee)) {
    throw new Error("atlas-402-record: the zero address is not a payee");
  }
  if (Array.isArray(record.payees) && record.payees.some((value) => isZeroAddress(value))) {
    throw new Error("atlas-402-record: the zero address appears in a host's payee list");
  }
  if (record.multiPayee === true) {
    if (!Array.isArray(record.payees) || record.payees.length < 2) {
      throw new Error("atlas-402-record: multiPayee is true without a second distinct payTo");
    }
    if (!Number.isInteger(record.sampleCount) || record.sampleCount < 2) {
      throw new Error("atlas-402-record: multiPayee is true from fewer than two sampled routes");
    }
  }
  if (!Number.isInteger(record.sampleCount) || record.sampleCount < 0) {
    throw new Error("atlas-402-record: sampleCount is not a non-negative integer");
  }
  return record;
}

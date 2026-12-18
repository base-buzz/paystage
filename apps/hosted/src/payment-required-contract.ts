/**
 * #1579 — pin our 402 to the x402 v2 `payment-required` header envelope and the error-only body.
 *
 * All seven paid routes answer an unpaid request with the challenge in the `payment-required`
 * header (base64 JSON: `x402Version: 2`, `resource`, `accepts[]`, `extensions`) and a JSON body
 * that is exactly `{"error":"Payment required"}`. The header is a superset of the body; the body
 * carries no `accepts`, price or `payTo`. A client that reads only the body therefore receives no
 * challenge.
 *
 * This module is the guard for that contract. It is intentionally pure and offline so tests can
 * assert both the live app response on every paid route and the rejection of a body that later
 * acquires a challenge term or a divergent payee.
 */

export type JsonObject = Record<string, unknown>;

export const PAYMENT_REQUIRED_ERROR = "Payment required";

function isRecord(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Decode the base64 `payment-required` header. Returns null when absent or unparseable. */
export function decodePaymentRequiredHeader(raw: string | null | undefined): JsonObject | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw.trim(), "base64").toString("utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function collectKeyValues(
  value: unknown,
  keys: ReadonlySet<string>,
  found: unknown[] = [],
  depth = 0,
): unknown[] {
  if (depth > 20) return found;
  if (Array.isArray(value)) {
    for (const item of value) collectKeyValues(item, keys, found, depth + 1);
    return found;
  }
  if (!isRecord(value)) return found;
  for (const [key, nested] of Object.entries(value)) {
    if (keys.has(key)) found.push(nested);
    collectKeyValues(nested, keys, found, depth + 1);
  }
  return found;
}

function headerPayTos(header: JsonObject): string[] {
  const accepts = Array.isArray(header.accepts) ? header.accepts : [];
  const payTos = new Set<string>();
  for (const entry of accepts) {
    if (!isRecord(entry)) continue;
    for (const key of ["payTo", "payee"]) {
      const value = entry[key];
      if (typeof value === "string" && value.trim() !== "") payTos.add(value.toLowerCase());
    }
  }
  // A v1-shaped header can put the payee at the top level; keep reading it so a divergent body
  // payee is still compared against the challenge rather than reported only as an extra key.
  for (const key of ["payTo", "payee"]) {
    const value = header[key];
    if (typeof value === "string" && value.trim() !== "") payTos.add(value.toLowerCase());
  }
  return [...payTos];
}

/**
 * Every way a 402 response breaks the pinned contract; an empty list is the only pass.
 *
 * The header must carry the v2 envelope (`x402Version: 2`, `resource`, `accepts[]`, `extensions`,
 * `error`) and a body that is the single-key error envelope. A body with an `accepts` array, a
 * price/payee field, or any payee different from the header fails.
 */
export function paymentRequiredContractProblems(header: unknown, body: unknown): string[] {
  const problems: string[] = [];
  if (!isRecord(header)) return ["payment-required header is missing or not a base64 JSON object"];

  if (header.x402Version !== 2) {
    problems.push(`payment-required header x402Version is ${JSON.stringify(header.x402Version)}, expected 2`);
  }
  if (!isRecord(header.resource)) {
    problems.push("payment-required header has no resource object");
  }
  if (!Array.isArray(header.accepts) || header.accepts.length === 0) {
    problems.push("payment-required header has no accepts[] entries");
  }
  if (!isRecord(header.extensions)) {
    problems.push("payment-required header has no extensions object");
  }
  if (typeof header.error !== "string" || header.error.length === 0) {
    problems.push("payment-required header has no error string to match the body");
  }

  if (!isRecord(body)) {
    problems.push("402 body is not a JSON object");
    return [...new Set(problems)];
  }

  const bodyKeys = Object.keys(body).sort();
  if (Array.isArray(body.accepts)) {
    problems.push("402 body carries an accepts[] array; the challenge belongs in the payment-required header only");
  }
  for (const forbidden of ["price", "payTo", "payee", "amount"]) {
    if (Object.prototype.hasOwnProperty.call(body, forbidden)) {
      problems.push(`402 body carries ${forbidden}; the body must be error-only`);
    }
  }
  if (!(bodyKeys.length === 1 && bodyKeys[0] === "error")) {
    problems.push(`402 body keys are ${JSON.stringify(bodyKeys)}, expected only ["error"]`);
  }
  if (typeof body.error !== "string" || body.error.length === 0) {
    problems.push("402 body error is missing");
  } else if (typeof header.error === "string" && body.error !== header.error) {
    problems.push(
      `402 body error ${JSON.stringify(body.error)} differs from header error ${JSON.stringify(header.error)}`,
    );
  }
  for (const key of bodyKeys) {
    if (!Object.prototype.hasOwnProperty.call(header, key)) {
      problems.push(`402 body key ${JSON.stringify(key)} is not carried by the payment-required header`);
    }
  }

  const expectedPayTos = headerPayTos(header);
  const bodyPayTos = collectKeyValues(body, new Set(["payTo", "payee"]));
  for (const value of bodyPayTos) {
    if (typeof value !== "string" || value.trim() === "") continue;
    if (expectedPayTos.length > 0 && !expectedPayTos.includes(value.toLowerCase())) {
      problems.push(
        `402 body payTo ${value} differs from header payTo ${expectedPayTos.join(", ")}; the body must be error-only`,
      );
    } else {
      problems.push(`402 body carries payTo ${value}; the body must be error-only`);
    }
  }

  return [...new Set(problems)];
}

/**
 * HMAC-SHA256 provenance receipts for RecordSeal.
 *
 * The receipt is the `_provenance` object on every answer. It names the issuer, the
 * subject, the answer digest, every contributing source with its compact licence check,
 * the coverage statement, and an HMAC-SHA256 signature over the canonical JSON of the
 * receipt without its `signature` field.
 *
 * What the signature proves: the holder of the receipt secret signed this payload.
 * What it does not prove: that the source data are true or complete, or that a verdict
 * was computed — `conclusion` is always null. Coverage, retrieval time and match
 * confidence are what a verifier reads next.
 *
 * HMAC is symmetric: a verifier needs the same secret, so this is an integrity and
 * provenance receipt for a party that holds the key (the operator, an internal
 * verifier), not a public-key attestation. The plan's Ed25519/JWS signer with a public
 * JWKS is the next step and replaces this without changing the payload shape.
 */

import { canonicalBytes, canonicalSha256 } from "./canonical.js";

export const RECEIPT_SCHEMA = "recordseal.receipt.v1";
export const ANSWER_SCHEMA = "recordseal.answer.v1";
export const RECEIPT_ISSUER = "recordseal.app";
export const RECEIPT_ALG = "HMAC-SHA256";

/** Receipt lifetime. A receipt says what was found at `iat`; it is not a standing verdict. */
export const RECEIPT_TTL_SECONDS = 24 * 60 * 60;

function hex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/** HMAC-SHA256 of the canonical JSON of `payload`, hex. */
export async function signReceiptPayload(payload, secret) {
  if (typeof secret !== "string" || secret.length < 16) {
    throw new Error("receipt secret is not configured (need at least 16 characters)");
  }
  const key = await hmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, canonicalBytes(payload));
  return hex(new Uint8Array(signature));
}

/** Constant-time comparison of two hex strings (crypto.subtle.verify does the compare). */
export async function verifyReceiptSignature(payload, signatureHex, secret) {
  if (typeof signatureHex !== "string" || !/^[0-9a-f]{64}$/.test(signatureHex)) return false;
  const key = await hmacKey(secret);
  const bytes = new Uint8Array(signatureHex.match(/../g).map((pair) => parseInt(pair, 16)));
  return crypto.subtle.verify("HMAC", key, bytes, canonicalBytes(payload));
}

/**
 * Build and sign the `_provenance` receipt for an answer.
 *
 * `sources` are the contributing source records, each already carrying its compact
 * `licence_check`. The caller is responsible for the licence gate: a source whose
 * licence row is missing, failed, unclear, expired or does not permit commercial use and
 * redistribution must not reach this function.
 */
export async function buildReceipt({
  answer,
  subject,
  sources,
  coverage,
  licenceSources = sources.map((source) => source.licence_check),
  secret,
  kid = "hmac-v1",
  now = new Date(),
  rid,
}) {
  const iat = now.toISOString();
  const exp = new Date(now.getTime() + RECEIPT_TTL_SECONDS * 1000).toISOString();
  const answerSha = await canonicalSha256(answer);

  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const randomRid = `rsr_${hex(bytes)}`;
  // The licence row ids used by this receipt. Each licence_check carries licence_id
  // (the stable row id in recordseal_license_checks); list the unique ids explicitly so
  // every receipt can be joined to the register rows it relied on.
  const licenceRowIds = [
    ...new Set(
      licenceSources
        .map((source) => source?.licence_id)
        .filter((id) => typeof id === "string" && id.length > 0),
    ),
  ];
  const payload = {
    schema: RECEIPT_SCHEMA,
    rid: rid ?? randomRid,
    iss: RECEIPT_ISSUER,
    iat,
    exp,
    subject: {
      entity: subject.entity,
      id: subject.id,
      jurisdiction: subject.jurisdiction ?? null,
    },
    answer_sha256: answerSha,
    sources,
    coverage,
    licence_check: {
      status: licenceSources.length > 0 ? "all-sources-approved" : "no-sources-checked",
      licence_row_ids: licenceRowIds,
      sources: licenceSources,
    },
  };
  const value = await signReceiptPayload(payload, secret);
  return { ...payload, signature: { alg: RECEIPT_ALG, kid, value } };
}

/**
 * Verify a receipt: signature over the canonical payload, then the answer digest, then
 * the issuer and expiry. Returns a list of problems; empty means the receipt is intact.
 */
export async function verifyReceipt(receipt, answer, secret, { now = new Date() } = {}) {
  const problems = [];
  if (!receipt || typeof receipt !== "object") return ["receipt is not an object"];
  if (receipt.schema !== RECEIPT_SCHEMA) problems.push(`unexpected receipt schema ${String(receipt.schema)}`);
  if (receipt.iss !== RECEIPT_ISSUER) problems.push(`unexpected issuer ${String(receipt.iss)}`);
  const signature = receipt.signature;
  if (!signature || typeof signature !== "object") {
    problems.push("receipt has no signature");
    return problems;
  }
  if (signature.alg !== RECEIPT_ALG) problems.push(`unexpected signature alg ${String(signature.alg)}`);
  const { signature: _omitted, ...payload } = receipt;
  const ok = await verifyReceiptSignature(payload, signature.value, secret);
  if (!ok) problems.push("signature does not verify");
  if (answer !== undefined) {
    const expected = await canonicalSha256(answer);
    if (receipt.answer_sha256 !== expected) problems.push("answer_sha256 does not match the answer");
  }
  const exp = Date.parse(receipt.exp);
  if (!Number.isFinite(exp)) problems.push("receipt exp is not a date");
  else if (exp < now.getTime()) problems.push("receipt has expired");
  return problems;
}

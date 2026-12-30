/**
 * Ed25519 JWS provenance receipts for RecordSeal.
 *
 * The receipt is the `_provenance` object on every answer. It names the issuer, the
 * subject, the answer digest, every contributing source with its compact licence check,
 * the coverage statement, and an Ed25519 (JWS `EdDSA`) signature over the canonical JSON
 * of the receipt without its signature/JWS fields.
 *
 * The signed payload is serialised as a compact JWS:
 *
 *   protected = base64url(canonical JSON { "alg": "EdDSA", "kid": "<kid>" })
 *   payload   = base64url(canonical JSON receipt payload)
 *   jws       = `${protected}.${payload}.${base64url(Ed25519(protected.payload))}`
 *
 * `receipt.jws` carries the compact serialization and `receipt.signature` mirrors
 * `{ alg: "EdDSA", kid, value: <base64url signature> }`. A verifier fetches the public
 * JWKS (`/.well-known/recordseal-receipt-key.json`), selects the key by `kid`, verifies
 * the Ed25519 signature over the JWS signing input, checks that the JWS payload is the
 * canonical outer payload, checks `iss`/`exp`, recomputes `answer_sha256`, and checks
 * every source has an approved compact licence summary.
 *
 * What the signature proves: the holder of the Ed25519 issuer key signed this payload
 * for this `kid`. What it does not prove: that the source data are true or complete, or
 * that a verdict was computed — `conclusion` is always null. Coverage, retrieval time
 * and match confidence are what a verifier reads next.
 *
 * Fail closed: `buildReceipt` refuses to sign a receipt whose source or licence summary
 * is missing, unclear, expired or unapproved, and `verifyReceipt` returns problems for
 * any missing key, non-EdDSA alg, malformed JWS, bad signature, digest mismatch, expired
 * receipt or incomplete licence summary.
 */

import { canonicalBytes, canonicalSha256, canonicalize } from "./canonical.js";
import {
  JWS_ALG,
  base64UrlEncode,
  normalizeJwks,
  parseJws,
  signJws,
  verifyJws,
} from "./jws.js";
import { validateCompactLicence } from "./licence.js";

export const RECEIPT_SCHEMA = "recordseal.receipt.v1";
export const ANSWER_SCHEMA = "recordseal.answer.v1";
export const RECEIPT_ISSUER = "recordseal.app";
export const RECEIPT_ALG = JWS_ALG;
export const RECEIPT_KID_DEFAULT = "recordseal-receipt-v1";

/** Receipt lifetime. A receipt says what was found at `iat`; it is not a standing verdict. */
export const RECEIPT_TTL_SECONDS = 24 * 60 * 60;

const SIG_VALUE_RE = /^[A-Za-z0-9_-]{86}$/;

function hex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertLicenceSummariesApproved(sources, licenceSources) {
  const problems = [];
  if (!Array.isArray(sources)) problems.push("sources is not an array");
  if (!Array.isArray(licenceSources)) problems.push("licence_check.sources is not an array");
  if (problems.length > 0) throw new Error(`receipt blocked by licence gate: ${problems.join("; ")}`);
  if (sources.length > 0 && licenceSources.length === 0) {
    problems.push("sources are present but licence_check.sources is empty");
  }
  for (let i = 0; i < sources.length; i += 1) {
    const licence = sources[i]?.licence_check;
    for (const b of validateCompactLicence(licence, sources[i]?.source_class ?? "unknown")) {
      problems.push(`sources[${i}].licence_check: ${b.reason}`);
    }
  }
  for (let i = 0; i < licenceSources.length; i += 1) {
    const licence = licenceSources[i];
    for (const b of validateCompactLicence(licence, licence?.source_class ?? "unknown")) {
      problems.push(`licence_check.sources[${i}]: ${b.reason}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`receipt blocked by licence gate: ${problems.join("; ")}`);
  }
}

/**
 * Build and sign the `_provenance` receipt for an answer.
 *
 * `sources` are the contributing source records, each already carrying its compact
 * `licence_check`. The caller is responsible for checking the authoritative licence row
 * with `checkLicences`; this function additionally refuses to sign if any compact
 * licence summary is missing, unclear, expired or unapproved, so a forgotten call cannot
 * produce a signed receipt for a bad licence.
 *
 * Either pass an imported Ed25519 `privateKey` (WebCrypto CryptoKey) or a `signer`
 * function `(signingInput, { header, payload }) => Uint8Array | base64url string`.
 */
export async function buildReceipt({
  answer,
  subject,
  sources,
  coverage,
  licenceSources = sources.map((source) => source.licence_check),
  privateKey = null,
  signer = null,
  kid = RECEIPT_KID_DEFAULT,
  now = new Date(),
  rid,
}) {
  if (typeof kid !== "string" || kid.length === 0) throw new Error("receipt kid is required");
  if (!privateKey && typeof signer !== "function") {
    throw new Error("no Ed25519 receipt signing key is configured");
  }
  assertLicenceSummariesApproved(sources, licenceSources);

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

  let jws;
  if (typeof signer === "function") {
    const header = { alg: RECEIPT_ALG, kid };
    const protectedSegment = base64UrlEncode(new TextEncoder().encode(canonicalize(header)));
    const payloadSegment = base64UrlEncode(canonicalBytes(payload));
    const signingInput = `${protectedSegment}.${payloadSegment}`;
    const raw = await signer(signingInput, { header, payload });
    const signatureSegment = typeof raw === "string" ? raw : base64UrlEncode(raw);
    jws = `${signingInput}.${signatureSegment}`;
  } else {
    jws = await signJws(payload, privateKey, kid);
  }
  const parsed = parseJws(jws);
  return {
    ...payload,
    signature: { alg: RECEIPT_ALG, kid, value: parsed.signatureSegment },
    jws,
  };
}

/**
 * Verify a receipt: compact JWS/Ed25519 signature over the canonical payload, the answer
 * digest, issuer and expiry, and every source's compact licence summary. Returns a list
 * of problems; empty means the receipt is intact.
 *
 * `verificationKeys` accepts a single public JWK, an array of JWKs, or a `{ keys: [...] }`
 * JWKS (e.g. the body of `/.well-known/recordseal-receipt-key.json`).
 */
export async function verifyReceipt(receipt, answer, verificationKeys, { now = new Date() } = {}) {
  const problems = [];
  const push = (message) => {
    if (!problems.includes(message)) problems.push(message);
  };
  if (!isPlainObject(receipt)) return ["receipt is not an object"];
  if (receipt.schema !== RECEIPT_SCHEMA) push(`unexpected receipt schema ${String(receipt.schema)}`);
  if (receipt.iss !== RECEIPT_ISSUER) push(`unexpected issuer ${String(receipt.iss)}`);

  const signature = receipt.signature;
  if (!isPlainObject(signature)) {
    push("receipt has no signature");
    return problems;
  }
  if (signature.alg !== RECEIPT_ALG) push(`unexpected signature alg ${String(signature.alg)}`);
  if (typeof signature.kid !== "string" || signature.kid.length === 0) push("receipt signature has no kid");
  if (typeof signature.value !== "string" || !SIG_VALUE_RE.test(signature.value)) {
    push("receipt signature value is not a base64url Ed25519 signature");
  }

  const { signature: _omittedSignature, jws, ...payload } = receipt;
  if (typeof jws !== "string" || jws.length === 0) {
    push("receipt has no compact JWS");
  } else {
    let parsed = null;
    try {
      parsed = parseJws(jws);
    } catch (error) {
      push(`receipt JWS is malformed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (parsed) {
      if (parsed.header.alg !== RECEIPT_ALG) push(`unexpected signature alg ${String(parsed.header.alg)}`);
      if (parsed.header.kid !== signature.kid) push("JWS kid does not match signature.kid");
      if (parsed.signatureSegment !== signature.value) push("JWS signature does not match signature.value");
      const expectedPayloadSegment = base64UrlEncode(canonicalBytes(payload));
      if (parsed.payloadSegment !== expectedPayloadSegment) {
        push("JWS payload does not match the canonical receipt payload");
      }
      const keys = normalizeJwks(verificationKeys);
      const verified = await verifyJws(jws, keys);
      for (const problem of verified.problems) push(problem);
    }
  }

  if (answer !== undefined) {
    const expected = await canonicalSha256(answer);
    if (receipt.answer_sha256 !== expected) push("answer_sha256 does not match the answer");
  }
  const exp = Date.parse(receipt.exp);
  if (!Number.isFinite(exp)) push("receipt exp is not a date");
  else if (exp < now.getTime()) push("receipt has expired");

  if (!Array.isArray(receipt.sources)) {
    push("receipt sources is not an array");
  } else {
    receipt.sources.forEach((source, i) => {
      const where = source?.source_class ?? `sources[${i}]`;
      for (const b of validateCompactLicence(source?.licence_check, where)) {
        push(`sources[${i}].licence_check: ${b.reason}`);
      }
    });
  }
  const lc = receipt.licence_check;
  if (!isPlainObject(lc)) {
    push("receipt licence_check is not an object");
  } else {
    if (!Array.isArray(lc.sources)) {
      push("receipt licence_check.sources is not an array");
    } else {
      lc.sources.forEach((licence, i) => {
        for (const b of validateCompactLicence(licence, licence?.source_class ?? `licence_check.sources[${i}]`)) {
          push(`licence_check.sources[${i}]: ${b.reason}`);
        }
      });
      if (Array.isArray(receipt.sources) && receipt.sources.length > 0) {
        if (lc.status !== "all-sources-approved") push("licence_check.status is not all-sources-approved");
        if (lc.sources.length === 0) push("licence_check.sources is empty for a receipt with sources");
      } else if (lc.sources.length === 0 && lc.status !== "no-sources-checked") {
        push("licence_check.status is not no-sources-checked");
      }
    }
  }
  return problems;
}

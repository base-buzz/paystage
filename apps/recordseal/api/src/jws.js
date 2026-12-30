/**
 * Ed25519 compact JWS for RecordSeal receipts.
 *
 * Format (RFC 7515 compact serialization, RFC 8037 EdDSA):
 *   base64url(canonical JSON protected header) . base64url(canonical JSON payload) . base64url(signature)
 *
 * The protected header is `{ "alg": "EdDSA", "kid": "<key id>" }`. The payload is the
 * canonical JSON produced by `./canonical.js`, so the signing input is deterministic and
 * a verifier can recompute it. WebCrypto Ed25519 is available in Node >= 20 and in
 * Cloudflare Workers; no Node-only `node:crypto` import is used here.
 *
 * Fail closed: a missing key, unknown `kid`, non-EdDSA `alg`, malformed compact
 * serialization, or a signature over different bytes all return problems and never a
 * verified payload.
 */

import { canonicalBytes, canonicalize } from "./canonical.js";

export const JWS_ALG = "EdDSA";

/** base64url without padding, UTF-8 safe for the small documents we sign. */
export function base64UrlEncode(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]*$/.test(value)) {
    throw new Error("value is not base64url");
  }
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Accept standard base64, base64url, or a PEM PKCS#8 block. */
function decodeKeyMaterial(material) {
  if (typeof material !== "string") throw new Error("signing key material is not a string");
  const trimmed = material.trim();
  if (trimmed.startsWith("-----BEGIN")) {
    const body = trimmed
      .replace(/-----BEGIN [^-]+-----/g, "")
      .replace(/-----END [^-]+-----/g, "")
      .replace(/\s+/g, "");
    if (!body) throw new Error("PEM block is empty");
    return Uint8Array.from(atob(body), (ch) => ch.charCodeAt(0));
  }
  const compact = trimmed.replace(/\s+/g, "");
  if (compact.length === 0) throw new Error("signing key material is empty");
  if (/^[A-Za-z0-9_-]+$/.test(compact)) return base64UrlDecode(compact);
  const padded = compact + "=".repeat((4 - (compact.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
}

/** Import an Ed25519 PKCS#8 private key (base64/base64url DER or PEM). */
export async function importPrivateKeyPkcs8(material) {
  const raw = decodeKeyMaterial(material);
  const key = await crypto.subtle.importKey("pkcs8", raw, { name: "Ed25519" }, true, ["sign"]);
  return key;
}

/** The public JWK (`kty: OKP`, `crv: Ed25519`, `x`) derived from a private key. */
export async function publicJwkFromPrivateKey(privateKey) {
  const exported = await crypto.subtle.exportKey("jwk", privateKey);
  if (exported.kty !== "OKP" || exported.crv !== "Ed25519" || typeof exported.x !== "string") {
    throw new Error("key is not an Ed25519 private key");
  }
  return { kty: "OKP", crv: "Ed25519", x: exported.x };
}

export function isEd25519PublicJwk(jwk) {
  return Boolean(
    jwk &&
      typeof jwk === "object" &&
      jwk.kty === "OKP" &&
      jwk.crv === "Ed25519" &&
      typeof jwk.x === "string" &&
      jwk.x.length > 0 &&
      jwk.d === undefined,
  );
}

/** Accept a single JWK, an array of JWKs, or a `{ keys: [...] }` JWKS. */
export function normalizeJwks(input) {
  if (!input) return [];
  if (Array.isArray(input)) return input.filter((key) => key && typeof key === "object");
  if (typeof input === "object" && Array.isArray(input.keys)) {
    return input.keys.filter((key) => key && typeof key === "object");
  }
  if (typeof input === "object" && (input.kty || input.crv || input.x)) return [input];
  return [];
}

/** Sign a payload as compact JWS. `privateKey` must be an imported Ed25519 CryptoKey. */
export async function signJws(payload, privateKey, kid) {
  if (typeof kid !== "string" || kid.length === 0) throw new Error("JWS kid is required");
  if (!privateKey) throw new Error("Ed25519 signing key is required");
  const header = { alg: JWS_ALG, kid };
  const protectedSegment = base64UrlEncode(new TextEncoder().encode(canonicalize(header)));
  const payloadSegment = base64UrlEncode(canonicalBytes(payload));
  const signingInput = `${protectedSegment}.${payloadSegment}`;
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/** Split a compact JWS into its three base64url segments and parsed header. */
export function parseJws(jws) {
  if (typeof jws !== "string") throw new Error("JWS is not a string");
  const parts = jws.split(".");
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    throw new Error("JWS is not a compact serialization with three non-empty parts");
  }
  let header;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
  } catch {
    throw new Error("JWS protected header is not base64url JSON");
  }
  if (!header || typeof header !== "object" || Array.isArray(header)) {
    throw new Error("JWS protected header is not an object");
  }
  return {
    header,
    protectedSegment: parts[0],
    payloadSegment: parts[1],
    signatureSegment: parts[2],
    signingInput: `${parts[0]}.${parts[1]}`,
  };
}

/** Decode the JSON payload of a compact JWS (does not verify its signature). */
export function decodeJwsPayload(jws) {
  const { payloadSegment } = parseJws(jws);
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadSegment)));
}

/**
 * Verify a compact EdDSA JWS against one or more public JWKs. Returns
 * `{ ok, problems, header, payload }`; `ok` is true only with zero problems.
 */
export async function verifyJws(jws, keysInput) {
  const problems = [];
  let parsed;
  try {
    parsed = parseJws(jws);
  } catch (error) {
    return { ok: false, problems: [`JWS is malformed: ${error instanceof Error ? error.message : String(error)}`], header: null, payload: null };
  }
  const { header, signatureSegment, signingInput } = parsed;
  if (header.alg !== JWS_ALG) problems.push(`unexpected JWS alg ${String(header.alg)}`);
  if (typeof header.kid !== "string" || header.kid.length === 0) problems.push("JWS header has no kid");
  let payload = null;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parsed.payloadSegment)));
  } catch {
    problems.push("JWS payload is not base64url JSON");
  }
  if (problems.length > 0 && payload === null) {
    return { ok: false, problems, header, payload: null };
  }
  const keys = normalizeJwks(keysInput);
  const candidates = keys.filter((key) => key.kid === header.kid && key.kty === "OKP" && key.crv === "Ed25519");
  if (candidates.length === 0) {
    problems.push(`no verification key for kid ${String(header.kid)}`);
    return { ok: false, problems, header, payload };
  }
  const jwk = candidates[0];
  if (jwk.alg !== undefined && jwk.alg !== JWS_ALG) {
    problems.push(`verification key ${String(header.kid)} alg is ${String(jwk.alg)}, expected ${JWS_ALG}`);
    return { ok: false, problems, header, payload };
  }
  let verified = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, crv: jwk.crv, x: jwk.x },
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const signature = base64UrlDecode(signatureSegment);
    if (signature.length !== 64) {
      problems.push("JWS signature is not 64 bytes");
    } else {
      verified = await crypto.subtle.verify(
        { name: "Ed25519" },
        key,
        signature,
        new TextEncoder().encode(signingInput),
      );
    }
  } catch {
    verified = false;
  }
  if (!verified) problems.push("signature does not verify");
  return { ok: problems.length === 0, problems, header, payload };
}

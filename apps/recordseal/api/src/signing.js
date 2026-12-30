/**
 * RecordSeal receipt signing-key configuration and public JWKS publication.
 *
 * The issuer key is a dedicated Ed25519 key. The private key is never committed: the
 * Worker reads it from a deployment secret for local/dev or staged use, and the plan's
 * production path holds it on the Z440 signer instead (the Worker then holds only the
 * public JWKS/calling credential — see ../README.md). With no key configured, `/health`
 * reports `receipt.configured: false`, a query returns 503 before spending a credit,
 * and no receipt is signed: no key means no paid receipt.
 *
 * The public half is published at `/.well-known/recordseal-receipt-key.json`. Rotation
 * adds a key by `kid`; `RECORDSEAL_RECEIPT_RETIRED_JWKS` may carry retired *public* JWKs
 * (JSON array) so receipts inside their 24-hour lifetime keep verifying.
 */

import {
  JWS_ALG,
  importPrivateKeyPkcs8,
  isEd25519PublicJwk,
  publicJwkFromPrivateKey,
} from "./jws.js";

export const JWKS_PATH = "/.well-known/recordseal-receipt-key.json";
export const SIGNING_KEY_ENV = "RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8";
export const RECEIPT_KID_ENV = "RECORDSEAL_RECEIPT_KID";
export const RETIRED_JWKS_ENV = "RECORDSEAL_RECEIPT_RETIRED_JWKS";
export const RECEIPT_KID_DEFAULT = "recordseal-receipt-v1";

const cache = new Map();

/** Parse and cache the active Ed25519 signing key from the environment. */
export async function signingKeyFromEnv(env) {
  const material = env?.[SIGNING_KEY_ENV];
  if (typeof material !== "string" || material.trim().length === 0) return null;
  const configuredKid = typeof env?.[RECEIPT_KID_ENV] === "string" ? env[RECEIPT_KID_ENV].trim() : "";
  const kid = configuredKid || RECEIPT_KID_DEFAULT;
  const cacheKey = `${kid}\u0000${material}`;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  try {
    const privateKey = await importPrivateKeyPkcs8(material);
    const publicBase = await publicJwkFromPrivateKey(privateKey);
    const result = {
      kid,
      privateKey,
      publicJwk: { kty: publicBase.kty, crv: publicBase.crv, x: publicBase.x, kid, use: "sig", alg: JWS_ALG },
    };
    cache.set(cacheKey, result);
    return result;
  } catch {
    cache.set(cacheKey, null);
    return null;
  }
}

/** Retired public JWKs carried for old receipts; invalid entries are ignored. */
export function retiredPublicJwks(env) {
  const raw = env?.[RETIRED_JWKS_ENV];
  if (typeof raw !== "string" || raw.trim() === "") return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.keys) ? parsed.keys : [];
  const out = [];
  for (const key of list) {
    if (!isEd25519PublicJwk(key)) continue;
    if (typeof key.kid !== "string" || key.kid.length === 0) continue;
    out.push({ kty: key.kty, crv: key.crv, x: key.x, kid: key.kid, use: "sig", alg: JWS_ALG });
  }
  return out;
}

/** All public JWKs this deployment publishes, active key first; deduped by kid. */
export async function publishedJwks(env) {
  const active = await signingKeyFromEnv(env);
  const out = [];
  const seen = new Set();
  if (active) {
    out.push(active.publicJwk);
    seen.add(active.publicJwk.kid);
  }
  for (const key of retiredPublicJwks(env)) {
    if (seen.has(key.kid)) continue;
    out.push(key);
    seen.add(key.kid);
  }
  return out;
}

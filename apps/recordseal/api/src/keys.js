/**
 * Trial API keys for RecordSeal.
 *
 * A key is `rsk_` + 48 hex characters (24 random bytes). Only the SHA-256 of the key is
 * stored; the plaintext is returned once, at issuance, and never written to the store.
 * The account record is the key's identity and allowance: 50 credits, no card, no
 * expiry date (the trial is a one-time allowance, not a subscription). Each query
 * decrements the balance; a zero balance is refused with HTTP 402.
 *
 * Storage is a KV namespace binding (`RECORDSEAL_KEYS`). KV is eventually consistent
 * across PoPs, so two simultaneous queries from different regions can both read the
 * same balance; for a 50-credit trial that is an acceptable over-grant, and the record
 * shape is deliberately the same if the store moves to D1 or a Durable Object later.
 */

export const TRIAL_CREDITS = 50;
export const QUERY_COST = 1;
export const KEY_PREFIX = "rsk_";

const KEY_RE = /^rsk_[0-9a-f]{48}$/;

function hex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export async function hashKey(key) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return hex(new Uint8Array(digest));
}

/** Mint a fresh trial key. Returns the plaintext (shown once) and the record to store. */
export async function mintTrialKey({ now = new Date(), useCase = null } = {}) {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const key = `${KEY_PREFIX}${hex(bytes)}`;
  const keyHash = await hashKey(key);
  const record = {
    id: `rsa_${keyHash.slice(0, 16)}`,
    key_hash: keyHash,
    key_prefix: key.slice(0, 12),
    credits_remaining: TRIAL_CREDITS,
    credits_granted: TRIAL_CREDITS,
    created_at: now.toISOString(),
    revoked_at: null,
    use_case: useCase,
  };
  return { key, record };
}

export function isWellFormedKey(value) {
  return typeof value === "string" && KEY_RE.test(value);
}

/** Read `Authorization: Bearer rsk_…`. Other schemes are reported absent, not malformed. */
export function bearerKey(header) {
  if (!header) return { state: "absent" };
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return { state: "absent" };
  const value = match[1];
  if (!value.startsWith(KEY_PREFIX)) return { state: "absent" };
  if (!isWellFormedKey(value)) return { state: "malformed" };
  return { state: "present", key: value };
}

/** The KV-backed store. `kv` is the Workers KV binding (get/put). */
export function createKeyStore(kv) {
  return {
    async get(keyHash) {
      const raw = await kv.get(`key:${keyHash}`);
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    async put(record) {
      await kv.put(`key:${record.key_hash}`, JSON.stringify(record));
      return record;
    },
  };
}

/**
 * Authenticate a bearer key and return the account, or a refusal.
 * `store` is `{ get(hash), put(record) }`.
 */
export async function authenticate(header, store) {
  const parsed = bearerKey(header);
  if (parsed.state === "absent") return { ok: false, status: 401, code: "unauthorized", message: "Authorization: Bearer <api_key> is required." };
  if (parsed.state === "malformed") return { ok: false, status: 401, code: "unauthorized", message: "The API key is malformed." };
  const hash = await hashKey(parsed.key);
  const account = await store.get(hash);
  if (!account) return { ok: false, status: 401, code: "unauthorized", message: "Unknown API key." };
  if (account.revoked_at) return { ok: false, status: 401, code: "unauthorized", message: "This API key has been revoked." };
  return { ok: true, account };
}

/**
 * Spend `cost` credits from an account. Returns the updated record, or a refusal when
 * the balance is short. The caller writes the updated record back.
 */
export function spendCredits(account, cost) {
  if (!Number.isInteger(account.credits_remaining) || account.credits_remaining < cost) {
    return { ok: false, status: 402, code: "insufficient_credits", message: "The trial balance is exhausted. Top-up billing is not implemented yet." };
  }
  return { ok: true, account: { ...account, credits_remaining: account.credits_remaining - cost } };
}

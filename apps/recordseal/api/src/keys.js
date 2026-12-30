/**
 * API keys and per-key credit balances for RecordSeal.
 *
 * A key is `rsk_` + 48 hex characters (24 random bytes). Only the SHA-256 of the key is
 * stored; the plaintext is returned once, at issuance, and never written to the store.
 * The account record is the key's identity and allowance: a trial key starts with 50
 * credits and needs no card; a paid top-up adds credits to the same key's record. Each
 * query debits the balance; a zero balance is refused with HTTP 402. Every movement is
 * recorded in the key's append-only ledger (see ledger.js).
 *
 * Storage is a KV namespace binding (`RECORDSEAL_KEYS`). KV is eventually consistent
 * across PoPs, so two simultaneous queries from different regions can both read the
 * same balance; for prepaid credits that is an over-grant risk, and the record shape is
 * deliberately the same if the store moves to D1 or a Durable Object later.
 */

import { applyLedgerEntry, balanceView, findPurchaseBySession, withLedger } from "./ledger.js";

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
  const base = {
    id: `rsa_${keyHash.slice(0, 16)}`,
    key_hash: keyHash,
    key_prefix: key.slice(0, 12),
    credits_remaining: 0,
    credits_granted: TRIAL_CREDITS,
    credits_purchased: 0,
    trial: true,
    created_at: now.toISOString(),
    revoked_at: null,
    use_case: useCase,
    ledger: [],
  };
  const record = applyLedgerEntry(base, {
    type: "trial_grant",
    creditsDelta: TRIAL_CREDITS,
    now,
    metadata: { note: "trial key issued with no card" },
  });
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
export function spendCredits(account, cost, { now = new Date() } = {}) {
  const current = withLedger(account);
  if (!Number.isInteger(current.credits_remaining) || current.credits_remaining < cost) {
    return { ok: false, status: 402, code: "insufficient_credits", message: "The credit balance is exhausted. Top up credits with POST /v1/credits/checkout." };
  }
  return {
    ok: true,
    account: applyLedgerEntry(current, {
      type: "query_debit",
      creditsDelta: -cost,
      now,
      metadata: { note: "POST /v1/query/entity" },
    }),
  };
}

/**
 * Apply a paid Stripe top-up to an account exactly once.
 *
 * Idempotency is keyed on the Stripe checkout session id carried in the ledger: a
 * replayed webhook returns `duplicate: true` and changes nothing. The caller writes the
 * updated record back to the store.
 */
export function purchaseCredits(
  account,
  { credits, stripeSessionId, stripeEventId = null, amountCents = null, currency = "usd", now = new Date() } = {},
) {
  if (!Number.isInteger(credits) || credits <= 0) {
    return { ok: false, status: 400, code: "invalid_request", message: "credits must be a positive integer." };
  }
  if (typeof stripeSessionId !== "string" || stripeSessionId.length === 0) {
    return { ok: false, status: 400, code: "invalid_request", message: "stripe_session_id is required." };
  }
  const current = withLedger(account);
  const prior = findPurchaseBySession(current, stripeSessionId);
  if (prior) {
    return { ok: true, duplicate: true, account: current, entry: prior };
  }
  const updated = applyLedgerEntry(
    { ...current, credits_purchased: (current.credits_purchased ?? 0) + credits },
    {
      type: "purchase",
      creditsDelta: credits,
      now,
      metadata: {
        stripe_session_id: stripeSessionId,
        stripe_event_id: stripeEventId,
        amount_cents: amountCents,
        currency,
        note: "Stripe Checkout prepaid USD credit purchase",
      },
    },
  );
  return { ok: true, duplicate: false, account: updated, entry: updated.ledger[updated.ledger.length - 1] };
}

/** Read a key-scoped balance and its ledger history. */
export function readBalance(account) {
  return balanceView(account);
}

/**
 * Per-key credit ledger for RecordSeal.
 *
 * Every key carries an append-only `ledger` array on its account record. Each entry
 * records one balance movement — a trial grant, a paid top-up, or a query debit — with
 * the delta, the resulting balance and a timestamp. `credits_remaining` stays the
 * authoritative spendable balance; the ledger is the readable history behind it and is
 * returned by `GET /v1/credits/balance`.
 *
 * The ledger lives inside the same account record as the balance, and the record is
 * owned by one Durable Object per key. The balance movement, ledger append and storage
 * write happen in one transaction (KeyStore.consume / KeyStore.purchase), so a spend or
 * a purchase cannot half-apply and concurrent requests cannot over-spend or double-credit.
 */

export const LEDGER_SCHEMA = "recordseal.credit_ledger.v1";

export const LEDGER_ENTRY_TYPES = ["trial_grant", "purchase", "query_debit", "opening_balance"];

function hex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

/** A ledger entry id: `rsl_` + 24 hex characters. */
export function newLedgerEntryId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `rsl_${hex(bytes)}`;
}

function copy(value) {
  return value === undefined ? value : structuredClone(value);
}

/**
 * Ensure an account has a ledger array. Older records written before the ledger existed
 * get one synthesized opening entry for the balance they already carry, so reads and
 * spends stay well-defined without rewriting unrelated fields.
 */
export function withLedger(account) {
  if (!account || typeof account !== "object") return account;
  if (Array.isArray(account.ledger)) return account;
  const opening = {
    id: newLedgerEntryId(),
    seq: 1,
    type: "opening_balance",
    credits_delta: Number.isInteger(account.credits_remaining) ? account.credits_remaining : 0,
    balance_after: Number.isInteger(account.credits_remaining) ? account.credits_remaining : 0,
    created_at: account.created_at ?? new Date().toISOString(),
    note: "balance opened before the per-key ledger existed",
  };
  return { ...account, ledger: [opening] };
}

/** Append one movement and return the updated account. Pure: does not touch storage. */
export function applyLedgerEntry(account, { type, creditsDelta, now = new Date(), metadata = {} } = {}) {
  if (!LEDGER_ENTRY_TYPES.includes(type)) {
    throw new Error(`unknown ledger entry type: ${type}`);
  }
  if (!Number.isInteger(creditsDelta) || creditsDelta === 0) {
    throw new Error("creditsDelta must be a non-zero integer");
  }
  const current = withLedger(account);
  const balanceAfter = current.credits_remaining + creditsDelta;
  if (balanceAfter < 0) {
    throw new Error("ledger movement would make the balance negative");
  }
  const ledger = [...current.ledger];
  const entry = {
    id: newLedgerEntryId(),
    seq: ledger.length + 1,
    type,
    credits_delta: creditsDelta,
    balance_after: balanceAfter,
    created_at: (now instanceof Date ? now : new Date(now)).toISOString(),
    ...metadata,
  };
  ledger.push(entry);
  return { ...current, credits_remaining: balanceAfter, ledger };
}

/** Read the ledger history of an account (empty-safe for records from before the ledger). */
export function ledgerOf(account) {
  return copy(withLedger(account)?.ledger ?? []);
}

/** Find a ledger entry by its Stripe checkout session id, used for webhook idempotency. */
export function findPurchaseBySession(account, sessionId) {
  if (!sessionId) return null;
  return (withLedger(account)?.ledger ?? []).find((entry) => entry.type === "purchase" && entry.stripe_session_id === sessionId) ?? null;
}

/** The public, key-scoped balance view returned by GET /v1/credits/balance. */
export function balanceView(account) {
  const current = withLedger(account);
  return {
    schema: LEDGER_SCHEMA,
    key_prefix: current.key_prefix,
    account_id: current.id,
    credits_remaining: current.credits_remaining,
    credits_granted: current.credits_granted,
    credits_purchased: current.credits_purchased ?? 0,
    trial: current.trial !== false,
    created_at: current.created_at,
    ledger: copy(current.ledger),
  };
}

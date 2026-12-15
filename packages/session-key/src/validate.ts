/**
 * Reproduce the on-chain refusal, off-chain (#437).
 *
 * The account's validator module is the enforcing copy of these rules. This function exists so the
 * same decision can be tested without a chain, and so a client can refuse before it asks the user to
 * sign — but a pass here is not proof of enforcement. Only the deployed module can make an
 * out-of-policy payment impossible.
 *
 * The checks run in the order a validator should run them: malformed input fails closed, then the
 * binding fields (network, expiry, asset), then the payee, then the amounts. Every refusal names the
 * rule and quotes the numbers that produced it; "outside policy" alone is not actionable.
 */

import { atomicToHuman, humanToAtomic } from "@paystage/policy";
import type {
  SessionKeyPolicy,
  SessionKeyRule,
  SessionKeySpend,
  SessionKeySpendRecord,
  SessionKeyValidation,
  SessionKeyRefusal,
  ValidateSessionKeySpendAcrossMandatesInput,
  ValidateSessionKeySpendInput,
} from "./types.js";
import { SESSION_KEY_VERSION, SESSION_KEY_WINDOW_SECONDS } from "./types.js";

function denied(rule: SessionKeyRule, reason: string): SessionKeyRefusal {
  return { ok: false, rule, reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** EVM addresses are case-insensitive. A non-EVM payee is compared exactly, as the mandate does. */
function addressEq(a: string, b: string): boolean {
  if (a.startsWith("0x") && b.startsWith("0x")) return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

function format(amount: bigint, spend: SessionKeySpend): string {
  const human = atomicToHuman(amount, spend.decimals);
  return spend.symbol === undefined ? human : `${human} ${spend.symbol}`;
}

/**
 * Apply one session key's policy to a payment.
 *
 * Fails closed: a policy or history this function cannot read is a refusal, never a pass. The function
 * is synchronous and pure; it does not verify the key's signature or the account's deployment, because
 * neither is part of "is this spend inside the policy".
 */
export function validateSessionKeySpend(input: ValidateSessionKeySpendInput): SessionKeyValidation {
  const { policy, spend } = input;
  const now = input.now ?? new Date();

  if (!isRecord(policy)) {
    return denied("malformed", "session-key.malformed: policy is not an object");
  }
  if (policy.v !== SESSION_KEY_VERSION) {
    return denied(
      "malformed",
      `session-key.malformed: unsupported policy version ${JSON.stringify(policy.v)} (this validator understands ${SESSION_KEY_VERSION})`,
    );
  }
  if (typeof policy.expiry !== "string") {
    return denied("malformed", "session-key.malformed: policy.expiry is not a string");
  }
  if (typeof policy.network !== "string" || policy.network.length === 0) {
    return denied("malformed", "session-key.malformed: policy.network is not a CAIP-2 chain id");
  }
  if (typeof policy.asset !== "string" || policy.asset.length === 0) {
    return denied("malformed", "session-key.malformed: policy.asset is not an address");
  }
  if (!Array.isArray(policy.payees)) {
    return denied("malformed", "session-key.malformed: policy.payees is not an array (an omitted list is not 'any payee')");
  }
  if (!isRecord(spend)) {
    return denied("malformed", "session-key.malformed: spend is not an object");
  }
  if (!Number.isInteger(spend.decimals) || spend.decimals < 0) {
    return denied("malformed", `session-key.malformed: decimals ${JSON.stringify(spend.decimals)} is not a non-negative integer`);
  }

  let amount: bigint;
  try {
    if (typeof spend.amount !== "string" || !/^\d+$/.test(spend.amount)) throw new Error("not an atomic integer");
    amount = BigInt(spend.amount);
  } catch {
    return denied("malformed", `session-key.malformed: spend amount ${JSON.stringify(spend.amount)} is not an atomic integer`);
  }

  // The chain binding. The userOp hash already includes chainId and EntryPoint, so a signature cannot
  // cross chains; this check makes the policy itself say out loud which chain it belongs to.
  if (spend.network !== policy.network) {
    return denied(
      "network",
      `session-key.network: payment chain ${JSON.stringify(spend.network)} is not the policy's ${JSON.stringify(policy.network)}`,
    );
  }

  // Expiry before scope: a dead key is not a spending question.
  const expiresAt = Date.parse(policy.expiry);
  if (Number.isNaN(expiresAt)) {
    return denied("malformed", `session-key.malformed: expiry is not a parseable timestamp: ${JSON.stringify(policy.expiry)}`);
  }
  if (now.getTime() > expiresAt) {
    const seconds = Math.round((now.getTime() - expiresAt) / 1000);
    return denied("expiry", `session-key.expiry: key expired ${seconds}s ago (${policy.expiry})`);
  }

  if (!addressEq(spend.asset, policy.asset)) {
    return denied(
      "asset",
      `session-key.asset: payment asset ${spend.asset} is not the policy's asset ${policy.asset}`,
    );
  }

  // An empty list denies every payee. That is the fail-closed reading of a policy that names none.
  if (!policy.payees.some((allowed) => addressEq(allowed, spend.payee))) {
    return denied(
      "payee",
      policy.payees.length === 0
        ? `session-key.payee: policy has an empty payees list, so payee ${spend.payee} is refused`
        : `session-key.payee: payee ${spend.payee} is not in the session key's payees`,
    );
  }

  let perPurchase: bigint;
  let per24h: bigint;
  try {
    perPurchase = humanToAtomic(policy.per_purchase, spend.decimals);
    per24h = humanToAtomic(policy.per_24h, spend.decimals);
  } catch (error) {
    return denied(
      "malformed",
      `session-key.malformed: the policy amount cannot be read at ${spend.decimals} decimals (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  if (amount > perPurchase) {
    return denied(
      "per-purchase",
      `session-key.per-purchase: amount ${format(amount, spend)} exceeds per_purchase ${policy.per_purchase}${spend.symbol === undefined ? "" : ` ${spend.symbol}`}`,
    );
  }

  // Rolling window, half-open at the boundary exactly as `evaluateMandate()` does: a payment at
  // `now - 86400s` no longer counts, so the same history produces the same answer in both packages.
  const cutoff = now.getTime() - SESSION_KEY_WINDOW_SECONDS * 1000;
  let spent = 0n;
  for (const entry of input.history ?? []) {
    if (!isRecord(entry)) {
      return denied("malformed", "session-key.malformed: a spend history entry is not an object");
    }
    const at = Date.parse(entry.at);
    if (Number.isNaN(at)) {
      return denied(
        "malformed",
        `session-key.malformed: spend history entry at ${JSON.stringify(entry.at)} is not a parseable timestamp, so the window cannot be computed`,
      );
    }
    if (at <= cutoff) continue;
    if (typeof entry.amount !== "string" || !/^\d+$/.test(entry.amount)) {
      return denied(
        "malformed",
        `session-key.malformed: spend history amount ${JSON.stringify(entry.amount)} is not an atomic integer`,
      );
    }
    spent += BigInt(entry.amount);
  }

  const total = spent + amount;
  if (total > per24h) {
    return denied(
      "per-24h",
      `session-key.per-24h: ${format(total, spend)} in the last ${SESSION_KEY_WINDOW_SECONDS}s exceeds per_24h ${policy.per_24h}${spend.symbol === undefined ? "" : ` ${spend.symbol}`} (this payment ${format(amount, spend)})`,
    );
  }

  return { ok: true, policy };
}

function sameSigner(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const left = a as { type?: unknown; public_key?: unknown; address?: unknown };
  const right = b as { type?: unknown; public_key?: unknown; address?: unknown };
  if (left.type !== right.type) return false;
  if (left.type === "p256") {
    return (
      typeof left.public_key === "string" &&
      typeof right.public_key === "string" &&
      left.public_key.toLowerCase() === right.public_key.toLowerCase()
    );
  }
  return (
    left.type === "eoa" &&
    typeof left.address === "string" &&
    typeof right.address === "string" &&
    addressEq(left.address, right.address)
  );
}

/**
 * Apply one policy against the rolling 24h history shared by every mandate installed for the same
 * account, asset and agent key (#1180).
 *
 * A mandate maps to a session-key policy; a second mandate for the same agent used to get its own
 * history ring, so two mandates doubled the per-day ceiling. Here the group is checked to be one
 * budget boundary (same account, asset and signer) and the active policy's window is evaluated over
 * the shared history. A group that mixes any of those is refused as malformed rather than narrowed.
 */
export function validateSessionKeySpendAcrossMandates(
  input: ValidateSessionKeySpendAcrossMandatesInput,
): SessionKeyValidation {
  const { policies, policy } = input;
  if (!Array.isArray(policies) || policies.length === 0) {
    return denied(
      "malformed",
      "session-key.malformed: policies must contain at least the active policy",
    );
  }
  if (!isRecord(policy)) {
    return denied("malformed", "session-key.malformed: policy is not an object");
  }
  for (const entry of policies) {
    if (!isRecord(entry)) {
      return denied("malformed", "session-key.malformed: policies contains a non-object policy");
    }
    if (
      typeof entry.account !== "string" ||
      typeof entry.asset !== "string" ||
      typeof policy.account !== "string" ||
      typeof policy.asset !== "string" ||
      !addressEq(entry.account, policy.account) ||
      !addressEq(entry.asset, policy.asset) ||
      !sameSigner(entry.key, policy.key)
    ) {
      return denied(
        "malformed",
        "session-key.malformed: policies mixes accounts, assets or agent keys; a per-day budget is shared only by one account, asset and agent key",
      );
    }
  }

  return validateSessionKeySpend({
    policy,
    spend: input.spend,
    history: input.history ?? [],
    now: input.now ?? new Date(),
  });
}

/** Exported for tests and for callers that want the same ordering without re-implementing it. */
export type { SessionKeySpend, SessionKeySpendRecord, SessionKeyPolicy };

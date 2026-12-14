/**
 * The spend policy for `@paystage/mcp-pay`.
 *
 * Three questions are asked of every 402 challenge before anything signs:
 *
 *  1. `max_amount` — is the quoted amount at or under the policy ceiling?
 *  2. `unknown_payee` — when the policy says `deny`, is the payee on the known list?
 *  3. `velocity` — do the rolling windows (count and/or amount) still have room for this payment?
 *
 * Every refusal names the rule that fired. A refused challenge never reaches `createPaymentPayload`, so no
 * signature is produced. `evaluatePolicy` is pure; the proxy is what owns the clock and the payment history.
 */

import { readFile } from "node:fs/promises";
import { humanToAtomic } from "@paystage/policy";
import { checkVelocity } from "@paystage/velocity";
import type { VelocityAction, VelocityWindow } from "@paystage/velocity";

/** A decimal amount and the decimals it is expressed in. `{ value: "0.01", decimals: 6 }` is 10,000 atomic USDC units. */
export interface AmountSpec {
  value: string;
  decimals: number;
}

export interface McpPayPolicy {
  /** Ceiling for one payment. Required: an absent ceiling is not a policy. */
  max_amount: AmountSpec;
  /** CAIP-2 network the payment must be on. Required: a cap in another chain's units is not the cap. */
  network: string;
  /** Asset contract the payment must settle. Required: the cap's decimals only mean something for a named asset. */
  asset: string;
  /** `deny` refuses a `payTo` that is not on `allowed_pay_to`; `allow` skips the payee check. Default `deny` (fail closed). */
  unknown_payee: "allow" | "deny";
  /** Known payees. Addresses are compared case-insensitively. An empty list with `deny` refuses every payee. */
  allowed_pay_to: string[];
  /** Rolling windows, exactly the `@paystage/velocity` `checkVelocity` windows. */
  velocity: VelocityWindow[];
}

export type PolicyRule =
  | "max_amount"
  | "network"
  | "asset"
  | "unknown_payee"
  | "velocity"
  | "unreadable_challenge";

/** The facts a 402 challenge commits to that the policy judges. */
export interface ChallengeFacts {
  amountAtomic: bigint;
  payee: string;
  network: string;
  asset: string;
  scheme: string;
}

export interface PolicyEvaluation {
  decision: "allow" | "deny";
  /** Present only on a refusal. */
  rule?: PolicyRule;
  reason: string;
  amountAtomic: bigint;
  maxAmountAtomic: bigint;
  payee: string;
  network: string;
}

/** A policy that cannot be read is refused by name rather than silently treated as permission. */
export class PolicyError extends Error {
  readonly code = "invalid_policy";

  constructor(message: string) {
    super(`invalid_policy: ${message}`);
    this.name = "PolicyError";
  }
}

/** A refusal that names the policy rule. Thrown before any signature exists. */
export class PolicyRefusalError extends Error {
  readonly code = "policy_refused";
  readonly rule: PolicyRule;

  constructor(rule: PolicyRule, reason: string) {
    super(`paystage mcp-pay: refused: rule=${rule}: ${reason}`);
    this.name = "PolicyRefusalError";
    this.rule = rule;
  }
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const NETWORK = /^[a-z0-9-]+:[A-Za-z0-9._:-]+$/;
const DECIMAL = /^\d+(?:\.\d+)?$/;

function object(value: unknown, where: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new PolicyError(`${where} must be an object`);
  }
  return value as Record<string, unknown>;
}

function onlyKeys(value: Record<string, unknown>, allowed: string[], where: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new PolicyError(`${where}.${key} is not a recognised field`);
    }
  }
}

function amountSpec(value: unknown, where: string): AmountSpec {
  const spec = object(value, where);
  onlyKeys(spec, ["value", "decimals"], where);
  if (typeof spec.value !== "string" || !DECIMAL.test(spec.value)) {
    throw new PolicyError(`${where}.value must be a decimal string such as "0.01"`);
  }
  if (!Number.isInteger(spec.decimals) || (spec.decimals as number) < 0 || (spec.decimals as number) > 36) {
    throw new PolicyError(`${where}.decimals must be an integer from 0 to 36`);
  }
  return { value: spec.value, decimals: spec.decimals as number };
}

function velocityWindow(value: unknown, index: number): VelocityWindow {
  const where = `velocity.windows[${index}]`;
  const window = object(value, where);
  onlyKeys(window, ["window_seconds", "max_count", "max_amount", "per_payee_max_amount"], where);
  if (!Number.isInteger(window.window_seconds) || (window.window_seconds as number) <= 0) {
    throw new PolicyError(`${where}.window_seconds must be a positive integer`);
  }
  if (
    window.max_count !== undefined &&
    (!Number.isInteger(window.max_count) || (window.max_count as number) <= 0)
  ) {
    throw new PolicyError(`${where}.max_count must be a positive integer when present`);
  }
  const out: VelocityWindow = { window_seconds: window.window_seconds as number };
  if (window.max_count !== undefined) out.max_count = window.max_count as number;
  if (window.max_amount !== undefined) out.max_amount = amountSpec(window.max_amount, `${where}.max_amount`);
  if (window.per_payee_max_amount !== undefined) {
    out.per_payee_max_amount = amountSpec(window.per_payee_max_amount, `${where}.per_payee_max_amount`);
  }
  return out;
}

/**
 * Validate a parsed policy document. Unknown fields are errors, not ignored: a policy typo that silently
 * disables a rule is the failure this parser exists to prevent.
 */
export function parsePolicy(value: unknown): McpPayPolicy {
  const root = object(value, "policy");
  onlyKeys(
    root,
    ["max_amount", "network", "asset", "unknown_payee", "allowed_pay_to", "velocity"],
    "policy",
  );
  if (root.max_amount === undefined) {
    throw new PolicyError("policy.max_amount is required and no default ceiling is assumed");
  }
  const maxAmount = amountSpec(root.max_amount, "max_amount");

  if (root.network === undefined) {
    throw new PolicyError(
      'policy.network is required: a cap is denominated on one network, so name it (e.g. "eip155:8453")',
    );
  }
  if (typeof root.network !== "string" || !NETWORK.test(root.network)) {
    throw new PolicyError('policy.network must be a CAIP-2 identifier such as "eip155:8453"');
  }
  const network = root.network;

  if (root.asset === undefined) {
    throw new PolicyError(
      "policy.asset is required: max_amount.decimals only mean something for a named asset",
    );
  }
  if (typeof root.asset !== "string" || !ADDRESS.test(root.asset)) {
    throw new PolicyError("policy.asset must be a 0x-prefixed 20-byte token address");
  }
  const asset = root.asset.toLowerCase();

  const unknownPayee = root.unknown_payee ?? "deny";
  if (unknownPayee !== "allow" && unknownPayee !== "deny") {
    throw new PolicyError('policy.unknown_payee must be "allow" or "deny"');
  }

  const payeesValue = root.allowed_pay_to ?? [];
  if (!Array.isArray(payeesValue)) {
    throw new PolicyError("policy.allowed_pay_to must be an array of addresses");
  }
  const allowedPayTo = payeesValue.map((payee, index) => {
    if (typeof payee !== "string" || !ADDRESS.test(payee)) {
      throw new PolicyError(`policy.allowed_pay_to[${index}] must be a 0x-prefixed 20-byte address`);
    }
    return payee.toLowerCase();
  });

  const velocityValue = root.velocity ?? { windows: [] };
  const velocity = object(velocityValue, "velocity");
  onlyKeys(velocity, ["windows"], "velocity");
  if (!Array.isArray(velocity.windows)) {
    throw new PolicyError("velocity.windows must be an array");
  }
  const windows = velocity.windows.map((window, index) => velocityWindow(window, index));

  return {
    max_amount: maxAmount,
    network,
    asset,
    unknown_payee: unknownPayee,
    allowed_pay_to: allowedPayTo,
    velocity: windows,
  };
}

/** Read and validate `policy.json`. Throws `PolicyError` with the failing field named. */
export async function loadPolicyFile(path: string): Promise<McpPayPolicy> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PolicyError(`cannot read ${path}: ${message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PolicyError(`${path} is not valid JSON: ${message}`);
  }
  return parsePolicy(parsed);
}

/**
 * Judge one challenge against the policy.
 *
 * `history` is the list of payments this process already allowed (the proxy appends one before the
 * signature is produced, so a failed signing still consumes the window). The proposed payment is
 * added by `checkVelocity` itself, so it must not be in `history`.
 */
export function evaluatePolicy(args: {
  policy: McpPayPolicy;
  challenge: ChallengeFacts;
  history?: VelocityAction[];
  now_ms?: number;
}): PolicyEvaluation {
  const { policy, challenge } = args;
  const maxAmountAtomic = humanToAtomic(policy.max_amount.value, policy.max_amount.decimals);
  const base = {
    amountAtomic: challenge.amountAtomic,
    maxAmountAtomic,
    payee: challenge.payee,
    network: challenge.network,
  };

  if (challenge.amountAtomic > maxAmountAtomic) {
    return {
      ...base,
      decision: "deny",
      rule: "max_amount",
      reason: `amount ${challenge.amountAtomic.toString()} atomic exceeds max_amount ${maxAmountAtomic.toString()} atomic`,
    };
  }

  if (challenge.network !== policy.network) {
    return {
      ...base,
      decision: "deny",
      rule: "network",
      reason: `network ${challenge.network || "(none)"} is not policy.network ${policy.network}`,
    };
  }

  if (challenge.asset.toLowerCase() !== policy.asset) {
    return {
      ...base,
      decision: "deny",
      rule: "asset",
      reason: `asset ${challenge.asset || "(none)"} is not policy.asset ${policy.asset}`,
    };
  }

  if (
    policy.unknown_payee === "deny" &&
    !policy.allowed_pay_to.includes(challenge.payee.toLowerCase())
  ) {
    return {
      ...base,
      decision: "deny",
      rule: "unknown_payee",
      reason:
        `payee ${challenge.payee} is not in allowed_pay_to (unknown_payee: deny); ` +
        `add this line to allowed_pay_to in the policy file: "${challenge.payee}"`,
    };
  }

  if (policy.velocity.length > 0) {
    const result = checkVelocity({
      history: args.history ?? [],
      proposed: {
        timestamp_ms: args.now_ms ?? Date.now(),
        amount_atomic: challenge.amountAtomic,
        payee: challenge.payee,
      },
      windows: policy.velocity,
      now_ms: args.now_ms,
    });
    if (result.decision === "deny") {
      return {
        ...base,
        decision: "deny",
        rule: "velocity",
        reason: result.reasons.join("; "),
      };
    }
  }

  return {
    ...base,
    decision: "allow",
    reason: "within max_amount, network/asset constraints, allowed_pay_to and velocity windows",
  };
}

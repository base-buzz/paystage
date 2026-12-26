import type { Policy } from "./types.js";
import {
  createSink,
  parseNode,
  PolicyParseError,
  type Field,
  type Refinement,
  type Schema,
  type SchemaSink,
} from "./guards.js";

export { PolicyParseError } from "./guards.js";
export type { PolicyIssue } from "./guards.js";

/**
 * The policy schema. These are hand-written guards (#181) — the same accepted inputs, rejected
 * inputs, unknown-key stripping and error text as the zod schemas they replace. `guards.ts`
 * explains the engine and why it exists; this file is only the shape of v1.
 *
 * The regexes are the schema: an address is an address because it matches one of them, and the
 * pattern is repeated into the error message, so changing one changes the user-facing text.
 */
const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const VM_ADDRESS = /^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;
const NETWORK_ID = /^(eip155:\d+|solana:\*|solana:[1-9A-HJ-NP-Za-km-z]{32,44})$/;
const AMOUNT_VALUE = /^\d+(?:\.\d+)?$/;
/** ISO 8601 date or timestamp with an explicit zone offset (or Z), as `valid_from` accepts. */
const ISO_DATE_OR_INSTANT =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

const evmAddress: Schema = {
  kind: "string",
  pattern: EVM_ADDRESS,
  patternMessage: "Expected a 0x-prefixed Ethereum address",
};

/**
 * A payee or asset address on any chain the evaluator understands.
 *
 * Solana addresses are base58 and case-sensitive; EVM addresses are 0x-prefixed hex and are
 * compared case-insensitively. Accepting both here is what lets one policy name a Solana mint
 * and payee without a second chain module.
 */
const vmAddress: Schema = {
  kind: "string",
  pattern: VM_ADDRESS,
  patternMessage: "Expected a 0x-prefixed Ethereum address or a base58 Solana address",
};

/** CAIP-2 ids the evaluator can match: EVM chains, Solana networks, and `@x402/svm`'s wildcard. */
const networkId: Schema = {
  kind: "string",
  pattern: NETWORK_ID,
  patternMessage: "Expected a network id like eip155:8453 or solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

const amountSpec: Schema = {
  kind: "object",
  fields: [
    {
      key: "value",
      schema: {
        kind: "string",
        pattern: AMOUNT_VALUE,
        patternMessage: "Amount value must be a non-negative decimal string",
      },
    },
    { key: "asset", schema: { kind: "string", min: 1 } },
    { key: "decimals", schema: { kind: "number", integer: true, minimum: 0 } },
  ],
};

const asset: Schema = {
  kind: "object",
  fields: [
    { key: "symbol", schema: { kind: "string", min: 1 } },
    { key: "decimals", schema: { kind: "number", integer: true, minimum: 0 } },
    { key: "address", schema: vmAddress },
    /**
     * Optional since #37: an asset can be named by address for any allowed network.
     *
     * USDC is the same contract story on every chain a policy allows, and requiring a policy to repeat the entry per network is
     * how a stale duplicate gets missed. Omitting `network` means "this address, wherever `allowed_networks` permits" — the
     * network allow-list still decides which chains are reachable, so this widens nothing beyond what the operator already
     * listed.
     */
    { key: "network", schema: networkId, optional: true },
    /**
     * A regulated instrument (for example a tokenized security, #1272). Absent means false, so
     * an existing policy is unchanged and the evaluator adds no rule transcript for it.
     */
    { key: "regulated", schema: { kind: "boolean" }, optional: true },
  ],
};

const velocityAmount: Schema = {
  kind: "object",
  fields: [
    {
      key: "value",
      schema: {
        kind: "string",
        pattern: AMOUNT_VALUE,
        patternMessage: "Amount value must be a non-negative decimal string",
      },
    },
    { key: "decimals", schema: { kind: "number", integer: true, minimum: 0 } },
    { key: "asset", schema: { kind: "string", min: 1 }, optional: true },
  ],
};

const hour: Schema = { kind: "number", integer: true, minimum: 0, maximum: 23 };
const hourRange: Schema = { kind: "tuple", items: [hour, hour] };

const timeWindow: Schema = {
  kind: "object",
  fields: [
    { key: "allowed_hours_utc", schema: hourRange, optional: true },
    { key: "blocked_hours_utc", schema: hourRange, optional: true },
  ],
  refine: (value, sink) => {
    if ((value.allowed_hours_utc === undefined) === (value.blocked_hours_utc === undefined)) {
      sink.soft({
        code: "custom",
        path: ["time_window"],
        message: "time_window needs exactly one of allowed_hours_utc or blocked_hours_utc",
      });
    }
  },
};

const velocityWindow: Schema = {
  kind: "object",
  fields: [
    {
      key: "window_seconds",
      schema: { kind: "number", integer: true, minimum: 0, minimumInclusive: false },
    },
    { key: "max_count", schema: { kind: "number", integer: true, minimum: 0 }, optional: true },
    { key: "max_amount", schema: velocityAmount, optional: true },
    /**
     * A ceiling per payee inside this window (#39).
     *
     * The aggregate ceiling does not stop one compromised seller address: every payment can be small, spread across the
     * day, and the daily total still looks normal. This bounds a single counterparty instead. Actions without a `payee`
     * are counted toward the aggregate only, because attributing them to a payee would be inventing one.
     */
    { key: "per_payee_max_amount", schema: velocityAmount, optional: true },
  ],
};

const velocity: Schema = {
  kind: "object",
  fields: [{ key: "windows", schema: { kind: "array", element: velocityWindow, min: 1 } }],
};

/**
 * Risk-based friction (#414). Shape only — the evaluator decides which threshold fires and names it.
 *
 * At least one threshold is required: a `step_up` block with no thresholds would be a rule that can never fire,
 * which reads as protection while doing nothing. `answers` is a non-empty list because a step-up answerable only
 * by a human is the outage the design constraint forbids.
 */
const stepUp: Schema = {
  kind: "object",
  fields: [
    { key: "amount_above", schema: amountSpec, optional: true },
    { key: "unknown_payee", schema: { kind: "boolean" }, optional: true },
    { key: "first_payment_from_payer", schema: { kind: "boolean" }, optional: true },
    {
      key: "answers",
      schema: {
        kind: "array",
        element: {
          kind: "enum",
          values: ["pre_signed_allowance", "second_key", "bounded_auto_approve"],
        },
        min: 1,
      },
      optional: true,
    },
  ],
  refine: (value, sink) => {
    if (
      value.amount_above === undefined &&
      value.unknown_payee !== true &&
      value.first_payment_from_payer !== true
    ) {
      sink.soft({
        code: "custom",
        path: ["step_up"],
        message:
          "step_up needs at least one threshold: amount_above, unknown_payee, or first_payment_from_payer",
      });
    }
  },
};

/**
 * Payer-age friction (#409). Shape only — the evaluator decides whether the resolved age makes the
 * payer new. The threshold is a positive integer because a zero-day window would make no payer new
 * and a negative one is meaningless; both are configuration errors, not a disabled rule.
 */
const payerAge: Schema = {
  kind: "object",
  fields: [
    {
      key: "younger_than_days",
      schema: { kind: "number", integer: true, minimum: 0, minimumInclusive: false },
    },
    { key: "amount_above", schema: amountSpec },
  ],
};

/**
 * Per-agent overlays. Shape is validated here; the *narrowing* rule is enforced in
 * `resolveAgentPolicy`, because it needs the surrounding policy to compare against.
 */
const agentBudget: Schema = {
  kind: "object",
  fields: [
    { key: "max_amount", schema: amountSpec, optional: true },
    { key: "daily_cap", schema: amountSpec, optional: true },
    { key: "allowed_pay_to", schema: { kind: "array", element: vmAddress }, optional: true },
    { key: "allowed_assets", schema: { kind: "array", element: asset }, optional: true },
    { key: "allowed_networks", schema: { kind: "array", element: networkId }, optional: true },
    { key: "unknown_payee", schema: { kind: "enum", values: ["review", "deny"] }, optional: true },
    { key: "require_human_above", schema: amountSpec, optional: true },
    { key: "velocity", schema: velocity, optional: true },
  ],
};

const substitutes: Schema = {
  kind: "record",
  value: { kind: "array", element: vmAddress, min: 1 },
};

/**
 * Cross-field checks. These exist because each one was a live hole:
 *
 *  - `max_amount.decimals` disagreeing with the asset it caps silently rescales the ceiling.
 *    `{ value: "0.05", decimals: 18 }` against a 6-decimal USDC asset is a 10^12 times larger
 *    cap — a policy that looks correct judges 40,000 USDC as `pay`.
 *  - A `value` with more places than `decimals` used to pass parsing and then throw inside
 *    `evaluatePayment`, i.e. at request time rather than construction time.
 *  - An allowed asset with no cap is uncapped, which is not what "max_amount is the ceiling"
 *    says. Opting in is explicit because guessing intent about money is not our job.
 */
const POLICY_FIELDS: readonly Field[] = [
  { key: "version", schema: { kind: "literal", value: 1 } },
  { key: "max_amount", schema: amountSpec },
  { key: "daily_cap", schema: amountSpec, optional: true },
  { key: "allowed_pay_to", schema: { kind: "array", element: vmAddress, min: 1 } },
  { key: "allowed_assets", schema: { kind: "array", element: asset, min: 1 } },
  /**
   * A policy caps ONE asset by name. Allowing others without saying so is how an uncapped
   * asset slips past a reader who thinks `max_amount` is the ceiling — opt in deliberately.
   */
  { key: "allow_uncapped_assets", schema: { kind: "boolean" }, optional: true },
  { key: "allowed_networks", schema: { kind: "array", element: networkId, min: 1 } },
  {
    key: "max_timeout_seconds",
    schema: { kind: "number", integer: true, minimum: 0, minimumInclusive: false },
  },
  /**
   * When an agent may pay, in UTC.
   *
   * `allowed_hours_utc: [9, 17]` permits 09:00–17:00 UTC; `[22, 6]` wraps midnight. Half-open: [start, end), so a
   * window of [9, 9] is empty rather than all day — an ambiguous rule should refuse, not permit.
   */
  { key: "time_window", schema: timeWindow, optional: true },
  { key: "require_human_above", schema: amountSpec, optional: true },
  /**
   * Categories the principal allows a purchase to be in (#1325, #1323).
   *
   * The 402 challenge carries no category. A seller-declared category from a manifest or
   * directory record is the only category input; a wallet's observed facts describe the payee
   * rather than what the payment buys and are never substituted here.
   */
  { key: "allowed_categories", schema: { kind: "array", element: { kind: "string", min: 1 }, min: 1 }, optional: true },
  /**
   * What to do when the category is undeclared, unattested or outside `allowed_categories`
   * (#1325): `deny` (default) refuses it; `review` sends it to a human. A seller declaration is
   * never treated as a verification either way.
   */
  { key: "category_action", schema: { kind: "enum", values: ["review", "deny"] }, optional: true },
  /**
   * Terms the 402 resource description must contain (#1323).
   */
  {
    key: "required_terms",
    schema: { kind: "array", element: { kind: "string", min: 1 }, min: 1 },
    optional: true,
  },
  /** Allowed payee → stand-in addresses (#1323). */
  { key: "substitutes", schema: substitutes, optional: true },
  {
    key: "valid_from",
    schema: {
      kind: "string",
      pattern: ISO_DATE_OR_INSTANT,
      patternMessage: "Expected an ISO 8601 date or timestamp, e.g. 2026-12-15T00:00:00Z",
    },
    optional: true,
  },
  { key: "step_up", schema: stepUp, optional: true },
  { key: "payer_age", schema: payerAge, optional: true },
  { key: "unknown_payee", schema: { kind: "enum", values: ["review", "deny"] } },
  {
    key: "max_auth_validity_seconds",
    schema: { kind: "number", integer: true, minimum: 0, minimumInclusive: false },
    optional: true,
  },
  { key: "allowed_spenders", schema: { kind: "array", element: evmAddress }, optional: true },
  { key: "disallow_unlimited_approvals", schema: { kind: "boolean" }, optional: true },
  { key: "velocity", schema: velocity, optional: true },
  { key: "agents", schema: { kind: "record", value: agentBudget }, optional: true },
];

const policyRefine: Refinement = (value, sink: SchemaSink): void => {
  // `allow_uncapped_assets` is part of the schema but is deliberately absent from the exported
  // `Policy` interface (it only affects parsing); keep the public type unchanged.
  const policy = value as unknown as Policy & { allow_uncapped_assets?: boolean };
  const decimalPlaces = (amount: string): number => {
    const dot = amount.indexOf(".");
    return dot === -1 ? 0 : amount.length - dot - 1;
  };

  // 0. `valid_from` must be a real instant, not just a string that matches the shape.
  if (policy.valid_from !== undefined && Number.isNaN(Date.parse(policy.valid_from))) {
    sink.soft({
      code: "custom",
      path: ["valid_from"],
      message: `valid_from "${policy.valid_from}" is not a parseable ISO 8601 date/time`,
    });
  }

  // 0.1. `substitutes` is allowed payee → stand-ins. Keys must be addresses already in the
  // allow-list; a stand-in for a payee the policy does not allow would be a widening, not a
  // substitution.
  if (policy.substitutes !== undefined) {
    const allEvm = /^0x[a-fA-F0-9]{40}$/;
    for (const key of Object.keys(policy.substitutes)) {
      if (!allEvm.test(key) && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key)) {
        sink.soft({
          code: "custom",
          path: ["substitutes", key],
          message: `substitutes key "${key}" is not a payee address`,
        });
        continue;
      }
      // EVM addresses compare case-insensitively; Solana base58 is case-sensitive. Matching the
      // evaluator's `addressEq` here keeps a wrong-case base58 key from parsing and then failing
      // every substitution at payment time.
      const keyAllowed = allEvm.test(key)
        ? policy.allowed_pay_to.some((allowed) => allowed.toLowerCase() === key.toLowerCase())
        : policy.allowed_pay_to.includes(key);
      if (!keyAllowed) {
        sink.soft({
          code: "custom",
          path: ["substitutes", key],
          message: `substitutes key "${key}" is not in allowed_pay_to — a stand-in must belong to an allowed payee`,
        });
      }
    }
  }

  // 1. The cap's precision must fit the cap's own decimals. This used to parse fine and then
  //    throw inside evaluatePayment — a 400 on a live request instead of a construction error.
  for (const [field, spec] of [
    ["max_amount", policy.max_amount],
    ["daily_cap", policy.daily_cap],
    ["step_up.amount_above", policy.step_up?.amount_above],
    ["payer_age.amount_above", policy.payer_age?.amount_above],
  ] as const) {
    if (spec === undefined) continue;
    if (decimalPlaces(spec.value) > spec.decimals) {
      sink.soft({
        code: "custom",
        path: [...field.split("."), "value"],
        message: `${field}.value "${spec.value}" has more decimal places than ${field}.decimals (${spec.decimals})`,
      });
    }
  }

  // 2. The drain. decimals must describe the same unit as the asset the cap names: the same
  //    "0.05" with 18 decimals against a 6-decimal asset is a cap 10^12 times too large.
  const named = policy.allowed_assets.find((entry) => entry.symbol === policy.max_amount.asset);
  if (named !== undefined && named.decimals !== policy.max_amount.decimals) {
    const factor = Math.abs(policy.max_amount.decimals - named.decimals);
    sink.soft({
      code: "custom",
      path: ["max_amount", "decimals"],
      message:
        `max_amount.decimals is ${policy.max_amount.decimals} but asset "${named.symbol}" has ` +
        `${named.decimals} decimals — the cap would be 10^${factor} times ` +
        `${policy.max_amount.decimals > named.decimals ? "too large" : "too small"}`,
    });
  }

  // 2.5. The same unit check for `require_human_above`: a threshold written with the wrong
  //     decimals is read against the asset's atomic units, so it would fail open and turn a
  //     payment that should be reviewed into `pay`.
  const humanNamed = policy.allowed_assets.find((entry) => entry.symbol === policy.require_human_above?.asset);
  if (
    policy.require_human_above !== undefined &&
    humanNamed !== undefined &&
    humanNamed.decimals !== policy.require_human_above.decimals
  ) {
    const factor = Math.abs(policy.require_human_above.decimals - humanNamed.decimals);
    sink.soft({
      code: "custom",
      path: ["require_human_above", "decimals"],
      message:
        `require_human_above.decimals is ${policy.require_human_above.decimals} but asset "${humanNamed.symbol}" has ` +
        `${humanNamed.decimals} decimals — the threshold would be 10^${factor} times ` +
        `${policy.require_human_above.decimals > humanNamed.decimals ? "too large" : "too small"}`,
    });
  }

  // 3. Duplicate symbols make the checks above ambiguous: `find()` picks the first, and the
  //    uncapped filter matches by symbol, so a second entry with the same ticker and
  //    different decimals was neither capped nor caught. A policy needing two same-ticker
  //    assets can give one of them a distinct symbol.
  // Keyed on symbol AND network. USDC on mainnet and USDC on Sepolia are different assets
  // that legitimately share a ticker — a symbol-only rule rejected valid policies, which CI
  // caught because the local suite ran the previously built schema. The hole needs the same
  // ticker on the SAME chain at a different scale.
  const keys = policy.allowed_assets.map((entry) => `${entry.symbol}@${entry.network}`);
  const duplicates = keys.filter((key, index) => keys.indexOf(key) !== index);
  if (duplicates.length > 0) {
    sink.soft({
      code: "custom",
      path: ["allowed_assets"],
      message:
        `duplicate asset ${[...new Set(duplicates)].map((duplicate) => `"${duplicate}"`).join(", ")} — same ticker on the same chain; ` +
        `rename one if they are genuinely different assets`,
    });
  }

  // 4. An allowed asset with no cap is uncapped, which contradicts "max_amount is the ceiling".
  const uncapped = policy.allowed_assets.filter((entry) => entry.symbol !== policy.max_amount.asset);
  if (uncapped.length > 0 && policy.allow_uncapped_assets !== true) {
    sink.soft({
      code: "custom",
      path: ["allowed_assets"],
      message:
        `allowed_assets includes ${uncapped.map((entry) => `"${entry.symbol}"`).join(", ")}, which no cap covers — ` +
        `max_amount only caps "${policy.max_amount.asset}". Set allow_uncapped_assets: true if that is intended`,
    });
  }
};

const POLICY: Schema = { kind: "object", fields: POLICY_FIELDS, refine: policyRefine };

/**
 * The field map, keyed by name. `@paystage/payment-policy` reads the key set from `shape` to
 * refuse unknown fields; the values are this package's schema nodes and are not consumer API.
 */
export const POLICY_SHAPE: Readonly<Record<string, Schema>> = Object.freeze(
  Object.fromEntries(POLICY_FIELDS.map((field) => [field.key, field.schema])),
);

export interface PolicySchemaApi {
  readonly shape: Readonly<Record<string, Schema>>;
  parse(input: unknown): Policy;
  safeParse(input: unknown):
    | { success: true; data: Policy }
    | { success: false; error: PolicyParseError };
}

export const PolicySchema: PolicySchemaApi = {
  shape: POLICY_SHAPE,
  parse(input: unknown): Policy {
    const sink = createSink();
    const value = parseNode(POLICY, input, [], sink) as Policy;
    if (sink.issues.length > 0) throw new PolicyParseError(sink.issues);
    return value;
  },
  safeParse(input: unknown) {
    try {
      return { success: true, data: PolicySchema.parse(input) };
    } catch (error) {
      if (error instanceof PolicyParseError) return { success: false, error };
      throw error;
    }
  },
};

export type PolicyFromSchema = Policy;

export type ParsedPolicy = Policy;

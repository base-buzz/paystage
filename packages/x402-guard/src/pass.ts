/**
 * The VouchGuard pass, read by the payment guard before anything is signed (#1319).
 *
 * A `vouchguard_passes` row used to be a display record only: apps/vouchguard rendered it and
 * nothing on the payment path consulted it. This module is the enforcement point. The guard
 * (`guardFetch`, `paystageClientHook`, `evaluateBeforeCreation` and `@paystage/x402-guarded-client`)
 * reads the pass and evaluates it against the 402 requirement **before** the wallet signs.
 *
 * What it enforces, in the suite's envelope vocabulary:
 *
 *  - `c_tx`  — per-payment cap, in exact atomic units (BigInt, never a float).
 *  - `c_cum` — cumulative cap over a fixed UTC day (`max_per_day_usdc`) and an optional
 *              never-renewing lifetime cap (`max_total_usdc`). The spend record is an injected
 *              `PassLedger`; the file-backed ledger survives a process restart (c_cum-03).
 *  - `M`     — allowed payees (`payees[]`).
 *  - `W`     — expiry (`expires_at`) and the W-03 rule: a 402 whose `maxTimeoutSeconds` would
 *              let the authorization settle after `expires_at` is refused before it is signed.
 *  - `W-02`  — optional `validFrom` on the pass if a row carries one; the policy owns the
 *              general policy-level window (#1323).
 *
 * The pass is an *additional* restriction. The policy is still evaluated; a verdict is `pay`
 * only when both agree. A malformed pass, an unreadable ledger or a ledger write failure fails
 * closed.
 */

import { humanToAtomic, atomicToHuman } from "@paystage/policy";

/** The stable rule ids a pass refusal carries. They are identifiers, not prose to be parsed. */
export const PASS_RULES = {
  malformed: "pass.malformed",
  revoked: "pass.revoked",
  expired: "pass.expired",
  notYetValid: "pass.not_yet_valid",
  timeoutExceedsExpiry: "pass.max_timeout_exceeds_expiry",
  payee: "pass.payee",
  network: "pass.network",
  perCallCap: "pass.per_call_cap",
  perDayCap: "pass.per_day_cap",
  totalCap: "pass.total_cap",
  unreadableAmount: "pass.unreadable_amount",
  ledgerUnavailable: "pass.ledger_unavailable",
} as const;

export type PassRule = (typeof PASS_RULES)[keyof typeof PASS_RULES];

/** The pass authority the guard reads. Amounts are whole USDC decimal strings, as stored. */
export interface VouchPass {
  id: string;
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  /** Optional lifetime ceiling; absent means the cap renews each UTC day. */
  maxTotalUsdc?: string;
  expiresAt: string;
  payees: string[];
  revokedAt?: string | null;
  allowedNetworks?: string[];
  mandateSerial?: string | null;
  /** Optional not-before instant; absent means no start restriction is expressed. */
  validFrom?: string | null;
}

export type PassLedgerOutcome = "allowed" | "refused";

/**
 * The 402 quote an attempt faced (#1904).
 *
 * This is a copy of the challenge's facts — amount, payee, resource, network — written beside
 * the decision so an allowed or refused attempt joins to the offer it saw. It is never a
 * substitute quote: the guard refuses an over-cap call and does not lower or replace it.
 */
export interface PassQuoteDetails {
  /** The quoted amount in atomic units, exactly as the 402 carried it. */
  amountAtomic: string;
  /** The quoted payee (the 402's `payTo`), when readable. */
  payee?: string;
  /** The 402's `resource.url`, or the request URL when the challenge named none. */
  resource?: string;
  network?: string;
  asset?: string;
  scheme?: string;
  x402Version?: number;
}

/** One line in a pass's spend ledger. */
export interface PassLedgerEntry {
  passId: string;
  /** ISO 8601 instant of the attempt. */
  at: string;
  /** Atomic units as an integer string. */
  amountAtomic: string;
  outcome?: PassLedgerOutcome;
  payee?: string;
  network?: string;
  asset?: string;
  /** The rule id that refused the attempt, when `outcome` is `refused`. */
  rule?: string;
  requestId?: string;
  tx?: string;
  /** The 402 quote this attempt faced (#1904); absent on entries written before it existed. */
  quote?: PassQuoteDetails;
}

/**
 * The persistence seam. A ledger is read before a cumulative decision and appended on every
 * attempt; a file-backed implementation is in `pass-ledger.ts` and survives a restart.
 */
export interface PassLedger {
  list(passId: string): Promise<readonly PassLedgerEntry[]> | readonly PassLedgerEntry[];
  append(entry: PassLedgerEntry): Promise<void> | void;
}

/** A pass source: a raw row/object, a function, or an object with a `get()` method. */
export type VouchPassSpec =
  | VouchPass
  | Record<string, unknown>
  | null
  | undefined
  | (() => unknown | Promise<unknown>)
  | { get: () => unknown | Promise<unknown> };

export interface PassRequirementLike {
  amount?: string;
  maxAmountRequired?: string;
  payee?: string;
  payTo?: string;
  network?: string;
  asset?: string;
  scheme?: string;
  maxTimeoutSeconds?: number;
}

export interface EvaluatePassInput {
  /** The pass row/object, or a resolver returning one. A null/absent value refuses. */
  pass: VouchPassSpec;
  requirements: PassRequirementLike;
  ledger?: PassLedger;
  /** Injectable clock; defaults to wall time. */
  now?: Date;
  /** Decimals of the challenge asset. Defaults to 6 (USDC). */
  decimals?: number;
  /** Set false when the caller records the decision itself. Default true. */
  record?: boolean;
  requestId?: string;
  /** The 402's `resource.url` (or request URL) for the quote join (#1904). */
  resource?: string;
  /** The 402's `x402Version`, when known, for the quote join (#1904). */
  x402Version?: number;
}

export interface PassEvaluation {
  /** Pass-scoped verdict: `pay` or `do_not_pay`. */
  verdict: "pay" | "do_not_pay";
  allowed: boolean;
  reasonCodes: string[];
  reasons: string[];
  passId?: string;
  spentTodayAtomic?: string;
  spentTotalAtomic?: string;
  remainingDayAtomic?: string;
  remainingTotalAtomic?: string;
  /** The 402 quote this attempt faced (#1904); absent when the requirement carried no readable amount. */
  quote?: PassQuoteDetails;
}

const AMOUNT_RE = /^\d+(?:\.\d{1,6})?$/;
const ATOMIC_RE = /^\d+$/;

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function readAmount(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  if (!AMOUNT_RE.test(text)) return undefined;
  const numeric = Number(text);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  return text;
}

function readInstant(value: unknown): string | undefined {
  if (!nonEmpty(value)) return undefined;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return undefined;
  return value;
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return undefined;
    const trimmed = entry.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

function pick(record: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

/**
 * Read either a raw `vouchguard_passes` row (snake_case) or the camelCase guard shape.
 *
 * Returns `null` for anything that is not a readable pass — the caller turns that into a
 * fail-closed `pass.malformed` refusal, never into "no pass, proceed".
 */
export function parseVouchPass(input: unknown): VouchPass | null {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;

  const idValue = pick(row, "id", "serial", "passId", "pass_id");
  const id = typeof idValue === "string" ? idValue.trim() : "";
  if (!id) return null;

  const maxPerCallUsdc = readAmount(pick(row, "maxPerCallUsdc", "max_per_call_usdc"));
  const maxPerDayUsdc = readAmount(pick(row, "maxPerDayUsdc", "max_per_day_usdc"));
  const expiresAt = readInstant(pick(row, "expiresAt", "expires_at"));
  if (!maxPerCallUsdc || !maxPerDayUsdc || !expiresAt) return null;

  const maxTotalRaw = pick(row, "maxTotalUsdc", "max_total_usdc");
  const maxTotalUsdc = maxTotalRaw === undefined ? undefined : readAmount(maxTotalRaw);
  if (maxTotalRaw !== undefined && !maxTotalUsdc) return null;

  const payeesRaw = pick(row, "payees", "allowedPayees");
  const payees = readStringArray(payeesRaw ?? []);
  if (payees === undefined) return null;

  const revokedRaw = pick(row, "revokedAt", "revoked_at");
  const revokedAt = revokedRaw === undefined ? null : typeof revokedRaw === "string" ? revokedRaw : null;

  const networksRaw = pick(row, "allowedNetworks", "allowed_networks");
  const allowedNetworks = networksRaw === undefined ? undefined : readStringArray(networksRaw);
  if (networksRaw !== undefined && allowedNetworks === undefined) return null;

  const validFromRaw = pick(row, "validFrom", "valid_from");
  const validFrom = validFromRaw === undefined ? undefined : readInstant(validFromRaw);
  if (validFromRaw !== undefined && !validFrom) return null;

  const mandateRaw = pick(row, "mandateSerial", "mandate_serial");
  const mandateSerial = typeof mandateRaw === "string" ? mandateRaw : null;

  return {
    id,
    maxPerCallUsdc,
    maxPerDayUsdc,
    ...(maxTotalUsdc === undefined ? {} : { maxTotalUsdc }),
    expiresAt,
    payees,
    revokedAt,
    ...(allowedNetworks === undefined ? {} : { allowedNetworks }),
    mandateSerial,
    ...(validFrom === undefined ? {} : { validFrom }),
  };
}

/** Resolve a pass source (object, function or `{ get() }`) to its raw value. */
export async function resolvePassSpec(spec: VouchPassSpec): Promise<unknown> {
  if (spec === null || spec === undefined) return null;
  if (typeof spec === "function") {
    return await (spec as () => unknown | Promise<unknown>)();
  }
  if (typeof spec === "object" && typeof (spec as { get?: unknown }).get === "function") {
    return await (spec as { get: () => unknown | Promise<unknown> }).get();
  }
  return spec;
}

function payeesMatch(payees: readonly string[], payee: string): boolean {
  const target = payee.trim();
  if (!target) return false;
  return payees.some((entry) => {
    const allowed = entry.trim();
    if (!allowed) return false;
    // EVM addresses are case-insensitive and hostnames are DNS case-insensitive. Solana base58
    // addresses are case-sensitive and must compare exactly, matching the rest of the evaluators.
    const evm = allowed.startsWith("0x") && target.startsWith("0x");
    const host = allowed.includes(".") || target.includes(".");
    if (evm || host) return allowed.toLowerCase() === target.toLowerCase();
    return allowed === target;
  });
}

function networkAllowed(allowed: readonly string[] | undefined, network: string | undefined): boolean {
  if (allowed === undefined || allowed.length === 0) return true;
  if (!network) return false;
  const actual = network.toLowerCase();
  return allowed.some((entry) => {
    const candidate = entry.trim().toLowerCase();
    if (candidate === actual) return true;
    if (candidate === "solana:*" && actual.startsWith("solana:")) return true;
    return false;
  });
}

function isoFromMs(ms: number): string {
  return new Date(ms).toISOString();
}

/** Fixed UTC day aligned to the Unix epoch, matching the conformance suite's renewal rule. */
export function utcDayStartMs(nowMs: number): number {
  return Math.floor(nowMs / 86_400_000) * 86_400_000;
}

interface SpendTotals {
  daySpent: bigint;
  totalSpent: bigint;
}

function sumLedger(
  entries: readonly PassLedgerEntry[],
  passId: string,
  nowMs: number,
): { ok: true; totals: SpendTotals } | { ok: false; reason: string } {
  const dayStart = utcDayStartMs(nowMs);
  let daySpent = 0n;
  let totalSpent = 0n;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") return { ok: false, reason: "ledger entry is not an object" };
    if (entry.passId !== passId) continue;
    const outcome = entry.outcome ?? "allowed";
    if (outcome !== "allowed") continue;
    if (typeof entry.amountAtomic !== "string" || !ATOMIC_RE.test(entry.amountAtomic)) {
      return { ok: false, reason: `ledger amount ${JSON.stringify(entry.amountAtomic)} is not an atomic integer` };
    }
    const atMs = Date.parse(entry.at);
    if (!Number.isFinite(atMs)) {
      return { ok: false, reason: `ledger timestamp ${JSON.stringify(entry.at)} is not parseable` };
    }
    const amount = BigInt(entry.amountAtomic);
    totalSpent += amount;
    if (atMs >= dayStart && atMs <= nowMs) daySpent += amount;
  }
  return { ok: true, totals: { daySpent, totalSpent } };
}

async function recordEntry(
  ledger: PassLedger | undefined,
  entry: PassLedgerEntry,
  record: boolean,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!ledger || !record) return { ok: true };
  try {
    await ledger.append(entry);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function denied(
  passId: string | undefined,
  code: PassRule,
  detail: string,
  extra: Partial<PassEvaluation> = {},
): PassEvaluation {
  return {
    verdict: "do_not_pay",
    allowed: false,
    reasonCodes: [code],
    reasons: [detail],
    ...(passId === undefined ? {} : { passId }),
    ...extra,
  };
}

/**
 * Evaluate one 402 requirement against one pass. Does not throw: every failure path returns
 * `do_not_pay` with a named rule.
 */
export async function evaluatePass(input: EvaluatePassInput): Promise<PassEvaluation> {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const raw = await resolvePassSpec(input.pass);
  const pass = parseVouchPass(raw);
  if (pass === null) {
    return denied(
      undefined,
      PASS_RULES.malformed,
      "the pass could not be read: missing id, caps or a parseable expires_at; refusing rather than treating silence as permission",
    );
  }

  const req = input.requirements ?? {};
  const payee = typeof req.payee === "string" ? req.payee : typeof req.payTo === "string" ? req.payTo : "";
  const network = typeof req.network === "string" ? req.network : undefined;
  const asset = typeof req.asset === "string" ? req.asset : undefined;
  const amountRaw = req.amount ?? req.maxAmountRequired;
  const decimals = input.decimals ?? 6;
  const record = input.record !== false;
  // #1904: the quote is copied, not edited. It is what the attempt saw, so the ledger entry can
  // be joined to that 402; the guard never replaces it with a cheaper one.
  const quote: PassQuoteDetails | undefined =
    typeof amountRaw === "string" && ATOMIC_RE.test(amountRaw)
      ? {
          amountAtomic: amountRaw,
          ...(payee ? { payee } : {}),
          ...(typeof input.resource === "string" && input.resource.trim() !== "" ? { resource: input.resource } : {}),
          ...(network ? { network } : {}),
          ...(asset ? { asset } : {}),
          ...(typeof req.scheme === "string" && req.scheme.trim() !== "" ? { scheme: req.scheme } : {}),
          ...(input.x402Version === undefined ? {} : { x402Version: input.x402Version }),
        }
      : undefined;

  const deny = async (code: PassRule, detail: string, extra: Partial<PassEvaluation> = {}): Promise<PassEvaluation> => {
    const result = denied(pass.id, code, detail, {
      ...(quote === undefined ? {} : { quote }),
      ...extra,
    });
    if (amountRaw !== undefined && typeof amountRaw === "string" && ATOMIC_RE.test(amountRaw)) {
      await recordEntry(
        input.ledger,
        {
          passId: pass.id,
          at: isoFromMs(nowMs),
          amountAtomic: amountRaw,
          outcome: "refused",
          ...(payee ? { payee } : {}),
          ...(network ? { network } : {}),
          ...(asset ? { asset } : {}),
          rule: code,
          ...(input.requestId ? { requestId: input.requestId } : {}),
          ...(quote === undefined ? {} : { quote }),
        },
        record,
      );
    }
    return result;
  };

  // 1. Authority state: revoked beats every other question.
  if (pass.revokedAt) {
    return deny(PASS_RULES.revoked, `pass ${pass.id} was revoked at ${pass.revokedAt}`);
  }

  const expiresMs = Date.parse(pass.expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return deny(PASS_RULES.malformed, `pass ${pass.id} expires_at ${JSON.stringify(pass.expiresAt)} is not parseable`);
  }
  if (pass.validFrom) {
    const validFromMs = Date.parse(pass.validFrom);
    if (!Number.isFinite(validFromMs)) {
      return deny(PASS_RULES.malformed, `pass ${pass.id} valid_from ${JSON.stringify(pass.validFrom)} is not parseable`);
    }
    if (nowMs < validFromMs) {
      return deny(
        PASS_RULES.notYetValid,
        `pass ${pass.id} is not valid until ${pass.validFrom} (now ${isoFromMs(nowMs)})`,
      );
    }
  }
  if (nowMs > expiresMs) {
    const seconds = Math.round((nowMs - expiresMs) / 1000);
    return deny(PASS_RULES.expired, `pass ${pass.id} expired ${seconds}s ago at expires_at ${pass.expiresAt}`);
  }

  // 2. W-03: no money may move after the authority ends. A 402 whose maxTimeoutSeconds would
  //    let a kept authorization settle beyond expires_at is refused before it is signed.
  let timeoutSeconds = 300;
  if (req.maxTimeoutSeconds !== undefined) {
    if (
      typeof req.maxTimeoutSeconds !== "number" ||
      !Number.isFinite(req.maxTimeoutSeconds) ||
      req.maxTimeoutSeconds < 0
    ) {
      return deny(
        PASS_RULES.malformed,
        `maxTimeoutSeconds ${JSON.stringify(req.maxTimeoutSeconds)} is not a non-negative number, so settlement cannot be bounded before expires_at`,
      );
    }
    timeoutSeconds = req.maxTimeoutSeconds;
  }
  if (nowMs + timeoutSeconds * 1000 > expiresMs) {
    return deny(
      PASS_RULES.timeoutExceedsExpiry,
      `maxTimeoutSeconds ${timeoutSeconds} would settle at ${isoFromMs(nowMs + timeoutSeconds * 1000)}, beyond pass expires_at ${pass.expiresAt} (W-03)`,
    );
  }

  // 3. M — payee allowlist. An empty list cannot permit any payee.
  if (!payee) {
    return deny(PASS_RULES.payee, `the requirement carries no payTo address; pass ${pass.id} allows only ${pass.payees.join(", ") || "no payees"}`);
  }
  if (!payeesMatch(pass.payees, payee)) {
    return deny(PASS_RULES.payee, `payTo ${payee} is not in pass ${pass.id} payees`);
  }

  // 4. Network allowlist, when the pass carries one.
  if (!networkAllowed(pass.allowedNetworks, network)) {
    return deny(
      PASS_RULES.network,
      `network ${JSON.stringify(network ?? null)} is not in pass ${pass.id} allowed_networks (${pass.allowedNetworks?.join(", ") ?? ""})`,
    );
  }

  // 5. Amount must be an exact atomic integer; a float or a rounded dollar value is refused.
  if (typeof amountRaw !== "string" || !ATOMIC_RE.test(amountRaw)) {
    return deny(
      PASS_RULES.unreadableAmount,
      `amount ${JSON.stringify(amountRaw ?? null)} is not an atomic integer, so the pass cap cannot be compared exactly`,
    );
  }
  const amount = BigInt(amountRaw);

  let perCallCap: bigint;
  let perDayCap: bigint;
  let totalCap: bigint | undefined;
  try {
    perCallCap = humanToAtomic(pass.maxPerCallUsdc, decimals);
    perDayCap = humanToAtomic(pass.maxPerDayUsdc, decimals);
    if (pass.maxTotalUsdc !== undefined) totalCap = humanToAtomic(pass.maxTotalUsdc, decimals);
  } catch (error) {
    return deny(
      PASS_RULES.malformed,
      `pass ${pass.id} cap cannot be read at ${decimals} decimals (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  const fmt = (value: bigint): string => `${atomicToHuman(value, decimals)} USDC (${value.toString()} atomic)`;

  if (amount > perCallCap) {
    return deny(
      PASS_RULES.perCallCap,
      `amount ${fmt(amount)} exceeds pass ${pass.id} max_per_call_usdc ${pass.maxPerCallUsdc}`,
    );
  }

  // 6. c_cum — read the ledger. A ledger that cannot be read is not "no spend".
  let entries: readonly PassLedgerEntry[] = [];
  if (input.ledger) {
    try {
      entries = await input.ledger.list(pass.id);
    } catch (error) {
      return denied(
        pass.id,
        PASS_RULES.ledgerUnavailable,
        `pass ledger could not be read: ${error instanceof Error ? error.message : String(error)}`,
        quote === undefined ? {} : { quote },
      );
    }
    if (!Array.isArray(entries)) {
      return denied(
        pass.id,
        PASS_RULES.ledgerUnavailable,
        "pass ledger returned a non-array answer",
        quote === undefined ? {} : { quote },
      );
    }
  }
  const summed = sumLedger(entries, pass.id, nowMs);
  if (!summed.ok) {
    return denied(
      pass.id,
      PASS_RULES.ledgerUnavailable,
      `pass ledger is unreadable: ${summed.reason}`,
      quote === undefined ? {} : { quote },
    );
  }
  const { daySpent, totalSpent } = summed.totals;

  if (daySpent + amount > perDayCap) {
    return deny(
      PASS_RULES.perDayCap,
      `amount ${fmt(amount)} would make ${fmt(daySpent + amount)} today, exceeding pass ${pass.id} max_per_day_usdc ${pass.maxPerDayUsdc}`,
      {
        spentTodayAtomic: daySpent.toString(),
        spentTotalAtomic: totalSpent.toString(),
      },
    );
  }

  if (totalCap !== undefined && totalSpent + amount > totalCap) {
    return deny(
      PASS_RULES.totalCap,
      `amount ${fmt(amount)} would make ${fmt(totalSpent + amount)} total, exceeding pass ${pass.id} max_total_usdc ${pass.maxTotalUsdc}`,
      {
        spentTodayAtomic: daySpent.toString(),
        spentTotalAtomic: totalSpent.toString(),
      },
    );
  }

  // 7. Allowed: record the spend before the caller signs, so a restart cannot forget it.
  const spentToday = daySpent + amount;
  const spentTotal = totalSpent + amount;
  const written = await recordEntry(
    input.ledger,
    {
      passId: pass.id,
      at: isoFromMs(nowMs),
      amountAtomic: amount.toString(),
      outcome: "allowed",
      ...(payee ? { payee } : {}),
      ...(network ? { network } : {}),
      ...(asset ? { asset } : {}),
      ...(input.requestId ? { requestId: input.requestId } : {}),
      ...(quote === undefined ? {} : { quote }),
    },
    record,
  );
  if (!written.ok) {
    return denied(
      pass.id,
      PASS_RULES.ledgerUnavailable,
      `pass ledger could not record the spend, so the payment is refused rather than unaccounted: ${written.reason}`,
    );
  }

  return {
    verdict: "pay",
    allowed: true,
    reasonCodes: [],
    reasons: [],
    passId: pass.id,
    spentTodayAtomic: spentToday.toString(),
    spentTotalAtomic: spentTotal.toString(),
    remainingDayAtomic: (perDayCap - spentToday).toString(),
    ...(totalCap === undefined ? {} : { remainingTotalAtomic: (totalCap - spentTotal).toString() }),
    ...(quote === undefined ? {} : { quote }),
  };
}

export interface PassOptionsInput extends Omit<EvaluatePassInput, "requirements"> {
  /** Every accept option the 402 named, in the order the caller would try them. */
  requirements: readonly PassRequirementLike[];
}

export interface PassOptionsEvaluation extends PassEvaluation {
  /** The index in `requirements` of the option whose spend was recorded, when one was allowed. */
  acceptIndex?: number;
}

function atomicAmountOf(requirement: PassRequirementLike): bigint | undefined {
  const raw = requirement.amount ?? requirement.maxAmountRequired;
  return typeof raw === "string" && ATOMIC_RE.test(raw) ? BigInt(raw) : undefined;
}

/**
 * Evaluate one pass against **every** accept option a 402 names, not just `accepts[0]`.
 *
 * A challenge may quote the same resource on several networks, assets or payees. Checking only the
 * first option let a pass refuse a payment a sibling option would have allowed: the pass restricts
 * the payment, and the payment may use any option the seller offered. Every option is judged, and
 * one allowed option is enough.
 *
 * The guard cannot know which sibling x402 will finally sign, so the ledger records the **largest
 * allowed** option, once. That is deliberate and fail-closed: whatever sibling is signed is at most
 * that amount, so the cumulative caps cannot be under-counted by a cheaper sibling. When amounts
 * are unreadable the first allowed option is recorded.
 *
 * When no option is allowed, the refusal is the first option's (what the guard reported before this
 * existed) with every sibling's rule ids merged in, so a refusal never hides why the others failed.
 */
export async function evaluatePassOptions(input: PassOptionsInput): Promise<PassOptionsEvaluation> {
  const { requirements, ...rest } = input;
  if (requirements.length === 0) {
    return denied(undefined, PASS_RULES.malformed, "the challenge names no accept option for the pass to check");
  }
  const record = input.record !== false;
  // Resolve the pass source once: a resolver is a read of live authority, and evaluating several
  // accept options must not read it once per option (nor see two different passes in one payment).
  const pass = (await resolvePassSpec(rest.pass)) as VouchPassSpec;

  const outcomes: PassEvaluation[] = [];
  let chosen = -1;
  let chosenAmount: bigint | undefined;
  for (let index = 0; index < requirements.length; index += 1) {
    // Trial evaluations never write: a sibling that is not chosen is not a refused payment, and
    // the chosen one is recorded exactly once below.
    const outcome = await evaluatePass({ ...rest, pass, requirements: requirements[index]!, record: false });
    outcomes.push(outcome);
    if (!outcome.allowed) continue;
    const amount = atomicAmountOf(requirements[index]!);
    if (chosen === -1 || (amount !== undefined && (chosenAmount === undefined || amount > chosenAmount))) {
      chosen = index;
      chosenAmount = amount;
    }
  }

  if (chosen >= 0) {
    if (!record) return { ...outcomes[chosen]!, acceptIndex: chosen };
    const recorded = await evaluatePass({ ...rest, pass, requirements: requirements[chosen]! });
    return { ...recorded, acceptIndex: chosen };
  }

  const first = outcomes[0]!;
  const codes: string[] = [];
  for (const outcome of outcomes) {
    for (const code of outcome.reasonCodes) {
      if (!codes.includes(code)) codes.push(code);
    }
  }
  // Keep the pre-existing refused-ledger entry for the first option, so a refusal stays auditable.
  if (record) await evaluatePass({ ...rest, pass, requirements: requirements[0]! });
  return { ...first, reasonCodes: codes.length > 0 ? codes : first.reasonCodes };
}

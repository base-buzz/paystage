/**
 * What a pass has spent, read from settlements (#1079).
 *
 * The dashboard's numbers must be computed from settled payments, not from a client's arithmetic and not
 * from the mandate's own caps. The honest source in this base is `public.events`:
 *
 *   - it has `decision`, `amount_usdc`, `pay_to`, `network` and `ts`;
 *   - it has **no** `mandate_serial` column yet (#1046 is not in this base), so a row cannot be joined
 *     to a pass serial. This module does not pretend otherwise: it attributes a settlement to a pass by
 *     the pass's **EVM payees**, and it labels that basis on the dashboard.
 *
 * The consequence is stated where it can be read: a pass that shares a payee with another pass sees the
 * same settlements. That is why the operator envelope names two dedicated settlement addresses and no
 * host names — and why this module returns `available: false` (not a zero) for a pass with no EVM payee,
 * because there is no honest way to attribute anything to it.
 *
 * Money is parsed into integer micro-USDC with `BigInt`; a float never touches a total. A malformed
 * amount makes the read unavailable rather than being rounded into a number.
 */

import { readAuthConfig, type AuthEnv, type Session } from "./auth.ts";
import { runtimeEnv } from "./runtime-env.ts";
import { passLimits, type PassLimitsInput } from "./pass-limits.ts";
import { utcDayStartMs } from "./day-window.ts";

/** The only network whose settled payments are money in this ledger. */
export const SETTLEMENT_NETWORK = "eip155:8453";
/** `events` is the existing public settlement record. */
export const EVENTS_TABLE = "events";
const MICRO_PER_USDC = 1_000_000n;
/** A dashboard read, not an archive. If this is hit the number is incomplete and says so. */
const MAX_EVENT_ROWS = 1_000;

/** One settled event, as the fields this module needs. */
export interface SettlementRow {
  id: string;
  amountUsdc: string | null;
  settledAt: string;
  payTo: string | null;
  network: string | null;
}

/** Why a pass's spend is not computable, in words the dashboard can print. */
export const NO_EVM_PAYEE_REASON =
  "This pass names no EVM payee, and public.events has no pass serial in this base, so a settled payment cannot be attributed to it. Spend is not shown rather than shown as zero.";
export const NO_SETTLEMENT_COLUMN_REASON = `public.${EVENTS_TABLE} does not answer the settlement columns this dashboard reads; spend is not shown rather than shown as zero.`;
export const TRUNCATED_REASON = `The settlement read hit its ${MAX_EVENT_ROWS}-row limit, so the total would be incomplete. Spend is not shown.`;

export type SettlementRead =
  | { available: true; rows: SettlementRow[]; source: string; limitation: string }
  | { available: false; reason: string; source: string; limitation: string };

const SOURCE = `public.${EVENTS_TABLE}: decision=settled, network=${SETTLEMENT_NETWORK}, pay_to in this pass's EVM payees`;
const LIMITATION =
  "events carries no mandate/pass serial in this base, so settlements are attributed by payee. A pass that shares a payee with another pass sees the same settlements.";

/** Parse a decimal USD string into micro-USDC, or null for a shape this module will not price. */
export function decimalToMicro(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(value.trim());
  if (match === null) return null;
  const whole = BigInt(match[1] ?? "0");
  const fraction = (match[2] ?? "").padEnd(6, "0");
  return whole * MICRO_PER_USDC + BigInt(fraction === "" ? "0" : fraction);
}

/** Render micro-USDC with exactly two visible decimals for the dashboard. */
export function formatMicro(minor: bigint): string {
  const whole = minor / MICRO_PER_USDC;
  const fraction = (minor % MICRO_PER_USDC).toString().padStart(6, "0").slice(0, 2);
  return `${whole}.${fraction}`;
}

function nonNegative(value: bigint): bigint {
  return value < 0n ? 0n : value;
}

function evmPayees(payees: readonly string[]): string[] {
  return payees.filter((payee) => /^0x[0-9a-fA-F]{40}$/.test(payee));
}

/** PostgREST's `or=(pay_to.ilike.<address>,…)` — case-insensitive, because EVM addresses are. */
function payeeFilter(payees: readonly string[]): string {
  return `or=(${payees.map((payee) => `pay_to.ilike.${encodeURIComponent(payee)}`).join(",")})`;
}

/** Query parameters are assembled here so the test can assert the source and the lack of a fabricated join. */
export function settlementsQuery(payees: readonly string[], createdAt: string): string {
  return [
    "select=id,amount_usdc::text,ts,pay_to,network",
    "decision=eq.settled",
    `network=eq.${SETTLEMENT_NETWORK}`,
    payeeFilter(payees),
    `ts=gte.${encodeURIComponent(createdAt)}`,
    "order=ts.asc",
    `limit=${MAX_EVENT_ROWS}`,
  ].join("&");
}

export interface SettlementReadOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
}

/**
 * Read the settled events that this pass can be attributed to. A store/route error is a named reason,
 * never an empty list that would render as "$0.00 spent".
 */
export async function readPassSettlements(
  session: Session,
  pass: PassLimitsInput & { createdAt: string },
  options: SettlementReadOptions = {},
): Promise<SettlementRead> {
  const payees = evmPayees(passLimits(pass).payees);
  if (payees.length === 0) {
    return { available: false, reason: NO_EVM_PAYEE_REASON, source: SOURCE, limitation: LIMITATION };
  }
  if (!session?.accessToken) {
    return { available: false, reason: "Sign in to read settlements.", source: SOURCE, limitation: LIMITATION };
  }

  const env = options.env ?? (await runtimeEnv());
  const config = readAuthConfig(env);
  if (!config) {
    return {
      available: false,
      reason: "The settlement store is not configured on this deployment, so spend cannot be read.",
      source: SOURCE,
      limitation: LIMITATION,
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${config.url}/rest/v1/${EVENTS_TABLE}?${settlementsQuery(payees, pass.createdAt)}`, {
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${session.accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
  } catch {
    return { available: false, reason: "The settlement store could not be reached. Spend is not shown.", source: SOURCE, limitation: LIMITATION };
  }

  if (!response.ok) {
    return {
      available: false,
      reason: `The settlement store answered ${response.status}. Spend is not shown rather than shown as zero.`,
      source: SOURCE,
      limitation: LIMITATION,
    };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { available: false, reason: "The settlement store answered with a body this page cannot read.", source: SOURCE, limitation: LIMITATION };
  }
  if (!Array.isArray(body)) {
    return { available: false, reason: "The settlement store answered with a shape this page cannot read.", source: SOURCE, limitation: LIMITATION };
  }
  if (body.length >= MAX_EVENT_ROWS) {
    return { available: false, reason: TRUNCATED_REASON, source: SOURCE, limitation: LIMITATION };
  }

  const rows: SettlementRow[] = [];
  for (const raw of body) {
    if (raw === null || typeof raw !== "object") {
      return { available: false, reason: NO_SETTLEMENT_COLUMN_REASON, source: SOURCE, limitation: LIMITATION };
    }
    const value = raw as Record<string, unknown>;
    const id = value.id;
    const ts = value.ts;
    if (typeof id !== "string" || id === "" || typeof ts !== "string" || Number.isNaN(Date.parse(ts))) {
      return { available: false, reason: "A settlement row has no id or no parseable timestamp.", source: SOURCE, limitation: LIMITATION };
    }
    rows.push({
      id,
      // `amount_usdc::text` is text; a number is stringified exactly rather than turned into a float sum.
      amountUsdc: typeof value.amount_usdc === "number" ? String(value.amount_usdc) : typeof value.amount_usdc === "string" ? value.amount_usdc : null,
      settledAt: ts,
      payTo: typeof value.pay_to === "string" ? value.pay_to : null,
      network: typeof value.network === "string" ? value.network : null,
    });
  }

  return { available: true, rows, source: SOURCE, limitation: LIMITATION };
}

/** The dashboard numbers, all derived from the settlement rows. */
export interface PassUsage {
  available: boolean;
  /** Present when `available` is false: why no number is shown. */
  reason: string | null;
  source: string;
  limitation: string;
  spentTotalUsdc: string | null;
  /** Spend inside the fixed UTC day containing `asOf` (the guard's `c_cum` day window). */
  spent24hUsdc: string | null;
  settledCalls: number;
  /** The total cap's remaining amount, or null on a pass with no total cap. */
  totalRemainingUsdc: string | null;
  /** Today's UTC-day ceiling's remaining amount (the same fixed UTC day the guard enforces). */
  dailyRemainingUsdc: string | null;
  /** The amount one more call may settle right now: min(total remaining, today's remaining). */
  headroomUsdc: string | null;
  /** When this reading was computed. */
  asOf: string;
}

/**
 * Compute usage from settlements. There is deliberately **no** parameter for a caller-supplied spend,
 * cap or headroom: the only inputs are the stored limits and the settled rows, so "the client's
 * arithmetic" cannot become the number on the page.
 */
export function computePassUsage(
  pass: PassLimitsInput & { createdAt: string },
  settlements: SettlementRead,
  now: Date = new Date(),
): PassUsage {
  const limits = passLimits(pass);
  const asOf = now.toISOString();
  if (!settlements.available) {
    return {
      available: false,
      reason: settlements.reason,
      source: settlements.source,
      limitation: settlements.limitation,
      spentTotalUsdc: null,
      spent24hUsdc: null,
      settledCalls: 0,
      totalRemainingUsdc: null,
      dailyRemainingUsdc: null,
      headroomUsdc: null,
      asOf,
    };
  }

  // The guard's daily cap is the fixed UTC day aligned to the Unix epoch (#1319, `utcDayStartMs`),
  // not a rolling 24 hours. Sum the same interval here so the dashboard and the guard agree on which
  // spend counts toward today. day-window.ts is the one definition shared with pass-ledger.ts (#1827).
  const nowMs = now.getTime();
  const dayStartMs = utcDayStartMs(nowMs);
  let total = 0n;
  let daily = 0n;
  let count = 0;
  for (const row of settlements.rows) {
    const at = Date.parse(row.settledAt);
    if (Number.isNaN(at) || at < Date.parse(pass.createdAt)) continue;
    // The query filters to production Base, but a row that reached the wrong network is not spend.
    if (row.network !== null && row.network !== SETTLEMENT_NETWORK) continue;
    const amount = decimalToMicro(row.amountUsdc);
    if (amount === null) {
      // An unpriced settled row means the total would be short; say so rather than under-report.
      return {
        available: false,
        reason: `A settled payment (${row.id}) has an amount this page will not price, so the total would be incomplete.`,
        source: settlements.source,
        limitation: settlements.limitation,
        spentTotalUsdc: null,
        spent24hUsdc: null,
        settledCalls: 0,
        totalRemainingUsdc: null,
        dailyRemainingUsdc: null,
        headroomUsdc: null,
        asOf,
      };
    }
    total += amount;
    count += 1;
    if (at >= dayStartMs && at <= nowMs) daily += amount;
  }

  const totalCap = decimalToMicro(pass.maxTotalUsdc);
  const per24h = decimalToMicro(pass.maxPerDayUsdc);
  const totalRemaining = totalCap === null ? null : nonNegative(totalCap - total);
  const dailyRemaining = per24h === null ? null : nonNegative(per24h - daily);
  const candidates = [totalRemaining, dailyRemaining].filter((value): value is bigint => value !== null);
  const headroom = candidates.length === 0 ? null : candidates.reduce((smallest, value) => (value < smallest ? value : smallest));

  return {
    available: true,
    reason: null,
    source: settlements.source,
    limitation: settlements.limitation,
    spentTotalUsdc: formatMicro(total),
    spent24hUsdc: formatMicro(daily),
    settledCalls: count,
    totalRemainingUsdc: totalRemaining === null ? null : formatMicro(totalRemaining),
    dailyRemainingUsdc: dailyRemaining === null ? null : formatMicro(dailyRemaining),
    headroomUsdc: headroom === null ? null : formatMicro(headroom),
    asOf,
  };
}

/** The dashboard's one call: read settlements, then compute. */
export async function getPassUsage(
  session: Session,
  pass: PassLimitsInput & { createdAt: string },
  options: SettlementReadOptions & { now?: Date } = {},
): Promise<PassUsage> {
  const read = await readPassSettlements(session, pass, options);
  return computePassUsage(pass, read, options.now ?? new Date());
}

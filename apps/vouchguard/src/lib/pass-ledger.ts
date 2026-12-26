/**
 * The per-pass spend ledger, read side (#997 / #1319).
 *
 * The guard writes one ledger line per attempt (allowed or refused with the rule that refused it).
 * This module reads those lines and reduces them to the one block the pass detail page can show:
 * the allowed charges in the window, the window total against the cap, the remaining headroom,
 * and every refused attempt with its rule. A pass with no charges says "no charges recorded" —
 * never "$0 spent", because a missing record is not a measured zero.
 */

export const PASS_LEDGER_TABLE = "vouchguard_pass_ledger";
export const NO_CHARGES_SENTENCE = "no charges recorded";

export interface PassLedgerRow {
  pass_id: string;
  at: string;
  amount_atomic: string;
  outcome: "allowed" | "refused";
  payee?: string | null;
  network?: string | null;
  rule?: string | null;
  request_id?: string | null;
  tx?: string | null;
  quote?: unknown;
}

/** The 402 quote a guard attempt faced (#1904), read back from the ledger row. */
export interface PassLedgerQuote {
  amountAtomic: string;
  payee?: string;
  resource?: string;
  network?: string;
  asset?: string;
  scheme?: string;
  x402Version?: number;
}

export interface PassLedgerEntry {
  passId: string;
  at: string;
  amountAtomic: string;
  outcome: "allowed" | "refused";
  payee?: string;
  rule?: string;
  requestId?: string;
  tx?: string;
  /** The 402 quote this attempt faced (#1904); absent on rows written before it existed. */
  quote?: PassLedgerQuote;
}

export interface LimitRespectedPass {
  id: string;
  maxPerCallUsdc: string;
  maxPerDayUsdc: string;
  maxTotalUsdc?: string | null;
}

export interface LimitRespectedCharge {
  at: string;
  amountAtomic: string;
  amountUsdc: string;
  payee: string | null;
  requestId: string | null;
  tx: string | null;
  /** The 402 quote this allowed attempt faced (#1904). */
  quote?: PassLedgerQuote;
}

export interface LimitRespectedRefusal {
  at: string;
  amountAtomic: string;
  amountUsdc: string;
  payee: string | null;
  rule: string;
  requestId: string | null;
  /** The 402 quote this refused attempt faced (#1904). */
  quote?: PassLedgerQuote;
}

export interface LimitRespected {
  passId: string;
  /** True when there are no ledger rows at all; the page prints "no charges recorded". */
  noChargesRecorded: boolean;
  /** The sentence the page renders instead of "$0 spent" when no charge exists. */
  sentence: string;
  charges: LimitRespectedCharge[];
  refusals: LimitRespectedRefusal[];
  windowStart: string;
  windowEnd: string;
  windowTotalAtomic: string;
  windowTotalUsdc: string;
  perDayCapAtomic: string;
  perDayCapUsdc: string;
  remainingHeadroomAtomic: string;
  remainingHeadroomUsdc: string;
  perCallCapUsdc: string;
  /** Present when the pass has a never-renewing lifetime cap. */
  totalAtomic?: string;
  totalUsdc?: string;
  remainingTotalAtomic?: string;
  remainingTotalUsdc?: string;
}

function dayStartMs(nowMs: number): number {
  return Math.floor(nowMs / 86_400_000) * 86_400_000;
}

/** Read the optional 402 quote join; a malformed value is dropped rather than trusted (#1904). */
function readQuote(value: unknown): PassLedgerQuote | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.amountAtomic !== "string" || !/^\d+$/.test(raw.amountAtomic)) return undefined;
  return {
    amountAtomic: raw.amountAtomic,
    ...(typeof raw.payee === "string" ? { payee: raw.payee } : {}),
    ...(typeof raw.resource === "string" ? { resource: raw.resource } : {}),
    ...(typeof raw.network === "string" ? { network: raw.network } : {}),
    ...(typeof raw.asset === "string" ? { asset: raw.asset } : {}),
    ...(typeof raw.scheme === "string" ? { scheme: raw.scheme } : {}),
    ...(typeof raw.x402Version === "number" && Number.isFinite(raw.x402Version)
      ? { x402Version: raw.x402Version }
      : {}),
  };
}

function humanToAtomic(human: string, decimals: number): bigint {
  if (!/^\d+(?:\.\d+)?$/.test(human)) throw new Error(`Invalid decimal amount: ${human}`);
  if (!Number.isInteger(decimals) || decimals < 0) throw new Error("decimals must be a non-negative integer");
  const [whole, fraction = ""] = human.split(".");
  if (fraction.length > decimals) throw new Error(`Too many decimal places: ${human}`);
  const factor = 10n ** BigInt(decimals);
  const fractionPart = fraction.length > 0 ? BigInt(fraction.padEnd(decimals, "0")) : 0n;
  return BigInt(whole) * factor + fractionPart;
}

function formatAtomic(atomic: bigint, decimals: number): string {
  if (decimals === 0) return atomic.toString();
  const factor = 10n ** BigInt(decimals);
  const whole = atomic / factor;
  const remainder = atomic % factor;
  if (remainder === 0n) return whole.toString();
  const fraction = remainder.toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${whole}.${fraction}`;
}

/** Dollar display keeps at least two decimals so "remaining $0.00" is never printed as "$0". */
function displayUsd(atomic: bigint, decimals: number): string {
  const full = formatAtomic(atomic, decimals);
  const [whole, fraction = ""] = full.split(".");
  if (decimals === 0) return `${whole}.00`;
  return `${whole}.${fraction.padEnd(2, "0")}`;
}

/** Read ledger rows for one pass from the store; injectable fetch for tests. */
export async function readPassLedger(
  passId: string,
  options: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; limit?: number } = {},
): Promise<{ ok: true; entries: PassLedgerEntry[] } | { ok: false; reason: string; message: string }> {
  const env = options.env ?? (process.env as Record<string, string | undefined>);
  const rawUrl =
    env.VOUCHGUARD_SUPABASE_URL ?? env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? env.SURVEY_SUPABASE_URL ?? "";
  const url = String(rawUrl).trim().replace(/\/+$/, "");
  const key = String(
    env.VOUCHGUARD_SUPABASE_ANON_KEY ??
      env.SUPABASE_ANON_KEY ??
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
      env.SURVEY_SUPABASE_ANON_KEY ??
      env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY ??
      env.SUPABASE_SERVICE_ROLE_KEY ??
      "",
  ).trim();
  const serviceKey = String(
    env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? "",
  ).trim();
  if (!url || (!key && !serviceKey)) {
    return {
      ok: false,
      reason: "auth-not-configured",
      message: "The pass ledger store is not configured on this deployment.",
    };
  }
  const token = serviceKey || key;
  const fetchImpl = options.fetchImpl ?? fetch;
  const read = async (select: string): Promise<Response> => {
    const params = new URLSearchParams({
      select,
      pass_id: `eq.${passId}`,
      order: "at.asc",
      limit: String(options.limit ?? 500),
    });
    return fetchImpl(`${url}/rest/v1/${PASS_LEDGER_TABLE}?${params.toString()}`, {
      headers: {
        apikey: key || token,
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
  };
  try {
    // #1904: `quote` is additive; an older table still reads, without the join.
    const ledgerSelect = "pass_id,at,amount_atomic,outcome,payee,network,rule,request_id,tx";
    let response = await read(`${ledgerSelect},quote`);
    if (!response.ok && response.status === 400) response = await read(ledgerSelect);
    if (!response.ok) {
      return {
        ok: false,
        reason: response.status === 401 || response.status === 403 ? "not-authorised" : "store-unreachable",
        message: `The pass ledger answered ${response.status}.`,
      };
    }
    const rows = (await response.json()) as unknown;
    if (!Array.isArray(rows)) {
      return { ok: false, reason: "invalid-response", message: "The pass ledger answered with a non-array body." };
    }
    const entries: PassLedgerEntry[] = [];
    for (const raw of rows) {
      if (!raw || typeof raw !== "object") {
        return { ok: false, reason: "invalid-response", message: "A pass ledger row is not an object." };
      }
      const row = raw as Partial<PassLedgerRow>;
      if (
        typeof row.pass_id !== "string" ||
        typeof row.at !== "string" ||
        typeof row.amount_atomic !== "string" ||
        (row.outcome !== "allowed" && row.outcome !== "refused")
      ) {
        return { ok: false, reason: "invalid-response", message: "A pass ledger row is missing required fields." };
      }
      const quote = readQuote(row.quote);
      entries.push({
        passId: row.pass_id,
        at: row.at,
        amountAtomic: row.amount_atomic,
        outcome: row.outcome,
        ...(typeof row.payee === "string" ? { payee: row.payee } : {}),
        ...(typeof row.rule === "string" ? { rule: row.rule } : {}),
        ...(typeof row.request_id === "string" ? { requestId: row.request_id } : {}),
        ...(typeof row.tx === "string" ? { tx: row.tx } : {}),
        ...(quote === undefined ? {} : { quote }),
      });
    }
    return { ok: true, entries };
  } catch {
    return { ok: false, reason: "store-unreachable", message: "The pass ledger could not be reached." };
  }
}

/**
 * Reduce a pass and its ledger entries to the "limit respected" block.
 *
 * The day window is the fixed UTC day the guard enforces, so the page and the guard cannot report
 * different headroom for the same attempt.
 */
export function summariseLimitRespected(
  pass: LimitRespectedPass,
  entries: readonly PassLedgerEntry[],
  now: Date = new Date(),
  decimals = 6,
): LimitRespected {
  const nowMs = now.getTime();
  const startMs = dayStartMs(nowMs);
  const endMs = startMs + 86_400_000;
  const perDayCap = humanToAtomic(pass.maxPerDayUsdc, decimals);
  const totalCap = pass.maxTotalUsdc ? humanToAtomic(pass.maxTotalUsdc, decimals) : undefined;

  const mine = entries.filter((entry) => entry.passId === pass.id);
  let windowTotal = 0n;
  let lifetimeTotal = 0n;
  const charges: LimitRespectedCharge[] = [];
  const refusals: LimitRespectedRefusal[] = [];
  let hasAnyAllowed = false;

  for (const entry of mine) {
    const atMs = Date.parse(entry.at);
    if (!Number.isFinite(atMs)) continue;
    let amount: bigint;
    try {
      if (!/^\d+$/.test(entry.amountAtomic)) continue;
      amount = BigInt(entry.amountAtomic);
    } catch {
      continue;
    }
    if (entry.outcome === "allowed") {
      hasAnyAllowed = true;
      lifetimeTotal += amount;
      if (atMs >= startMs && atMs < endMs) {
        windowTotal += amount;
        charges.push({
          at: entry.at,
          amountAtomic: amount.toString(),
          amountUsdc: displayUsd(amount, decimals),
          payee: entry.payee ?? null,
          requestId: entry.requestId ?? null,
          tx: entry.tx ?? null,
          ...(entry.quote === undefined ? {} : { quote: entry.quote }),
        });
      }
    } else {
      refusals.push({
        at: entry.at,
        amountAtomic: amount.toString(),
        amountUsdc: displayUsd(amount, decimals),
        payee: entry.payee ?? null,
        rule: entry.rule ?? "unspecified",
        requestId: entry.requestId ?? null,
        ...(entry.quote === undefined ? {} : { quote: entry.quote }),
      });
    }
  }

  const remaining = perDayCap > windowTotal ? perDayCap - windowTotal : 0n;
  const noChargesRecorded = !hasAnyAllowed;
  return {
    passId: pass.id,
    noChargesRecorded,
    sentence: noChargesRecorded
      ? NO_CHARGES_SENTENCE
      : `${charges.length} allowed charge${charges.length === 1 ? "" : "s"} in this window · remaining $${displayUsd(remaining, decimals)}`,
    charges,
    refusals,
    windowStart: new Date(startMs).toISOString(),
    windowEnd: new Date(endMs).toISOString(),
    windowTotalAtomic: windowTotal.toString(),
    windowTotalUsdc: displayUsd(windowTotal, decimals),
    perDayCapAtomic: perDayCap.toString(),
    perDayCapUsdc: displayUsd(perDayCap, decimals),
    remainingHeadroomAtomic: remaining.toString(),
    remainingHeadroomUsdc: displayUsd(remaining, decimals),
    perCallCapUsdc: pass.maxPerCallUsdc,
    ...(totalCap === undefined
      ? {}
      : {
          totalAtomic: lifetimeTotal.toString(),
          totalUsdc: displayUsd(lifetimeTotal, decimals),
          remainingTotalAtomic: (totalCap > lifetimeTotal ? totalCap - lifetimeTotal : 0n).toString(),
          remainingTotalUsdc: displayUsd(totalCap > lifetimeTotal ? totalCap - lifetimeTotal : 0n, decimals),
        }),
  };
}

import "server-only";

import { selectRowsStrict } from "@/lib/supabase";

/**
 * #1903 (R829) — a payee-quiet flag ("no transfer in N days") shown BESIDE liveness, never as part of it.
 *
 * R829 watched the three recovered sevenfourone hosts: the payee 0x86e0… took one transfer at 2026-12-20
 * 01:30:46Z and none for the next 2.3 days, while all three hosts answered 402 — a payee gap is not a 5xx.
 * The flag is the days since the payee's last observed transfer, read from the dated `market_supply`
 * rows (their `payee_set` is the set of payees that transferred that day, the same set the market series
 * shows). Liveness stays the host probe only (`host-liveness.generated.json`); a quiet payee never makes a
 * host `dead`, `unknown` or `down`.
 */

/** A payee is flagged quiet when its last transfer day is at least this many days before the as-of day. */
export const PAYEE_QUIET_MIN_DAYS = 2;

/** The market_supply rows read for the payee sets (daily captures, newest first). */
export const PAYEE_QUIET_WINDOW_DAYS = 30;

export const PAYEE_QUIET_NOTE =
  "A payee-quiet flag is the days since the payee's last observed transfer in the market_supply payee sets. It is not a liveness state: liveness is the host probe, and a quiet payee is not a 5xx — the three sevenfourone hosts answered 402 with a 2.3-day payee gap (R829).";

export interface PayeeQuietFlag {
  /** True when no transfer was observed for at least PAYEE_QUIET_MIN_DAYS. */
  quiet: boolean;
  /** Whole calendar days between the last transfer day and the as-of day. */
  days: number;
  /** The words the page prints: `no transfer in 3 days` when quiet. */
  label: string;
}

export interface PayeeQuietRow {
  payee?: string | null;
  payees?: string[] | null;
}

export type PayeeActivityState = "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable";

export interface PayeeActivity {
  state: PayeeActivityState;
  /** The newest market_supply run_date, the day the flags are relative to. */
  asOf: string | null;
  /** Lower-cased payee -> the newest run_date whose payee_set contains it. */
  lastTransfer: Map<string, string>;
  rowsRead: number;
}

const DAY_MS = 86_400_000;

function dayMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Whole calendar days from one YYYY-MM-DD day to another; null when either is unreadable. */
export function daysBetweenDays(from: string | null | undefined, to: string | null | undefined): number | null {
  const a = dayMs(from);
  const b = dayMs(to);
  if (a === null || b === null) return null;
  return Math.max(0, Math.round((b - a) / DAY_MS));
}

/** The payee-quiet flag for one payee: null when the last transfer day or the as-of day is unknown. */
export function payeeQuietFlag(
  lastTransferDate: string | null | undefined,
  asOf: string | null | undefined,
): PayeeQuietFlag | null {
  const days = daysBetweenDays(lastTransferDate, asOf);
  if (days === null) return null;
  if (days >= PAYEE_QUIET_MIN_DAYS) return { quiet: true, days, label: `no transfer in ${days} days` };
  return { quiet: false, days, label: days === 0 ? "transfer today" : `transfer ${days} day${days === 1 ? "" : "s"} ago` };
}

/**
 * Attach the flag to host rows without touching `state` or `live`: the liveness state is the host probe,
 * and the flag is a separate field. The payee looked up is the row's primary `payee` (the #1404 record),
 * or the first of `payees` when the primary is empty.
 */
export function attachPayeeQuiet<T extends PayeeQuietRow>(
  rows: readonly T[],
  lastTransfer: ReadonlyMap<string, string>,
  asOf: string | null,
): (T & { payeeQuiet: PayeeQuietFlag | null; payeeQuietAddress: string | null })[] {
  return rows.map((row) => {
    const address = (row.payee ?? row.payees?.[0] ?? "").toLowerCase();
    const last = address === "" ? undefined : lastTransfer.get(address);
    return {
      ...row,
      payeeQuiet: last === undefined || asOf === null ? null : payeeQuietFlag(last, asOf),
      payeeQuietAddress: address === "" ? null : address,
    };
  });
}

/** The newest run_date per payee from dated rows whose `payee_set` names the payees that transferred that day. */
export function lastTransferByPayee(
  rows: readonly { run_date?: string | null; payee_set?: string[] | null }[],
): { lastTransfer: Map<string, string>; asOf: string | null } {
  const dated = rows
    .map((row) => ({ date: typeof row.run_date === "string" ? row.run_date.slice(0, 10) : null, payees: row.payee_set }))
    .filter((row): row is { date: string; payees: string[] | null | undefined } => row.date !== null)
    .sort((a, b) => b.date.localeCompare(a.date));
  const lastTransfer = new Map<string, string>();
  for (const row of dated) {
    const payees = Array.isArray(row.payees) ? row.payees : [];
    for (const payee of payees) {
      const address = String(payee).trim().toLowerCase();
      if (address !== "" && !lastTransfer.has(address)) lastTransfer.set(address, row.date);
    }
  }
  return { lastTransfer, asOf: dated[0]?.date ?? null };
}

/**
 * Read the payee sets from `market_supply`. An unreadable table is a named state, never an empty map:
 * the page prints the reason and shows no flag rather than reading a quiet payee from a failed read.
 */
export async function readPayeeActivity(): Promise<PayeeActivity> {
  const result = await selectRowsStrict<{ run_date?: string | null; payee_set?: string[] | null }>(
    "market_supply",
    `select=run_date,payee_set&order=run_date.desc&limit=${PAYEE_QUIET_WINDOW_DAYS}`,
  );
  if (!result.ok) {
    return { state: result.reason, asOf: null, lastTransfer: new Map(), rowsRead: 0 };
  }
  const { lastTransfer, asOf } = lastTransferByPayee(result.rows);
  return { state: "ok", asOf, lastTransfer, rowsRead: result.rows.length };
}

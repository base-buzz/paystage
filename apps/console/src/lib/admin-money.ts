import "server-only";

import { windowBounds, type OverviewWindow } from "@/lib/admin-overview";
import type { Bucket } from "@/lib/admin-format";
import { asAmount } from "@/lib/numeric";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * The Money tab: settlements in the page's window, from the `events` table.
 *
 * **There is no separate `settlements` table.** A settlement is an `events` row with
 * `decision = 'settled'`, which is the same row the Now tab's "USDC settled" card counts. This tab
 * reads that row with the four fields the cards need (`payer`, `network`, `tx_hash`, `amount_usdc`) and
 * derives nothing from anywhere else — no revenue estimate, no replay feed, no "settled" figure folded
 * in from the board's index.
 *
 * **Every failure is named, and an unreachable table renders "not instrumented".** The task's stop
 * rule is honoured literally: if the `events` table cannot be read with the service key, the tab says
 * so and ships no other number. `count = 0` is a measurement, so a window with no rows renders the
 * words "no settlements in this window" rather than four zeros.
 */

export interface SettlementRow {
  ts: string;
  /** Selected `amount_usdc::text`: PostgREST may otherwise decode a `numeric` as a lossy JSON number. */
  amount_usdc: string | null;
  payer: string | null;
  network: string | null;
  tx_hash: string | null;
  source: string | null;
}

export interface Settlement {
  ts: string;
  /** Decoded once at the query boundary; `null` is unreadable, never a zero. */
  amountUsdc: number | null;
  payer: string | null;
  network: string | null;
  txHash: string | null;
  /** `events.source`: our loadgen / our probe / operator agent / unknown agent — carried so the aggregate can state what it includes. */
  source: string | null;
}

export interface MoneyRead {
  state: "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable";
  /** Rows read in the window; null when the read failed. */
  n: number | null;
  asOf: string | null;
  settlements: Settlement[];
  /** True when the read hit the page/row cap; the counts below are then a floor, and the view says so. */
  truncated: boolean;
  /** Rows whose `payer` is null — counted as settlements but not as unique payers. */
  payersMissing: number | null;
}

export interface MoneyData {
  window: OverviewWindow;
  readAt: string;
  read: MoneyRead;
  count: number | null;
  /** `null` when settled rows exist but none carries a readable amount. */
  volumeUsdc: number | null;
  /** Settled rows whose `amount_usdc` did not decode; named so the volume is not mistaken for a total. */
  unreadableAmounts: number;
  uniquePayers: number | null;
  byNetwork: Bucket[];
  /** `events.source` — who caused the call, never a judgement of it — so an aggregate states what it includes. */
  bySource: Bucket[];
  lastFive: Settlement[];
}

const PAGE_SIZE = 1_000;
const MAX_ROWS = 20_000;

export function moneySettledQuery(from: string, to: string, offset: number): string {
  return (
    "select=ts,amount_usdc::text,payer,network,tx_hash,source" +
    "&decision=eq.settled" +
    `&ts=gte.${encodeURIComponent(from)}` +
    `&ts=lt.${encodeURIComponent(to)}` +
    "&order=ts.desc" +
    `&limit=${PAGE_SIZE}&offset=${offset}`
  );
}

function amountOf(row: SettlementRow): number | null {
  return asAmount(row.amount_usdc);
}

export function summariseMoney(read: MoneyRead, window: OverviewWindow, now: number): MoneyData {
  const base = { window, readAt: new Date(now).toISOString(), read };
  if (read.state !== "ok") {
    return { ...base, count: null, volumeUsdc: null, unreadableAmounts: 0, uniquePayers: null, byNetwork: [], bySource: [], lastFive: [] };
  }

  const payers = new Set<string>();
  const networks = new Map<string, number>();
  const sources = new Map<string, number>();
  let volume = 0;
  let readableAmounts = 0;
  let unreadableAmounts = 0;
  for (const row of read.settlements) {
    if (row.amountUsdc === null) unreadableAmounts += 1;
    else {
      volume += row.amountUsdc;
      readableAmounts += 1;
    }
    const payer = row.payer?.trim().toLowerCase();
    if (payer) payers.add(payer);
    const network = row.network?.trim() || "network not stated";
    networks.set(network, (networks.get(network) ?? 0) + 1);
    const source = row.source?.trim() || "source not stated";
    sources.set(source, (sources.get(source) ?? 0) + 1);
  }

  return {
    ...base,
    count: read.settlements.length,
    /* No rows is a measured zero; rows whose every amount is unreadable is not. */
    volumeUsdc: read.settlements.length === 0 ? 0 : readableAmounts === 0 ? null : Math.round(volume * 1_000_000) / 1_000_000,
    unreadableAmounts,
    uniquePayers: payers.size,
    byNetwork: [...networks.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
    bySource: [...sources.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
    lastFive: read.settlements.slice(0, 5),
  };
}

export async function readMoney(window: OverviewWindow, now: number = Date.now()): Promise<MoneyData> {
  const bounds = windowBounds(window, now);
  const from = new Date(bounds.start).toISOString();
  const to = new Date(bounds.end).toISOString();
  const rows: SettlementRow[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await selectRowsStrict<SettlementRow>("events", moneySettledQuery(from, to, offset));
    if (!result.ok) {
      return summariseMoney(
        {
          state: result.reason,
          n: null,
          asOf: null,
          settlements: [],
          truncated: false,
          payersMissing: null,
        },
        window,
        now,
      );
    }
    rows.push(...result.rows);
    if (rows.length >= MAX_ROWS) {
      return summariseMoney(
        {
          state: "ok",
          n: rows.length,
          asOf: newest(rows),
          settlements: rows.slice(0, MAX_ROWS).map(toSettlement),
          truncated: true,
          payersMissing: rows.slice(0, MAX_ROWS).filter((row) => !row.payer?.trim()).length,
        },
        window,
        now,
      );
    }
    if (result.rows.length < PAGE_SIZE) break;
  }

  return summariseMoney(
    {
      state: "ok",
      n: rows.length,
      asOf: newest(rows),
      settlements: rows.map(toSettlement),
      truncated: false,
      payersMissing: rows.filter((row) => !row.payer?.trim()).length,
    },
    window,
    now,
  );
}

function newest(rows: SettlementRow[]): string | null {
  let best = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const at = Date.parse(row.ts);
    if (Number.isFinite(at) && at > best) best = at;
  }
  return Number.isFinite(best) ? new Date(best).toISOString() : null;
}

function toSettlement(row: SettlementRow): Settlement {
  return {
    ts: row.ts,
    amountUsdc: amountOf(row),
    payer: row.payer,
    network: row.network,
    txHash: row.tx_hash,
    source: row.source,
  };
}

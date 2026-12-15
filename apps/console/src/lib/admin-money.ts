import "server-only";

import { bucketIndexFor, seriesBuckets, windowBounds, type OverviewWindow } from "@/lib/admin-overview";
import type { Bucket } from "@/lib/admin-format";
import {
  emptyProvenanceCounts,
  normalizeSource,
  PROVENANCE_LABELS,
  type ProvenanceLabel,
} from "@/lib/provenance";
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
 * **Every money figure carries its four-label provenance split.** The labels are the vocabulary in
 * `provenance.ts` — `dev-loadgen`, `our-probe`, `operator-agent`, `unknown-agent` — mapped on read
 * from legacy stored values, never rewritten. All four are always present in the split, including
 * zeros, so a figure can never imply that every settlement was outside demand.
 *
 * **Every failure is named, and an unreachable table renders "not instrumented".** A window with no
 * settled row renders a zero or `never` in words, never four zeros.
 */

export interface SettlementRow {
  ts: string;
  amount_usdc: string | number | null;
  payer: string | null;
  network: string | null;
  tx_hash: string | null;
  source: string | null;
}

export interface Settlement {
  ts: string;
  amountUsdc: number;
  payer: string | null;
  network: string | null;
  txHash: string | null;
  /** `events.source`: our loadgen / our probe / operator agent / unknown agent — carried so the aggregate can state what it includes. */
  source: string | null;
}

export type MoneyReadState = "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable";

export interface MoneyRead {
  state: MoneyReadState;
  /** Rows read in the window; null when the read failed. */
  n: number | null;
  asOf: string | null;
  settlements: Settlement[];
  /** True when the read hit the page/row cap; the counts below are then a floor, and the view says so. */
  truncated: boolean;
  /** Rows whose `payer` is null — counted as settlements but not as unique payers. */
  payersMissing: number | null;
}

export interface PaidCallRow {
  ts: string;
  amount_usdc: string | number | null;
  source: string | null;
  payer: string | null;
}

export interface PaidCallDay {
  /** Bucket key from `seriesBuckets` (UTC day, or hour for the 24h window). */
  key: string;
  counts: Record<ProvenanceLabel, number>;
  usdc: Record<ProvenanceLabel, number>;
}

export interface PaidCallsRead {
  state: MoneyReadState;
  n: number | null;
  asOf: string | null;
  truncated: boolean;
  counts: Record<ProvenanceLabel, number>;
  usdc: Record<ProvenanceLabel, number>;
  /** Per-bucket paid-call counts, from the same rows as `counts`. Empty when the read failed. */
  daily: PaidCallDay[];
}

export interface MoneyProvenance {
  /** Settled calls per label. */
  counts: Record<ProvenanceLabel, number>;
  /** Settled USDC value per label. */
  usdc: Record<ProvenanceLabel, number>;
  /** Distinct paying addresses per label. A wallet can appear under more than one label. */
  payers: Record<ProvenanceLabel, number>;
}

export interface MoneyEver {
  settled: boolean | null;
  payingAddress: boolean | null;
  paidCalls: boolean | null;
}

export interface MoneyExtras {
  paid?: PaidCallsRead;
  ever?: MoneyEver;
}

/** One bucket of the Money tab's per-day series; all values come from the same rows as the cards. */
export interface MoneyDailyPoint {
  key: string;
  settlements: number;
  settlementUsdc: number;
  settlementsBySource: Record<ProvenanceLabel, number>;
  paidCallsBySource: Record<ProvenanceLabel, number>;
}

export interface MoneyData {
  window: OverviewWindow;
  readAt: string;
  read: MoneyRead;
  count: number | null;
  volumeUsdc: number | null;
  uniquePayers: number | null;
  provenance: MoneyProvenance;
  paid: PaidCallsRead;
  ever: MoneyEver;
  byNetwork: Bucket[];
  /** Kept for callers of the first shape; `provenance` is the four-label split the view renders. */
  bySource: Bucket[];
  lastFive: Settlement[];
  /** Per-bucket settlements and paid calls, derived inside this reader from the same rows. */
  daily: MoneyDailyPoint[];
}

const PAGE_SIZE = 1_000;
const MAX_ROWS = 20_000;

export function emptyMoneyProvenance(): MoneyProvenance {
  return {
    counts: emptyProvenanceCounts(),
    usdc: emptyProvenanceCounts(),
    payers: emptyProvenanceCounts(),
  };
}

export function emptyPaidCallsRead(state: MoneyReadState = "ok", n: number | null = 0): PaidCallsRead {
  return {
    state,
    n,
    asOf: null,
    truncated: false,
    counts: emptyProvenanceCounts(),
    usdc: emptyProvenanceCounts(),
    daily: [],
  };
}

export function moneySettledQuery(from: string, to: string, offset: number): string {
  return (
    "select=ts,amount_usdc,payer,network,tx_hash,source" +
    "&decision=eq.settled" +
    `&ts=gte.${encodeURIComponent(from)}` +
    `&ts=lt.${encodeURIComponent(to)}` +
    "&order=ts.desc" +
    `&limit=${PAGE_SIZE}&offset=${offset}`
  );
}

export function moneyPaidQuery(from: string, to: string, offset: number): string {
  return (
    "select=ts,amount_usdc,source,payer" +
    "&decision=eq.pay" +
    `&ts=gte.${encodeURIComponent(from)}` +
    `&ts=lt.${encodeURIComponent(to)}` +
    "&order=ts.desc" +
    `&limit=${PAGE_SIZE}&offset=${offset}`
  );
}

function amountOf(row: SettlementRow | PaidCallRow): number {
  const value = typeof row.amount_usdc === "string" ? Number(row.amount_usdc) : row.amount_usdc;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function roundSix(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function summarisePaidRows(rows: PaidCallRow[]): { counts: Record<ProvenanceLabel, number>; usdc: Record<ProvenanceLabel, number> } {
  const counts = emptyProvenanceCounts();
  const usdc: Record<ProvenanceLabel, number> = { ...emptyProvenanceCounts() };
  for (const row of rows) {
    const label = normalizeSource(row.source);
    counts[label] += 1;
    usdc[label] = roundSix(usdc[label] + amountOf(row));
  }
  return { counts, usdc };
}

function emptyPaidDay(key: string): PaidCallDay {
  return { key, counts: emptyProvenanceCounts(), usdc: { ...emptyProvenanceCounts() } };
}

/** Tally paid-call rows into the window's buckets, using the same buckets and labels as the cards. */
export function summarisePaidRowsByBucket(
  rows: PaidCallRow[],
  buckets: ReturnType<typeof seriesBuckets>,
): PaidCallDay[] {
  const daily = buckets.map((bucket) => emptyPaidDay(bucket.key));
  for (const row of rows) {
    const at = Date.parse(row.ts);
    const index = bucketIndexFor(at, buckets);
    if (index < 0) continue;
    const label = normalizeSource(row.source);
    const day = daily[index]!;
    day.counts[label] += 1;
    day.usdc[label] = roundSix(day.usdc[label] + amountOf(row));
  }
  return daily;
}

export function summariseMoney(
  read: MoneyRead,
  window: OverviewWindow,
  now: number,
  extras: MoneyExtras = {},
): MoneyData {
  const base = { window, readAt: new Date(now).toISOString(), read };
  const paid =
    extras.paid ??
    emptyPaidCallsRead(read.state === "ok" ? "ok" : read.state, read.state === "ok" ? 0 : null);
  const ever: MoneyEver = extras.ever ?? {
    settled: read.settlements.length > 0 ? true : null,
    payingAddress: read.settlements.some((row) => Boolean(row.payer?.trim())) ? true : null,
    paidCalls: null,
  };

  if (read.state !== "ok") {
    return {
      ...base,
      count: null,
      volumeUsdc: null,
      uniquePayers: null,
      provenance: emptyMoneyProvenance(),
      paid,
      ever,
      byNetwork: [],
      bySource: [],
      lastFive: [],
      daily: [],
    };
  }

  const payers = new Set<string>();
  const networks = new Map<string, number>();
  const provenance = emptyMoneyProvenance();
  const payerSets: Record<ProvenanceLabel, Set<string>> = {
    "dev-loadgen": new Set(),
    "our-probe": new Set(),
    "operator-agent": new Set(),
    "unknown-agent": new Set(),
  };
  let volume = 0;
  for (const row of read.settlements) {
    volume += row.amountUsdc;
    const payer = row.payer?.trim().toLowerCase();
    if (payer) payers.add(payer);
    const network = row.network?.trim() || "network not stated";
    networks.set(network, (networks.get(network) ?? 0) + 1);
    const label = normalizeSource(row.source);
    provenance.counts[label] += 1;
    provenance.usdc[label] = roundSix(provenance.usdc[label] + row.amountUsdc);
    if (payer) payerSets[label].add(payer);
  }
  for (const label of PROVENANCE_LABELS) provenance.payers[label] = payerSets[label].size;

  const buckets = seriesBuckets(window, now);
  const daily: MoneyDailyPoint[] = buckets.map((bucket) => ({
    key: bucket.key,
    settlements: 0,
    settlementUsdc: 0,
    settlementsBySource: emptyProvenanceCounts(),
    paidCallsBySource: emptyProvenanceCounts(),
  }));
  for (const row of read.settlements) {
    const index = bucketIndexFor(Date.parse(row.ts), buckets);
    if (index < 0) continue;
    const day = daily[index]!;
    day.settlements += 1;
    day.settlementUsdc = roundSix(day.settlementUsdc + row.amountUsdc);
    day.settlementsBySource[normalizeSource(row.source)] += 1;
  }
  const paidDailyByKey = new Map((paid.daily ?? []).map((day) => [day.key, day]));
  for (const day of daily) {
    const paidDay = paidDailyByKey.get(day.key);
    if (paidDay) day.paidCallsBySource = { ...paidDay.counts };
  }

  return {
    ...base,
    count: read.settlements.length,
    volumeUsdc: roundSix(volume),
    uniquePayers: payers.size,
    provenance,
    paid,
    ever,
    byNetwork: [...networks.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
    bySource: PROVENANCE_LABELS.map((label) => ({ key: label, count: provenance.counts[label] })),
    lastFive: read.settlements.slice(0, 5),
    daily,
  };
}

async function readSettlements(bounds: { start: number; end: number }, now: number): Promise<MoneyRead> {
  const from = new Date(bounds.start).toISOString();
  const to = new Date(bounds.end).toISOString();
  const rows: SettlementRow[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await selectRowsStrict<SettlementRow>("events", moneySettledQuery(from, to, offset));
    if (!result.ok) {
      return { state: result.reason, n: null, asOf: null, settlements: [], truncated: false, payersMissing: null };
    }
    rows.push(...result.rows);
    if (rows.length >= MAX_ROWS) {
      return {
        state: "ok",
        n: rows.length,
        asOf: newestSettlement(rows),
        settlements: rows.slice(0, MAX_ROWS).map(toSettlement),
        truncated: true,
        payersMissing: rows.slice(0, MAX_ROWS).filter((row) => !row.payer?.trim()).length,
      };
    }
    if (result.rows.length < PAGE_SIZE) break;
  }

  return {
    state: "ok",
    n: rows.length,
    asOf: newestSettlement(rows),
    settlements: rows.map(toSettlement),
    truncated: false,
    payersMissing: rows.filter((row) => !row.payer?.trim()).length,
  };
}

async function readPaidCalls(
  bounds: { start: number; end: number },
  buckets: ReturnType<typeof seriesBuckets>,
): Promise<PaidCallsRead> {
  const from = new Date(bounds.start).toISOString();
  const to = new Date(bounds.end).toISOString();
  const rows: PaidCallRow[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await selectRowsStrict<PaidCallRow>("events", moneyPaidQuery(from, to, offset));
    if (!result.ok) return emptyPaidCallsRead(result.reason, null);
    rows.push(...result.rows);
    if (rows.length >= MAX_ROWS) {
      const capped = rows.slice(0, MAX_ROWS);
      const split = summarisePaidRows(capped);
      return {
        state: "ok",
        n: rows.length,
        asOf: newestPaid(rows),
        truncated: true,
        counts: split.counts,
        usdc: split.usdc,
        daily: summarisePaidRowsByBucket(capped, buckets),
      };
    }
    if (result.rows.length < PAGE_SIZE) break;
  }

  const split = summarisePaidRows(rows);
  return {
    state: "ok",
    n: rows.length,
    asOf: newestPaid(rows),
    truncated: false,
    counts: split.counts,
    usdc: split.usdc,
    daily: summarisePaidRowsByBucket(rows, buckets),
  };
}

async function probeExists(filter: string): Promise<boolean | null> {
  const result = await selectRowsStrict<{ id?: string }>("events", `select=id&${filter}&limit=1`);
  if (!result.ok) return null;
  return result.rows.length > 0;
}

async function readMoneyEver(): Promise<MoneyEver> {
  const [settled, payingAddress, paidCalls] = await Promise.all([
    probeExists("decision=eq.settled"),
    probeExists("decision=eq.settled&payer=not.is.null"),
    probeExists("decision=eq.pay"),
  ]);
  return { settled, payingAddress, paidCalls };
}

export async function readMoney(window: OverviewWindow, now: number = Date.now()): Promise<MoneyData> {
  const bounds = windowBounds(window, now);
  const buckets = seriesBuckets(window, now);
  const read = await readSettlements(bounds, now);
  if (read.state !== "ok") return summariseMoney(read, window, now);
  const [paid, ever] = await Promise.all([readPaidCalls(bounds, buckets), readMoneyEver()]);
  return summariseMoney(read, window, now, { paid, ever });
}

function newestSettlement(rows: SettlementRow[]): string | null {
  let best = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const at = Date.parse(row.ts);
    if (Number.isFinite(at) && at > best) best = at;
  }
  return Number.isFinite(best) ? new Date(best).toISOString() : null;
}

function newestPaid(rows: PaidCallRow[]): string | null {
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

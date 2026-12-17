import "server-only";

import type { Bucket } from "@/lib/admin-format";
import { asAmount, asCount } from "@/lib/numeric";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * The Spend tab: what our own model calls cost, from `loop.spend` (#1216), through the public
 * `spend_ledger` view (`apps/console/sql/spend_ledger.sql`). The `loop` schema stays unexposed —
 * the view is the one read the dashboard gets, and it selects the columns the panel renders.
 *
 * **`usd IS NULL` is not a zero.** A null row was recorded and its price was unknown at the time;
 * a `0` row was quoted as free. The page that folds those together turns "we do not know" into
 * "it cost nothing", which is the defect this panel exists to prevent. So:
 *
 *   - a day's money is the sum of its **priced** rows only, and `unpriced` is carried beside it;
 *   - a day with no priced row has `usd: null`, and the formatter prints `— (unpriced)` for it;
 *   - a table with no rows is `no spend recorded`, never `$0.00`.
 *
 * **The total is a floor.** `loop.spend` only sees calls that pass through the ledger writer; parent
 * and subagent model turns (#1233) and direct vision calls never do. Every view that prints the total
 * prints what it includes in the same sentence, or it does not print it.
 *
 * **The price book is a quote with a date.** `pricing_read_at` is when the price behind a row was
 * fetched, so the ledger carries the age of its own book. A book older than `SPEND_STALE_AFTER_HOURS`
 * is called stale: a call after a quoted window expires is recorded `null`, not guessed.
 */

/** The five sources the writer allows (`loop.spend.spend_source_known`), in the order the panel names them. */
export const SPEND_SOURCES = ["lane", "cos", "research", "probe", "backfill"] as const;
export type SpendSource = (typeof SPEND_SOURCES)[number];

/** What the ledger cannot see yet. Named on the page, because a missing row is not an unpriced one. */
export const SPEND_KNOWN_MISSING = ["agent turns", "direct vision calls"] as const;

/** The ops repo's price book, quoted per call into `pricing_read_at`. Referenced here so the path is not folklore. */
export const SPEND_PRICE_BOOK_PATH = "docs/state/spend-prices.json";

/** A quote older than this is shown as stale on the panel. */
export const SPEND_STALE_AFTER_HOURS = 24;

export const SPEND_DAYS = 7;

export interface SpendRow {
  id: number;
  at: string;
  provider: string;
  model: string;
  /** Selected `::text`: a count decoded at the query boundary, not a JSON number. */
  tokens_in: string | null;
  tokens_out: string | null;
  /** Selected `::text`: a `numeric(12,6)`, decoded by `asAmount`. */
  usd: string | null;
  source: string | null;
  session_id: string | null;
  row_id: number | null;
  note: string | null;
  pricing_source: string | null;
  pricing_read_at: string | null;
}

export interface SpendRead {
  state: "ok" | "not_configured" | "no_service_key" | "forbidden" | "unreachable";
  /** Rows read in the seven-day window; null when the read failed. */
  n: number | null;
  /** The newest row's `at`; null when nothing was read. */
  asOf: string | null;
  rows: SpendRow[];
  /** True when the read hit its row cap, so every total below is a floor over `n` rows. */
  truncated: boolean;
}

/** One day of the seven. `usd` is null when the day has no priced row. */
export interface SpendDay {
  /** `YYYY-MM-DD`, UTC. The ledger's own day boundary. */
  day: string;
  calls: number;
  pricedCalls: number;
  unpriced: number;
  usd: number | null;
}

export interface SpendModelRow {
  provider: string;
  model: string;
  calls: number;
  pricedCalls: number;
  unpriced: number;
  tokensIn: number;
  tokensOut: number;
  /** Null when every one of the model's rows is unpriced. Never `0` for "unknown". */
  usd: number | null;
}

export interface SpendDayModel {
  key: string;
  provider: string;
  model: string;
  calls: number;
  /** Priced money for this model on this day; null when every call that day was unpriced. */
  usd: number | null;
}

export interface SpendDayModels {
  day: string;
  models: SpendDayModel[];
}

export interface SpendData {
  readAt: string;
  read: SpendRead;
  today: SpendDay;
  days: SpendDay[];
  models: SpendModelRow[];
  /** Per-day model totals from the same rows as `days` and `models`. Empty when the read failed. */
  dailyModels: SpendDayModels[];
  /** Every allowed source, including the ones with zero rows, so "included" is a statement with a denominator. */
  bySource: Bucket[];
  totalCalls: number;
  /** Priced total over the seven days; null when no row in the window is priced. */
  totalUsd: number | null;
  unpricedTotal: number;
  /** The newest `pricing_read_at` the read carries; null when no row quotes a price. */
  pricingReadAt: string | null;
  /** True when that quote is older than `SPEND_STALE_AFTER_HOURS`. */
  pricingStale: boolean;
}

const PAGE_SIZE = 1_000;
/** A guard against a runaway range, not a normal ceiling: seven days of calls measured 5 rows on 2026-12-14. */
const MAX_ROWS = 20_000;
const DAY_MS = 86_400_000;

/** Start of the UTC day containing `now`, in ms. The ledger's boundary is UTC, so the panel's is too. */
export function utcDayStart(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** `YYYY-MM-DD` for the UTC day containing `at`. */
export function utcDayKey(at: string | number): string {
  const d = new Date(at);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : "unknown";
}

/**
 * A numeric(12,6) string to integer millionths. Integer arithmetic keeps "5 rows total 0.000153"
 * exactly 153, rather than 0.00015299999999999998 when the rows are added as floats.
 */
function toMicros(value: unknown): number | null {
  const n = asAmount(value);
  if (n === null) return null;
  return Math.round(n * 1_000_000);
}

function fromMicros(micros: number): number {
  return Math.round(micros) / 1_000_000;
}

function emptyDay(day: string): SpendDay {
  return { day, calls: 0, pricedCalls: 0, unpriced: 0, usd: null };
}

/** Aggregate the rows once; every panel on the tab reads this object. */
export function summariseSpend(read: SpendRead, now: number): SpendData {
  const todayStart = utcDayStart(now);
  const windowStart = todayStart - (SPEND_DAYS - 1) * DAY_MS;
  const base = {
    readAt: new Date(now).toISOString(),
    read,
  };
  const todayKey = utcDayKey(todayStart);
  const days: SpendDay[] = Array.from({ length: SPEND_DAYS }, (_, index) =>
    emptyDay(utcDayKey(windowStart + index * DAY_MS)),
  );
  const dayIndex = new Map(days.map((day, index) => [day.day, index]));
  const today = emptyDay(todayKey);

  if (read.state !== "ok") {
    return {
      ...base,
      today,
      days,
      models: [],
      dailyModels: [],
      bySource: SPEND_SOURCES.map((source) => ({ key: source, count: 0 })),
      totalCalls: 0,
      totalUsd: null,
      unpricedTotal: 0,
      pricingReadAt: null,
      pricingStale: false,
    };
  }

  const dayMicros = new Map<string, number>();
  const modelMap = new Map<string, SpendModelRow>();
  const dayModelMap = new Map<string, Map<string, { provider: string; model: string; calls: number; micros: number | null }>>();
  const sourceCounts = new Map<string, number>(SPEND_SOURCES.map((source) => [source, 0]));
  let totalMicros = 0;
  let pricedCalls = 0;
  let unpricedTotal = 0;
  let newestPricing: string | null = null;

  for (const row of read.rows) {
    const key = utcDayKey(row.at);
    const day = dayIndex.has(key) ? days[dayIndex.get(key)!] : null;
    const isToday = key === todayKey;
    const micros = toMicros(row.usd);
    const priced = micros !== null;

    if (day) day.calls += 1;
    if (isToday) today.calls += 1;

    if (day) {
      const map = dayModelMap.get(key) ?? new Map<string, { provider: string; model: string; calls: number; micros: number | null }>();
      const dayKey = `${row.provider}/${row.model}`;
      const entry = map.get(dayKey) ?? { provider: row.provider, model: row.model, calls: 0, micros: null };
      entry.calls += 1;
      if (priced) {
        entry.micros = (entry.micros ?? 0) + micros;
      }
      map.set(dayKey, entry);
      dayModelMap.set(key, map);
    }

    if (priced) {
      totalMicros += micros;
      pricedCalls += 1;
      if (day) {
        day.pricedCalls += 1;
        dayMicros.set(key, (dayMicros.get(key) ?? 0) + micros);
      }
      if (isToday) today.pricedCalls += 1;
    } else {
      unpricedTotal += 1;
      if (day) day.unpriced += 1;
      if (isToday) today.unpriced += 1;
    }

    const source = row.source?.trim() || "unknown";
    sourceCounts.set(source, (sourceCounts.get(source) ?? 0) + 1);

    const modelKey = `${row.provider}/${row.model}`;
    const existing = modelMap.get(modelKey);
    const modelRow: SpendModelRow =
      existing ??
      {
        provider: row.provider,
        model: row.model,
        calls: 0,
        pricedCalls: 0,
        unpriced: 0,
        tokensIn: 0,
        tokensOut: 0,
        usd: null,
      };
    modelRow.calls += 1;
    if (priced) {
      modelRow.pricedCalls += 1;
      modelRow.usd = fromMicros((toMicros(modelRow.usd ?? 0) ?? 0) + micros);
    } else {
      modelRow.unpriced += 1;
    }
    /* A missing token count adds nothing; an unreadable one is not a measured zero, so it is skipped. */
    modelRow.tokensIn += asCount(row.tokens_in) ?? 0;
    modelRow.tokensOut += asCount(row.tokens_out) ?? 0;
    modelMap.set(modelKey, modelRow);

    if (row.pricing_read_at) {
      const at = new Date(row.pricing_read_at).getTime();
      if (Number.isFinite(at) && (newestPricing === null || at > new Date(newestPricing).getTime())) {
        newestPricing = row.pricing_read_at;
      }
    }
  }

  for (const day of days) {
    const micros = dayMicros.get(day.day);
    day.usd = micros === undefined ? null : fromMicros(micros);
  }
  const todayMicros = dayMicros.get(todayKey);
  today.usd = todayMicros === undefined ? null : fromMicros(todayMicros);

  const pricingStale =
    newestPricing !== null && now - new Date(newestPricing).getTime() > SPEND_STALE_AFTER_HOURS * 60 * 60 * 1_000;

  const dailyModels: SpendDayModels[] = days.map((day) => ({
    day: day.day,
    models: [...(dayModelMap.get(day.day)?.entries() ?? [])]
      .map(([key, entry]) => ({
        key,
        provider: entry.provider,
        model: entry.model,
        calls: entry.calls,
        usd: entry.micros === null ? null : fromMicros(entry.micros),
      }))
      .sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || b.calls - a.calls || a.key.localeCompare(b.key)),
  }));

  return {
    ...base,
    today,
    days,
    models: [...modelMap.values()].sort(
      (a, b) => (b.usd ?? -1) - (a.usd ?? -1) || b.calls - a.calls || `${a.provider}/${a.model}`.localeCompare(`${b.provider}/${b.model}`),
    ),
    dailyModels,
    bySource: [...sourceCounts.entries()].map(([key, count]) => ({ key, count })),
    totalCalls: read.rows.length,
    totalUsd: pricedCalls === 0 ? null : fromMicros(totalMicros),
    unpricedTotal,
    pricingReadAt: newestPricing,
    pricingStale,
  };
}

/** One page of rows for the seven-day window. `at` is bounded on both ends so a future clock cannot leak in. */
export function spendQuery(from: string, to: string, offset: number): string {
  return (
    "select=id,at,provider,model,tokens_in::text,tokens_out::text,usd::text,source,session_id,row_id,note,pricing_source,pricing_read_at" +
    `&at=gte.${encodeURIComponent(from)}` +
    `&at=lt.${encodeURIComponent(to)}` +
    "&order=at.asc,id.asc" +
    `&limit=${PAGE_SIZE}&offset=${offset}`
  );
}

/**
 * Read the last seven UTC days. The public view is the dashboard's only path into `loop.spend`; a
 * deployment without it reports `unreachable` (the banner says so) rather than rendering zero.
 */
export async function readSpend(now: number = Date.now()): Promise<SpendData> {
  const todayStart = utcDayStart(now);
  const from = new Date(todayStart - (SPEND_DAYS - 1) * DAY_MS).toISOString();
  const to = new Date(todayStart + DAY_MS).toISOString();
  const rows: SpendRow[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await selectRowsStrict<SpendRow>("spend_ledger", spendQuery(from, to, offset));
    if (!result.ok) {
      return summariseSpend({ state: result.reason, n: null, asOf: null, rows: [], truncated: false }, now);
    }
    rows.push(...result.rows);
    if (rows.length >= MAX_ROWS) {
      return summariseSpend(
        {
          state: "ok",
          n: rows.length,
          asOf: rows.at(-1)?.at ?? null,
          rows,
          truncated: true,
        },
        now,
      );
    }
    if (result.rows.length < PAGE_SIZE) break;
  }

  return summariseSpend(
    { state: "ok", n: rows.length, asOf: rows.at(-1)?.at ?? null, rows, truncated: false },
    now,
  );
}

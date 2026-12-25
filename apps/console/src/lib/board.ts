import "server-only";

import {
  deriveBoard,
  deriveMarket,
  normalizeSettlements,
  sellersFromDirectory,
  type BoardView,
  type MarketView,
  type Settlement,
  type SettlementRow,
} from "@/lib/board-model";
import { marketSellers } from "@/lib/listings";
import PAYEE_FIRST_OBSERVED from "@/lib/payer-first-observed.generated.json";
import { SEASON } from "@/lib/season";
import { countRows, selectRowsStrict } from "@/lib/supabase";

/**
 * The board's only data read (#553).
 *
 * One query, at request time, against the `events` table the x402 call log already writes — the same table and the
 * same helper the rest of the console reads, so the board does not stand up a second settlement path. The probe
 * snapshot (`directory.generated.json`) is committed data, not a second query; it supplies the sellers and the payees
 * a settlement can be attributed to.
 *
 * The query is exported because it is the evidence behind every number on the page: the method note prints it, and a
 * reader who doubts a row can run it.
 */
export const SETTLEMENTS_LIMIT = 5000;

export const SETTLEMENTS_QUERY =
  "select=tx_hash,ts,pay_to,payer,amount_usdc::text,source" +
  "&network=eq.eip155:8453" +
  "&tx_hash=not.is.null" +
  "&pay_to=not.is.null" +
  "&decision=in.(settled,pay)" +
  "&amount_usdc=gt.0" +
  "&order=ts.desc" +
  `&limit=${SETTLEMENTS_LIMIT}`;

export type BoardRead =
  | {
      ok: true;
      board: BoardView;
      /** The market population (#598): the 5,705 listings snapshot, ranked separately from the probe tab. */
      market: MarketView;
      /**
       * Every settlement behind `board`, newest first, from the same query. The seller pages read this so a
       * per-seller list cannot come from a second query that drifts from the board's totals.
       */
      settlements: Settlement[];
      query: string;
      dropped: number;
      truncated: boolean;
      /** Settlements on Base Sepolia, counted over the same window — the board counts mainnet only. */
      testnetSettled: number | null;
    }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable"; query: string };

/** Why the index could not be read, in words a visitor can act on — never "0 settlements". */
export function unavailableReason(reason: Extract<BoardRead, { ok: false }>["reason"]): string {
  switch (reason) {
    case "not_configured":
      return "this build has no settlement index configured (the events table URL is unset)";
    case "no_service_key":
      return "this build cannot read the events table (no service key)";
    case "forbidden":
      return "the events table refused the read (401/403)";
    case "unreachable":
      return "the events table did not answer";
  }
}

/**
 * The board counts **Base mainnet** (`eip155:8453`). Testnet settlements exist — they were 85 in one 24-hour window on 2026-12-01 — and a visitor reading
 * "0 settlements" concludes the payment path is dead when it is only on Sepolia (#597). One cheap count alongside the main query states the scope, so an
 * empty board reads as a scope statement instead of a broken product.
 */
export const TESTNET_COUNT_QUERY =
  `network=eq.eip155:84532&tx_hash=not.is.null&decision=in.(settled,pay)&amount_usdc=gt.0`;

/**
 * **The board is cached for a minute, because rendering it exceeded the Worker's CPU budget and served 1102s.**
 *
 * Measured on 2026-12-01: `402board.com` and `paystage.xyz` answered `error code: 1102` (Worker exceeded resource limits) for ~30 minutes at a time, intermittently,
 * on the same build that had served 200 an hour earlier. Each request ran three queries and two derivations over ~5,000 sellers — correct, and too much work per view
 * for a request that has a CPU budget measured in milliseconds.
 *
 * A minute of staleness is invisible on a board whose newest settlement is already minutes old, and it is **stated on the page** — the refresh strip shows when the
 * numbers were read. What is not acceptable is caching a failure: an unavailable read is returned but never stored, so a transient database problem cannot pin the
 * board to an error for the rest of the cache window.
 */
const CACHE_TTL_MS = 60_000;
let cached: { at: number; value: BoardRead } | null = null;
let inflight: Promise<BoardRead> | null = null;

/** Exported for the test: it proves the cache is time-bounded rather than permanent. */
export function resetBoardCacheForTest(): void {
  cached = null;
  inflight = null;
}

export async function readBoard(now: number = Date.now()): Promise<BoardRead> {
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.value;
  /** One in-flight read per isolate: a stampede of concurrent views must not become a stampede of queries. */
  if (inflight) return inflight;
  inflight = readBoardUncached(now)
    .then((value) => {
      if (value.ok) cached = { at: now, value };
      return value;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

async function readBoardUncached(now: number): Promise<BoardRead> {
  const result = await selectRowsStrict<SettlementRow>("events", SETTLEMENTS_QUERY);
  if (!result.ok) return { ok: false, reason: result.reason, query: SETTLEMENTS_QUERY };

  const { settlements, dropped } = normalizeSettlements(result.rows);
  const { sellers } = sellersFromDirectory();
  const truncated = result.rows.length >= SETTLEMENTS_LIMIT;
  /**
   * The season (#633) is derived from the committed `season.json` and the same board rows — one computation per
   * read, refreshed by the page's normal poll. It is passed here rather than defaulted inside the model so the pure
   * model stays free of the settings file.
   */
  /**
   * The per-payee store (#1125) is committed data, not a second query: `bin/payer-seen.mjs` writes it and
   * `scripts/gen-payer-first-observed.mjs` mirrors it. The board uses it to say "first observed <date>" instead
   * of calling a payee new because its oldest line in this request is the oldest line in this request.
   */
  const board = deriveBoard(settlements, sellers, now, truncated, SEASON, PAYEE_FIRST_OBSERVED.payees);
  /**
   * The market tab (#598). Same settlement rows, a different population: the committed listings snapshot, ranked by the
   * observatory's 7-day settlement count, with our own settlements joined by lower-cased payee where we know one.
   */
  const market = deriveMarket(marketSellers(), settlements, now, truncated);
  /**
   * A count for the scope line. Failure is not fatal: the board is still correct without it, so a testnet read that errors reports `null` rather than
   * turning a working board into an unavailable one.
   */
  const testnet = await countRows("events", TESTNET_COUNT_QUERY);
  const testnetSettled = testnet.ok ? testnet.count : null;
  return { ok: true, board, market, settlements, query: SETTLEMENTS_QUERY, dropped, truncated, testnetSettled };
}

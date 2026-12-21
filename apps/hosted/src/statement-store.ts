/**
 * The store behind `GET /statement?period=YYYY-MM` (#725).
 *
 * One read, server-side with the service role, over the same `public.events` table the accrual
 * (#474), the roll-up (#471) and the board already query. This file does not invent a second
 * aggregation: `statement.ts` is the arithmetic, and the query here is the *only* source of rows for
 * the JSON body and both CSVs, so the three surfaces cannot disagree.
 *
 * The read is deliberately narrow:
 *
 *  - `decision=eq.settled` — a statement is money that moved, not every request;
 *  - `network=eq.eip155:8453` — testnet USDC is not money, exactly as in the accrual and the roll-up;
 *  - `ts` within the month, half-open, expressed as inclusive ISO bounds;
 *  - `amount_usdc::text` — PostgREST would otherwise decode `numeric` as a JSON number, and a float
 *    must never reach the integer arithmetic.
 *
 * Pages of 1,000, ordered by `ts,id` so offset pagination can neither repeat nor skip a row at a
 * shared timestamp. A busy month above `MAX_STATEMENT_ROWS` is refused rather than truncated: a
 * partial month is a wrong statement.
 */

import {
  MAX_STATEMENT_ROWS,
  PRODUCTION_NETWORK,
  type StatementEvent,
} from "./statement.js";

export interface StatementStorageEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface StatementStore {
  /** Settled, production-network event rows in `[start, end]`. Throws only for an outage. */
  read(start: string, end: string): Promise<StatementEvent[]>;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function headers(key: string): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export const STATEMENT_PAGE_SIZE = 1000;

/** The query the route sends. Exported so a test can pin the contract without a database. */
export function statementEventsQuery(
  start: string,
  end: string,
  offset: number,
  includeBatchFields = true,
): string {
  return (
    "select=id,ts,decision,amount_usdc::text,pay_to,payer,tx_hash,network" +
    (includeBatchFields ? ",channel_id,settlement_kind,settlement_statement" : "") +
    "&decision=eq.settled" +
    `&network=eq.${PRODUCTION_NETWORK}` +
    "&order=ts.asc,id.asc" +
    `&ts=gte.${encodeURIComponent(start)}` +
    `&ts=lte.${encodeURIComponent(end)}` +
    `&limit=${STATEMENT_PAGE_SIZE}&offset=${offset}`
  );
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function parseRow(raw: unknown): StatementEvent {
  if (!isRecord(raw)) throw new Error("statement event row is not an object");
  if (typeof raw.id !== "string" || raw.id === "") {
    throw new Error("statement event row has no id");
  }
  if (typeof raw.ts !== "string" || raw.ts === "") {
    throw new Error("statement event row has no ts");
  }
  const amount = raw.amount_usdc;
  if (amount !== null && amount !== undefined && typeof amount !== "string" && typeof amount !== "number") {
    throw new Error("statement event row has a non-text amount_usdc");
  }
  return {
    id: raw.id,
    ts: raw.ts,
    decision: typeof raw.decision === "string" ? raw.decision : "",
    // `amount_usdc::text` is a string; stringifying a number is exact for the shapes the column holds
    // and `decimalToMicro` parses text, never a float.
    amount_usdc: amount === null || amount === undefined ? null : String(amount),
    pay_to: stringOrNull(raw.pay_to),
    payer: stringOrNull(raw.payer),
    tx_hash: stringOrNull(raw.tx_hash),
    network: stringOrNull(raw.network),
    ...(raw.channel_id === undefined ? {} : { channel_id: stringOrNull(raw.channel_id) }),
    ...(raw.settlement_kind === undefined
      ? {}
      : { settlement_kind: stringOrNull(raw.settlement_kind) }),
    ...(raw.settlement_statement === undefined
      ? {}
      : { settlement_statement: stringOrNull(raw.settlement_statement) }),
  };
}

/** A Supabase REST-backed store, or undefined when this deployment has no storage configured. */
export function supabaseStatementStore(env: StatementStorageEnv): StatementStore | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/events`;

  return {
    async read(start: string, end: string): Promise<StatementEvent[]> {
      const rows: StatementEvent[] = [];
      // The batch columns ship with a migration; if it has not been applied yet, PostgREST
      // answers 400 for the unknown column. Fall back to the original select so an operator who
      // has not run the migration still gets a statement (without batch channel rows).
      let includeBatchFields = true;
      for (let offset = 0; ; offset += STATEMENT_PAGE_SIZE) {
        let res = await fetch(
          `${endpoint}?${statementEventsQuery(start, end, offset, includeBatchFields)}`,
          { headers: headers(key) },
        );
        if (res.status === 400 && includeBatchFields) {
          includeBatchFields = false;
          res = await fetch(`${endpoint}?${statementEventsQuery(start, end, offset, false)}`, {
            headers: headers(key),
          });
        }
        if (!res.ok) {
          // Status only: a PostgREST body can echo row values, and this route is public.
          throw new Error(`statement event read failed (HTTP ${res.status})`);
        }
        const body = (await res.json()) as unknown;
        if (!Array.isArray(body)) throw new Error("statement event read returned a non-array body");
        for (const raw of body) rows.push(parseRow(raw));
        if (rows.length > MAX_STATEMENT_ROWS) {
          throw new Error(`statement event read exceeds ${MAX_STATEMENT_ROWS} rows`);
        }
        if (body.length < STATEMENT_PAGE_SIZE) return rows;
      }
    },
  };
}

/**
 * In-memory store for tests and local wiring checks. It exercises the same aggregation as the route;
 * the only thing it does not prove is PostgREST's query shape, which
 * `statement-store` assertions in the test file pin separately.
 */
export function createMemoryStatementStore(input: {
  events?: StatementEvent[];
  fail?: string | null;
} = {}): StatementStore {
  return {
    async read(): Promise<StatementEvent[]> {
      if (input.fail !== null && input.fail !== undefined) throw new Error(input.fail);
      return input.events ?? [];
    },
  };
}

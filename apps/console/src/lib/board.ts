import "server-only";

import {
  deriveBoard,
  normalizeSettlements,
  sellersFromDirectory,
  type BoardView,
  type Settlement,
  type SettlementRow,
} from "@/lib/board-model";
import { selectRowsStrict } from "@/lib/supabase";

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
  "select=tx_hash,ts,pay_to,payer,amount_usdc,source" +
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
      /**
       * Every settlement behind `board`, newest first, from the same query. The seller pages read this so a
       * per-seller list cannot come from a second query that drifts from the board's totals.
       */
      settlements: Settlement[];
      query: string;
      dropped: number;
      truncated: boolean;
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

export async function readBoard(now: number = Date.now()): Promise<BoardRead> {
  const result = await selectRowsStrict<SettlementRow>("events", SETTLEMENTS_QUERY);
  if (!result.ok) return { ok: false, reason: result.reason, query: SETTLEMENTS_QUERY };

  const { settlements, dropped } = normalizeSettlements(result.rows);
  const { sellers } = sellersFromDirectory();
  const truncated = result.rows.length >= SETTLEMENTS_LIMIT;
  const board = deriveBoard(settlements, sellers, now, truncated);
  return { ok: true, board, settlements, query: SETTLEMENTS_QUERY, dropped, truncated };
}

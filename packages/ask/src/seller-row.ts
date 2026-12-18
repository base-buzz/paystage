/**
 * The seller's board row — the evidence the person sees beside the ask.
 *
 * The card shows two facts from the board row, not a score: whether the seller's host is on the
 * verified-payee registry for this payee, and whether the payee is on the shipped deny lists. The
 * component has no dependency on PayStage's API: it reads the row embedded in the ask, or fetches
 * `sellerRowUrl` from whatever endpoint the caller configured. A failed or malformed read is
 * reported as `unknown`/unavailable and never as `clear`.
 */
import { AskError, type Ask, type AskTrust, type DenyListState, type SellerBoardRow } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function denyListState(value: unknown): DenyListState {
  return value === "clear" || value === "listed" || value === "unknown" ? value : "unknown";
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Validate a seller row JSON object. Missing facts become `null`/`unknown`, never a positive claim. */
export function parseSellerRow(raw: unknown): SellerBoardRow {
  if (!isRecord(raw)) throw new AskError("invalid-seller-row", "a seller board row must be a JSON object");
  const verifiedPayee =
    raw.verifiedPayee === true ? true : raw.verifiedPayee === false ? false : null;
  const row: SellerBoardRow = {
    verifiedPayee,
    denyList: denyListState(raw.denyList),
  };
  const host = optionalString(raw.host);
  if (host) row.host = host.toLowerCase();
  if (typeof raw.payee === "string" && raw.payee.trim() !== "") row.payee = raw.payee.trim().toLowerCase();
  else if (raw.payee === null) row.payee = null;
  const boardRowUrl = optionalString(raw.boardRowUrl);
  if (boardRowUrl) row.boardRowUrl = boardRowUrl;
  row.rank = optionalNumber(raw.rank);
  row.settlements24h = optionalNumber(raw.settlements24h);
  row.usd24h = optionalNumber(raw.usd24h);
  const checkedOn = optionalString(raw.checkedOn);
  if (checkedOn) row.checkedOn = checkedOn;
  const source = optionalString(raw.source);
  if (source) row.source = source;
  return row;
}

/** Turn a board row into the compact trust object the ask object carries. */
export function trustFromSellerRow(row: SellerBoardRow, boardRowUrl?: string): AskTrust {
  const trust: AskTrust = {
    verifiedPayee: row.verifiedPayee,
    denyList: row.denyList,
  };
  const boardRow = boardRowUrl ?? row.boardRowUrl;
  if (boardRow) trust.boardRow = boardRow;
  if (row.checkedOn) trust.checkedOn = row.checkedOn;
  if (row.source) trust.source = row.source;
  return trust;
}

/**
 * Whether a fetched board row describes the seller the ask is about.
 *
 * A row for a different payee or host must never lend its verified/clear result to this ask. When
 * the ask does not name a payee, the row is matched on host only. An empty row matches nothing.
 */
export function matchSellerRow(
  row: SellerBoardRow,
  ask: Pick<Ask, "seller">,
): { match: boolean; reason?: string } {
  if (row.host && row.host.toLowerCase() !== ask.seller.host.toLowerCase()) {
    return { match: false, reason: `board row is for ${row.host}, not ${ask.seller.host}` };
  }
  if (ask.seller.payee && row.payee && row.payee.toLowerCase() !== ask.seller.payee.toLowerCase()) {
    return { match: false, reason: `board row is for payee ${row.payee}, not ${ask.seller.payee}` };
  }
  if (!row.host && !row.payee) {
    return { match: false, reason: "board row names neither a host nor a payee" };
  }
  if (ask.seller.payee && row.payee === null) {
    return { match: false, reason: "board row records no payee, so it cannot confirm this ask's payee" };
  }
  return { match: true };
}

export type SellerRowRead =
  | { ok: true; row: SellerBoardRow; url: string }
  | { ok: false; reason: string; url: string };

export interface FetchSellerRowOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  signal?: AbortSignal;
}

/**
 * Fetch and parse a seller board row.
 *
 * Uses no credentials and no cache (`cache: "no-store"`, `credentials: "omit"`) so a stale or
 * authenticated answer cannot silently stand in for the public row. Any transport, status, JSON or
 * shape failure is `{ ok: false }`, never a synthetic `clear`.
 */
export async function fetchSellerRow(
  url: string,
  options: FetchSellerRowOptions = {},
): Promise<SellerRowRead> {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  let absolute = url;
  try {
    absolute = new URL(url, options.baseUrl).toString();
  } catch {
    return { ok: false, reason: "sellerRowUrl is not a valid URL", url };
  }
  let response: Response;
  try {
    response = await doFetch(absolute, {
      method: "GET",
      headers: { accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      signal: options.signal,
    });
  } catch {
    return { ok: false, reason: "the board row could not be reached", url: absolute };
  }
  if (!response.ok) {
    return { ok: false, reason: `the board row answered ${response.status}`, url: absolute };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, reason: "the board row was not readable JSON", url: absolute };
  }
  try {
    return { ok: true, row: parseSellerRow(body), url: absolute };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "the board row had an unexpected shape",
      url: absolute,
    };
  }
}

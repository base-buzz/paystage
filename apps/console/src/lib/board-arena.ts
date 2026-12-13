/**
 * The Arena tab's pure half (#635): the block heartbeat, the ten-minute rule and replay selection.
 *
 * The Arena is a **second ledger** beside the Market. Nothing in this module touches `deriveMarket()`, the listings
 * snapshot or a market sentence — a block height is a fact about Base, a replay card is a labelled past settlement, and
 * neither may be read as a market number. The Market tab's render path is untouched by this file.
 *
 * Two rules are the point of the row, and both are enforced here rather than in the component:
 *
 *  1. **The counter is real.** A block number comes from `eth_subscribe newHeads` or, when every public WebSocket
 *     refuses, from `eth_blockNumber` polled every two seconds. There is no timer that increments a number; a polled
 *     height is still a height.
 *  2. **A replay is never mistakable for live.** `shouldReplay()` is the ten-minute rule, and `replayLabelFor()` is the
 *     mandatory `REPLAY <date>` prefix every replayed card carries.
 */
import type { Settlement } from "@/lib/board-model";

/** Base mainnet public WebSockets, tried in this order. Both are free and require no key. */
export const BASE_WS_ENDPOINTS = ["wss://base-rpc.publicnode.com", "wss://mainnet.base.org"] as const;

/** Public HTTP JSON-RPC endpoints used only when no WebSocket accepted the subscription. */
export const BASE_HTTP_ENDPOINTS = ["https://mainnet.base.org", "https://base-rpc.publicnode.com"] as const;

/** Base produces a block about every 0.2 s today, but the poll cadence is the row's stated fallback: 2 s. */
export const POLL_INTERVAL_MS = 2_000;

/** The quiet period after which the Arena replays real past events instead of waiting silently. */
export const REPLAY_QUIET_MS = 10 * 60_000;

/** How many replayed cards a quiet Arena shows. Enough to read, few enough to stay a replay rather than a feed. */
export const REPLAY_LIMIT = 6;

export type HeartbeatTransport = "none" | "ws" | "poll";
export type HeartbeatStatus = "connecting" | "live" | "failed";

export interface HeartbeatState {
  transport: HeartbeatTransport;
  status: HeartbeatStatus;
  /** Latest block number seen, or null before the first head. Kept across a reconnect so the page never claims 0. */
  block: number | null;
  /** Heads accepted since the page opened. A real count of arrivals, not a duration. */
  heads: number;
  /** When the latest head arrived, in epoch milliseconds. */
  updatedAt: number | null;
  /** The endpoint that produced the latest number, for the note the reader sees. */
  endpoint: string | null;
  /** Why the last attempt failed, if it did. Rendered as an honest note, never as a fresh block. */
  reason: string | null;
}

export const INITIAL_HEARTBEAT: HeartbeatState = {
  transport: "none",
  status: "connecting",
  block: null,
  heads: 0,
  updatedAt: null,
  endpoint: null,
  reason: null,
};

export type HeartbeatEvent =
  | { type: "connecting"; endpoint: string }
  | { type: "head"; block: number; at: number; endpoint: string }
  | { type: "poll"; block: number; at: number; endpoint: string }
  | { type: "failed"; reason: string };

/**
 * The whole heartbeat as a reducer, so the transitions are testable without a socket or a browser.
 *
 * A failed read never advances `block`: the last height stays where the chain put it and the note says the read failed.
 */
export function heartbeatReducer(state: HeartbeatState, event: HeartbeatEvent): HeartbeatState {
  switch (event.type) {
    case "connecting":
      return {
        ...state,
        transport: "none",
        status: "connecting",
        endpoint: event.endpoint,
        reason: null,
      };
    case "head":
      return {
        ...state,
        transport: "ws",
        status: "live",
        block: event.block,
        heads: state.heads + 1,
        updatedAt: event.at,
        endpoint: event.endpoint,
        reason: null,
      };
    case "poll":
      return {
        ...state,
        transport: "poll",
        status: "live",
        block: event.block,
        heads: state.heads + 1,
        updatedAt: event.at,
        endpoint: event.endpoint,
        reason: null,
      };
    case "failed":
      return { ...state, status: "failed", reason: event.reason };
    default:
      return state;
  }
}

/** A JSON-RPC `blockNumber` is usually hex; accept a decimal string or number too, and reject everything unreadable. */
export function parseBlockNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const parsed = /^0x[0-9a-fA-F]+$/.test(trimmed) ? Number.parseInt(trimmed.slice(2), 16) : /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export type HeadMessage =
  | { kind: "head"; block: number }
  | { kind: "subscribed" }
  | { kind: "error"; message: string }
  | { kind: "other" };

/**
 * Read one WebSocket frame from a `newHeads` subscription.
 *
 * A public endpoint that refuses the method answers with an `error`; that is a refusal to try the next endpoint, not a
 * block. A `newHeads` notification with no readable `number` is `other` and is ignored.
 */
export function parseHeadMessage(raw: string): HeadMessage {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { kind: "other" };
  }
  if (value === null || typeof value !== "object") return { kind: "other" };
  const message = value as Record<string, unknown>;
  if (message.error !== undefined && message.error !== null) {
    const error = message.error as Record<string, unknown>;
    const text = typeof error.message === "string" ? error.message : "the endpoint refused the subscription";
    return { kind: "error", message: text };
  }
  if (message.method === "eth_subscription") {
    const params = message.params as Record<string, unknown> | undefined;
    const result = params?.result as Record<string, unknown> | undefined;
    const block = parseBlockNumber(result?.number);
    return block === null ? { kind: "other" } : { kind: "head", block };
  }
  if (typeof message.result === "string") return { kind: "subscribed" };
  return { kind: "other" };
}

/** The hostname of an endpoint, for copy that names the thing that actually worked. */
export function endpointHost(endpoint: string): string {
  return endpoint.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
}

/**
 * The note beside the block number. It says which mechanism is running and, when it is a poll, says so **plainly** —
 * a height read every two seconds is a real height, but it is not a subscription and the page must not imply it is.
 */
export function heartbeatNote(state: HeartbeatState): string {
  if (state.status === "failed") {
    return state.reason
      ? `the public RPC did not answer (${state.reason}); the last known height stays put and is not advanced`
      : "the public RPC did not answer; the last known height stays put and is not advanced";
  }
  if (state.status === "connecting") {
    return state.endpoint
      ? `connecting to ${endpointHost(state.endpoint)} — the height below is the last one this page actually saw`
      : "connecting to a public Base WebSocket…";
  }
  if (state.transport === "poll") {
    return `every public WebSocket endpoint refused; polling eth_blockNumber every 2 s via ${endpointHost(
      state.endpoint ?? "",
    )} — a polled height is a real height, a timer is not`;
  }
  return `newHeads on ${endpointHost(state.endpoint ?? "")} · ${state.heads} head${state.heads === 1 ? "" : "s"} seen`;
}

/** The latest settlement time in a newest-first list, or null when the index has none. Used to start the quiet clock. */
export function latestSettlementAt(settlements: readonly Pick<Settlement, "at">[]): number | null {
  let latest: number | null = null;
  for (const settlement of settlements) {
    if (!Number.isFinite(settlement.at)) continue;
    if (latest === null || settlement.at > latest) latest = settlement.at;
  }
  return latest;
}

/**
 * The ten-minute rule. `true` means nothing has landed recently, so the Arena may show a labelled replay.
 *
 * With no settlement ever recorded the answer is `true` (there is nothing live to wait for), but the replay itself will
 * be `null` because there are no real events to replay — the component says so rather than inventing a card.
 */
export function shouldReplay(lastArrivalAt: number | null, now: number): boolean {
  if (lastArrivalAt === null) return true;
  if (!Number.isFinite(lastArrivalAt) || !Number.isFinite(now)) return false;
  return now - lastArrivalAt >= REPLAY_QUIET_MS;
}

/** `REPLAY 2026-12-01` — the label is mandatory and is never shortened to "replay". */
export function replayLabelFor(date: string): string {
  return `REPLAY ${date}`;
}

export type ReplayEvent = Pick<Settlement, "tx" | "at" | "payee" | "payer" | "amountExact" | "amountUsd">;

export interface ReplaySelection {
  /** UTC calendar day, `YYYY-MM-DD`, of the events being replayed. */
  date: string;
  events: ReplayEvent[];
}

function utcDate(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * Pick **real** past settlements for a labelled replay.
 *
 * The preference is the most recent completed UTC day that has events, because "yesterday" is what a reader expects a
 * replay to mean. When the index has no earlier day, it replays the most recent events it does have and labels their
 * actual date — never a date the settlement did not happen on. Future timestamps are dropped; the list is newest first
 * and capped by `REPLAY_LIMIT`.
 */
export function selectReplay(settlements: readonly Settlement[], now: number, limit = REPLAY_LIMIT): ReplaySelection | null {
  const past = settlements.filter((settlement) => Number.isFinite(settlement.at) && settlement.at <= now);
  if (past.length === 0) return null;

  const today = utcDate(now);
  const dates = Array.from(new Set(past.map((settlement) => utcDate(settlement.at)))).sort();
  const completed = dates.filter((date) => date < today);
  const date = completed.length > 0 ? completed[completed.length - 1] : dates[0];

  const events = past
    .filter((settlement) => utcDate(settlement.at) === date)
    .sort((a, b) => b.at - a.at)
    .slice(0, Math.max(0, limit))
    .map(({ tx, at, payee, payer, amountExact, amountUsd }) => ({ tx, at, payee, payer, amountExact, amountUsd }));

  return events.length === 0 ? null : { date, events };
}

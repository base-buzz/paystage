/**
 * The Arena tab's rules (#635), pinned without a browser or a socket.
 *
 * Three of them are the ones a live surface gets wrong: a counter that advances on a timer rather than a block, a
 * replay that appears before the ten quiet minutes, and a replay label that omits the date and becomes mistakable for
 * live. The heartbeat is a reducer, so every transition below is a pure function call.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  INITIAL_HEARTBEAT,
  REPLAY_QUIET_MS,
  endpointHost,
  heartbeatNote,
  heartbeatReducer,
  latestSettlementAt,
  parseBlockNumber,
  parseHeadMessage,
  replayLabelFor,
  selectReplay,
  shouldReplay,
  type HeartbeatState,
} from "@/lib/board-arena";
import type { Settlement } from "@/lib/board-model";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const MIN = 60_000;

function settlement(at: number, seed: string, amountUsd = 0.01): Settlement {
  return {
    tx: `0x${seed.repeat(64).slice(0, 64)}`,
    at,
    payee: `0x${seed.repeat(40).slice(0, 40)}`,
    payer: `0x${"9".repeat(40)}`,
    amountMinor: BigInt(Math.round(amountUsd * 1_000_000)),
    provenance: "unknown-agent",
  };
}

describe("a block height is parsed, never invented", () => {
  it("reads a JSON-RPC hex number", () => {
    expect(parseBlockNumber("0x40442e1")).toBe(67_388_129);
    expect(parseBlockNumber("0x0")).toBe(0);
  });

  it("accepts decimal strings and safe integers", () => {
    expect(parseBlockNumber("67388129")).toBe(67_388_129);
    expect(parseBlockNumber(67_388_129)).toBe(67_388_129);
  });

  it("rejects everything that is not a height", () => {
    expect(parseBlockNumber("0xzz")).toBeNull();
    expect(parseBlockNumber("")).toBeNull();
    expect(parseBlockNumber(-1)).toBeNull();
    expect(parseBlockNumber(1.5)).toBeNull();
    expect(parseBlockNumber(null)).toBeNull();
    expect(parseBlockNumber(undefined)).toBeNull();
    expect(parseBlockNumber({ number: 1 })).toBeNull();
  });
});

describe("newHeads frames are classified, not assumed", () => {
  it("extracts the block from a subscription notification", () => {
    const frame = JSON.stringify({
      jsonrpc: "2.0",
      method: "eth_subscription",
      params: { subscription: "0xabc", result: { number: "0x40442e1", hash: "0xdead" } },
    });
    expect(parseHeadMessage(frame)).toEqual({ kind: "head", block: 67_388_129 });
  });

  it("reads the subscription acknowledgement as subscribed, not as a block", () => {
    expect(parseHeadMessage(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xsub" }))).toEqual({ kind: "subscribed" });
  });

  it("turns an endpoint refusal into an error so the next endpoint is tried", () => {
    expect(parseHeadMessage(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "method not found" } }))).toEqual({
      kind: "error",
      message: "method not found",
    });
  });

  it("ignores malformed JSON, notifications without a number, and ordinary responses", () => {
    expect(parseHeadMessage("not json")).toEqual({ kind: "other" });
    expect(parseHeadMessage(JSON.stringify({ method: "eth_subscription", params: { result: {} } }))).toEqual({ kind: "other" });
    expect(parseHeadMessage(JSON.stringify({ id: 2, result: 5 }))).toEqual({ kind: "other" });
  });
});

describe("the heartbeat reducer only advances on a real head", () => {
  it("starts connecting with no height, so the page never prints 0 for an unknown block", () => {
    expect(INITIAL_HEARTBEAT.block).toBeNull();
    expect(INITIAL_HEARTBEAT.status).toBe("connecting");
  });

  it("a head sets the ws transport, the height, the count and the time", () => {
    const state = heartbeatReducer(INITIAL_HEARTBEAT, {
      type: "head",
      block: 100,
      at: NOW,
      endpoint: "wss://base-rpc.publicnode.com",
    });
    expect(state).toMatchObject({
      transport: "ws",
      status: "live",
      block: 100,
      heads: 1,
      updatedAt: NOW,
      endpoint: "wss://base-rpc.publicnode.com",
      reason: null,
    });
  });

  it("a second head counts, and retains the last height while reconnecting", () => {
    const first = heartbeatReducer(INITIAL_HEARTBEAT, { type: "head", block: 100, at: NOW, endpoint: "wss://a.test" });
    const second = heartbeatReducer(first, { type: "head", block: 101, at: NOW + 2_000, endpoint: "wss://a.test" });
    expect(second.heads).toBe(2);
    expect(second.block).toBe(101);
    const reconnecting = heartbeatReducer(second, { type: "connecting", endpoint: "wss://b.test" });
    expect(reconnecting.block).toBe(101);
    expect(reconnecting.status).toBe("connecting");
    expect(reconnecting.heads).toBe(2);
  });

  it("polling is marked as polling, so the note can say so", () => {
    const state = heartbeatReducer(INITIAL_HEARTBEAT, {
      type: "poll",
      block: 200,
      at: NOW,
      endpoint: "https://mainnet.base.org",
    });
    expect(state.transport).toBe("poll");
    expect(state.status).toBe("live");
    expect(state.block).toBe(200);
  });

  it("a failed read never advances the height", () => {
    const live = heartbeatReducer(INITIAL_HEARTBEAT, { type: "head", block: 100, at: NOW, endpoint: "wss://a.test" });
    const failed = heartbeatReducer(live, { type: "failed", reason: "network down" });
    expect(failed.block).toBe(100);
    expect(failed.status).toBe("failed");
    expect(failed.reason).toBe("network down");
  });
});

describe("the note names the mechanism that is actually running", () => {
  const live = (event: Parameters<typeof heartbeatReducer>[1]): HeartbeatState => heartbeatReducer(INITIAL_HEARTBEAT, event);

  it("names the WebSocket that worked", () => {
    const note = heartbeatNote(live({ type: "head", block: 1, at: NOW, endpoint: "wss://base-rpc.publicnode.com" }));
    expect(note).toContain("newHeads on base-rpc.publicnode.com");
    expect(note).toContain("1 head seen");
  });

  it("says plainly that it is polling eth_blockNumber every 2 s", () => {
    const note = heartbeatNote(live({ type: "poll", block: 1, at: NOW, endpoint: "https://mainnet.base.org" }));
    expect(note).toContain("every public WebSocket endpoint refused");
    expect(note).toContain("polling eth_blockNumber every 2 s");
    expect(note).toContain("a polled height is a real height, a timer is not");
  });

  it("never pretends a failed read advanced the number", () => {
    const note = heartbeatNote(live({ type: "failed", reason: "network down" }));
    expect(note).toContain("network down");
    expect(note).toContain("not advanced");
  });

  it("strips the scheme for the endpoint host", () => {
    expect(endpointHost("wss://base-rpc.publicnode.com")).toBe("base-rpc.publicnode.com");
    expect(endpointHost("https://mainnet.base.org/")).toBe("mainnet.base.org");
  });
});

describe("the ten-minute quiet rule", () => {
  it("does not replay at nine minutes and fifty-nine seconds", () => {
    expect(shouldReplay(NOW - REPLAY_QUIET_MS + 1_000, NOW)).toBe(false);
  });

  it("replays exactly at ten minutes and after", () => {
    expect(shouldReplay(NOW - REPLAY_QUIET_MS, NOW)).toBe(true);
    expect(shouldReplay(NOW - 11 * MIN, NOW)).toBe(true);
  });

  it("replays when there has never been a settlement, but never with a future clock", () => {
    expect(shouldReplay(null, NOW)).toBe(true);
    expect(shouldReplay(NOW + MIN, NOW)).toBe(false);
    expect(shouldReplay(Number.NaN, NOW)).toBe(false);
  });

  it("starts the clock from the newest real settlement", () => {
    expect(latestSettlementAt([{ at: NOW - 3 * MIN }, { at: NOW - MIN }, { at: NOW - 5 * MIN }])).toBe(NOW - MIN);
    expect(latestSettlementAt([])).toBeNull();
  });
});

describe("replay selects real past events and labels their date", () => {
  const yesterday = Date.parse("2026-12-06T14:03:00Z");
  const twoDaysAgo = Date.parse("2026-12-05T09:00:00Z");
  const today = Date.parse("2026-12-07T08:00:00Z");

  it("prefers the most recent completed UTC day", () => {
    const selection = selectReplay(
      [settlement(today, "a"), settlement(yesterday, "b"), settlement(yesterday + MIN, "c"), settlement(twoDaysAgo, "d")],
      NOW,
    );
    expect(selection?.date).toBe("2026-12-06");
    expect(selection?.events.map((event) => event.at)).toEqual([yesterday + MIN, yesterday]);
  });

  it("labels a replay with the date it actually happened on", () => {
    expect(replayLabelFor("2026-12-06")).toBe("REPLAY 2026-12-06");
  });

  it("caps the replay and drops future timestamps", () => {
    const events = Array.from({ length: 9 }, (_, index) => settlement(yesterday + index * MIN, String(index % 10)));
    const selection = selectReplay([...events, settlement(NOW + MIN, "f")], NOW, 3);
    expect(selection?.date).toBe("2026-12-06");
    expect(selection?.events).toHaveLength(3);
    expect(selection?.events.every((event) => event.at <= NOW)).toBe(true);
  });

  it("falls back to the oldest day it has rather than inventing a date", () => {
    const selection = selectReplay([settlement(today, "a"), settlement(today - MIN, "b")], NOW);
    expect(selection?.date).toBe("2026-12-07");
    expect(selection?.events).toHaveLength(2);
  });

  it("returns null when there is nothing real to replay", () => {
    expect(selectReplay([], NOW)).toBeNull();
    expect(selectReplay([settlement(NOW + MIN, "a")], NOW)).toBeNull();
  });
});

describe("the Arena is a second ledger, not a second market render path", () => {
  it("never imports the market derivation, the listings snapshot or a market component", () => {
    const imports = [
      new URL("../src/lib/board-arena.ts", import.meta.url),
      new URL("../src/components/board-site/BoardArena.tsx", import.meta.url),
    ]
      .flatMap((url) => readFileSync(url, "utf8").split("\n"))
      .filter((line) => line.startsWith("import "))
      .join("\n");
    // The Market tab's byte-identical requirement starts with the Arena not importing its render path at all.
    expect(imports).not.toMatch(/deriveMarket\b/);
    expect(imports).not.toMatch(/MarketSections\b/);
    expect(imports).not.toMatch(/@\/lib\/listings/);
  });
});

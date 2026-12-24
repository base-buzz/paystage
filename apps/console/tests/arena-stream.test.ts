/**
 * #734: the live endpoint's cursor and decode rules, against a fixture RPC (no network, no key).
 *
 * The two things a poll gets wrong are pinned here:
 *
 *  1. **the second call returns only what is new** — the cursor is `block:logIndex`, and an unchanged chain returns an
 *     empty list rather than the same transfers again;
 *  2. **a seller is named only when the payee is in the registry** — a Transfer carries addresses, not a seller, so an
 *     unmatched payee stays `null` and the page prints `unknown` with the reason.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "../src/app/arena/stream/route";
import {
  BASE_USDC,
  DEFAULT_BASE_RPC,
  TRANSFER_TOPIC,
  baseRpcUrl,
  decodeTransferLog,
  parseCursor,
  readArenaStream,
  resetArenaStreamCacheForTest,
  type RpcLog,
} from "../src/lib/arena-stream";

const SELLER_PAYEE = "0x1111111111111111111111111111111111111111";
const STRANGER = "0x3333333333333333333333333333333333333333";
const UNKNOWN_PAYEE = "0x9999999999999999999999999999999999999999";

function pad(address: string): string {
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
}

function transferLog(opts: {
  block: number;
  index: number;
  from?: string;
  to?: string;
  amount?: bigint;
  tx?: string;
}): RpcLog {
  const amount = opts.amount ?? 1_500_000n;
  return {
    address: BASE_USDC,
    topics: [TRANSFER_TOPIC, pad(opts.from ?? STRANGER), pad(opts.to ?? SELLER_PAYEE)],
    data: `0x${amount.toString(16).padStart(64, "0")}`,
    blockNumber: `0x${opts.block.toString(16)}`,
    logIndex: `0x${opts.index.toString(16)}`,
    transactionHash: opts.tx ?? `0x${opts.block.toString(16).padStart(4, "0")}${"a".repeat(60)}`,
  };
}

function jsonResponse(result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("the fixture RPC drives two successive polls", () => {
  let latestBlock: number;
  let logs: RpcLog[];
  let calls: string[];

  beforeEach(() => {
    process.env.PAYSTAGE_RPC_URL = "https://fixture.invalid/rpc";
    latestBlock = 100;
    logs = [transferLog({ block: 99, index: 3 }), transferLog({ block: 100, index: 0, amount: 2_000_000n })];
    calls = [];
    resetArenaStreamCacheForTest();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T00:00:00Z"));
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string; params?: unknown[] };
      const method = body.method ?? "";
      calls.push(method);
      if (method === "eth_blockNumber") return jsonResponse(`0x${latestBlock.toString(16)}`);
      if (method === "eth_getLogs") {
        const params = (body.params?.[0] ?? {}) as { fromBlock?: string };
        const from = Number.parseInt(params.fromBlock ?? "0x0", 16);
        return jsonResponse(logs.filter((log) => Number.parseInt(String(log.blockNumber), 16) >= from));
      }
      return jsonResponse(null);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete process.env.PAYSTAGE_RPC_URL;
    resetArenaStreamCacheForTest();
  });

  it("returns a cursor and only new items on the second call", async () => {
    const first = await GET(new Request("https://the402pump.fun/arena/stream"));
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const firstBody = await first.json();
    expect(firstBody.mode).toBe("live");
    expect(firstBody.block).toBe(100);
    expect(firstBody.cursor).toBe("100:0");
    expect(firstBody.settlements.map((s: { id: string }) => s.id)).toEqual(["100:0", "99:3"]);
    // The configured RPC URL may carry a provider key, so it is never echoed in the response.
    expect(JSON.stringify(firstBody)).not.toContain("fixture.invalid");

    // The chain advances by three blocks and one new USDC transfer lands.
    latestBlock = 103;
    logs = [...logs, transferLog({ block: 103, index: 2, amount: 7_250_000n })];
    vi.setSystemTime(new Date("2026-12-11T00:00:03Z"));

    const second = await GET(
      new Request(`https://the402pump.fun/arena/stream?since=${encodeURIComponent(firstBody.cursor)}`),
    );
    const secondBody = await second.json();
    expect(secondBody.block).toBe(103);
    expect(secondBody.settlements).toHaveLength(1);
    expect(secondBody.settlements[0]).toMatchObject({
      id: "103:2",
      amountAtomic: "7250000",
      amountUsdc: "7.25",
      block: 103,
    });
    expect(secondBody.cursor).toBe("103:2");
    expect(secondBody.cursor).not.toBe(firstBody.cursor);
    expect(secondBody.settlements.map((s: { id: string }) => s.id)).not.toContain("100:0");

    // A third poll at the same height returns nothing: an unchanged chain is not a change.
    const third = await GET(
      new Request(`https://the402pump.fun/arena/stream?since=${encodeURIComponent(secondBody.cursor)}`),
    );
    const thirdBody = await third.json();
    expect(thirdBody.block).toBe(103);
    expect(thirdBody.settlements).toEqual([]);
    expect(thirdBody.cursor).toBe("103:2");
  });

  it("caches the block height for two seconds instead of hammering eth_blockNumber", async () => {
    await readArenaStream({ now: Date.parse("2026-12-11T00:00:00Z") });
    await readArenaStream({ now: Date.parse("2026-12-11T00:00:01Z") });
    expect(calls.filter((method) => method === "eth_blockNumber")).toHaveLength(1);
    await readArenaStream({ now: Date.parse("2026-12-11T00:00:03Z") });
    expect(calls.filter((method) => method === "eth_blockNumber")).toHaveLength(2);
  });

  it("degrades with a 503 rather than hanging or claiming live when the RPC fails", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    const response = await GET(new Request("https://the402pump.fun/arena/stream"));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.mode).toBe("unavailable");
    expect(body.settlements).toEqual([]);
    expect(body.degrade).toContain("arena-capture.generated.json");
  });
});

describe("decoding and naming", () => {
  it("decodes payer, payee, atomic amount, transaction and block", () => {
    const decoded = decodeTransferLog(transferLog({ block: 42, index: 7, amount: 1234n }));
    expect(decoded).toMatchObject({
      id: "42:7",
      payer: STRANGER,
      payee: SELLER_PAYEE,
      amountAtomic: "1234",
      amountUsdc: "0.001234",
      block: 42,
      logIndex: 7,
    });
  });

  it("drops a malformed or non-Transfer log instead of guessing", () => {
    expect(decodeTransferLog({ ...transferLog({ block: 1, index: 0 }), topics: [TRANSFER_TOPIC] })).toBeNull();
    expect(decodeTransferLog({ ...transferLog({ block: 1, index: 0 }), data: "0x01" })).toBeNull();
    expect(decodeTransferLog({ ...transferLog({ block: 1, index: 0 }), topics: [`0x${"f".repeat(64)}`, pad(STRANGER), pad(SELLER_PAYEE)] })).toBeNull();
  });

  it("names a seller only when the payee is in the registry, and labels from the payer", async () => {
    const registry = {
      hostByPayee: new Map([[SELLER_PAYEE, "seller.example"]]),
      controlled: new Map([[SELLER_PAYEE, new Set([SELLER_PAYEE])]]),
    };
    const fixture = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (body.method === "eth_blockNumber") return jsonResponse("0x64");
      return jsonResponse([
        transferLog({ block: 100, index: 0, to: SELLER_PAYEE, from: STRANGER }),
        transferLog({ block: 100, index: 1, to: SELLER_PAYEE, from: SELLER_PAYEE }),
        transferLog({ block: 100, index: 2, to: UNKNOWN_PAYEE, from: STRANGER }),
      ]);
    };
    const read = await readArenaStream({
      registry,
      fetchImpl: fixture as typeof fetch,
      now: Date.parse("2026-12-11T00:00:00Z"),
    });
    if (!read.ok) throw new Error("fixture read failed");
    const byId = new Map(read.settlements.map((s) => [s.id, s]));

    expect(byId.get("100:0")).toMatchObject({
      seller: "seller.example",
      sellerUrl: "https://seller.example",
      provenance: "external",
    });
    expect(byId.get("100:1")?.provenance).toBe("self-funded");
    expect(byId.get("100:2")).toMatchObject({ seller: null, sellerUrl: null });
  });
});

describe("the RPC URL comes from the environment, with a keyless public default", () => {
  it("reads PAYSTAGE_RPC_URL when set and the public Base endpoint otherwise", () => {
    expect(baseRpcUrl({})).toBe(DEFAULT_BASE_RPC);
    expect(baseRpcUrl({ PAYSTAGE_RPC_URL: "  https://keyed.example/rpc  " })).toBe("https://keyed.example/rpc");
    expect(DEFAULT_BASE_RPC.startsWith("https://")).toBe(true);
  });
});

describe("cursors are readable and forgiving", () => {
  it("parses the cursors it makes", () => {
    expect(parseCursor("8123456:3")).toEqual({ block: 8123456, index: 3 });
    expect(parseCursor("8123456:-1")).toEqual({ block: 8123456, index: -1 });
  });

  it("rejects a stale or malformed cursor rather than scanning forever", () => {
    expect(parseCursor("not-a-cursor")).toBeNull();
    expect(parseCursor("-1:0")).toBeNull();
    expect(parseCursor(null)).toBeNull();
  });
});

describe("the Alchemy rate-limit guards (gb 2026-12-19)", () => {
  it("shares one read for polls of the same (rpcUrl, since) within 3s", async () => {
    resetArenaStreamCacheForTest();
    const methods: string[] = [];
    const fixture = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      methods.push(body.method ?? "");
      if (body.method === "eth_blockNumber") return jsonResponse("0x64");
      return jsonResponse([]);
    };
    const now = Date.parse("2026-12-11T00:00:00Z");
    const a = await readArenaStream({ fetchImpl: fixture as typeof fetch, now, rpcUrl: "https://configured.invalid/rpc" });
    const b = await readArenaStream({ fetchImpl: fixture as typeof fetch, now: now + 1_000, rpcUrl: "https://configured.invalid/rpc" });
    expect(a.ok && b.ok).toBe(true);
    expect(methods.filter((m) => m === "eth_getLogs")).toHaveLength(1);
  });

  it("falls back once to the public RPC when the configured URL answers 429", async () => {
    resetArenaStreamCacheForTest();
    const urls: string[] = [];
    const fixture = async (url: string, init?: RequestInit) => {
      urls.push(url);
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (url.includes("configured.invalid")) return new Response("rate limited", { status: 429 });
      if (body.method === "eth_blockNumber") return jsonResponse("0x64");
      return jsonResponse([]);
    };
    const read = await readArenaStream({ fetchImpl: fixture as typeof fetch, now: Date.parse("2026-12-11T00:00:00Z"), rpcUrl: "https://configured.invalid/rpc" });
    expect(read.ok).toBe(true);
    expect(urls).toContain("https://base-rpc.publicnode.com");
  });
});

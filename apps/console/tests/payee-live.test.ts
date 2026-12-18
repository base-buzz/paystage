import { beforeEach, describe, expect, it } from "vitest";

import {
  LIVE_CACHE_TTL_MS,
  LIVE_RATE_LIMIT_MAX,
  LIVE_RATE_LIMIT_WINDOW_MS,
  readPayeeLiveLookup,
  resetPayeeLiveLookupState,
} from "@/lib/payee-live";
import { TRANSFER_TOPIC, USDC_ADDRESS } from "@/lib/settlements-feed";

/**
 * #1074 — the three properties that keep a per-payee live read from becoming an amplifier:
 * a timeout, a cache and a rate limit. Each is exercised below against a fake transport, so the test is
 * about the bound rather than about Base being reachable.
 */
const PAYEE = "0x1111111111111111111111111111111111111111";
const OTHER_PAYEE = "0x2222222222222222222222222222222222222222";
const THIRD_PAYEE = "0x3333333333333333333333333333333333333333";
const PAYER = "0x4444444444444444444444444444444444444444";
const HEAD = 0x1000;
const TX = `0x${"ab".repeat(32)}`;

function topic(address: string): string {
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
}

const LOG = {
  address: USDC_ADDRESS,
  topics: [TRANSFER_TOPIC, topic(PAYER), topic(PAYEE)],
  data: `0x${(2_000_000).toString(16).padStart(64, "0")}`,
  blockNumber: "0xf00",
  transactionHash: TX,
  logIndex: "0x0",
};

function jsonResponse(result: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ jsonrpc: "2.0", id: 1, result }),
  } as unknown as Response;
}

interface FakeTransport {
  fetchImpl: typeof fetch;
  calls: { method: string; params: unknown[] }[];
}

function successTransport(logs: unknown[] = [LOG]): FakeTransport {
  const calls: { method: string; params: unknown[] }[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
    calls.push({ method: body.method, params: body.params });
    if (body.method === "eth_blockNumber") return jsonResponse(`0x${HEAD.toString(16)}`);
    if (body.method === "eth_getLogs") return jsonResponse(logs);
    return jsonResponse(null);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

beforeEach(() => {
  resetPayeeLiveLookupState();
});

describe("#1074 the live lookup is bounded", () => {
  it("returns the transfers in a stated block window and decodes the amount", async () => {
    const transport = successTransport();
    const result = await readPayeeLiveLookup(PAYEE, { fetchImpl: transport.fetchImpl, now: () => 1_000_000 });
    expect(result.status).toBe("live");
    expect(result.transfers).toHaveLength(1);
    expect(result.transfers![0].amountUsd).toBeCloseTo(2, 6);
    expect(result.window).toEqual({ fromBlock: HEAD - 2_000 + 1, toBlock: HEAD, blocks: 2_000, approxSeconds: 400 });
    expect(result.endpoint).toBeTruthy();
    expect(result.cached).toBe(false);
    // One head read and one filtered log read; never one call per address.
    expect(transport.calls.map((call) => call.method)).toEqual(["eth_blockNumber", "eth_getLogs"]);
    const filter = transport.calls[1].params[0] as { topics: string[]; address: string };
    expect(filter.address).toBe(USDC_ADDRESS);
    expect(filter.topics[2]).toBe(topic(PAYEE));
  });

  it("answers twice from one pair of RPC calls: the cache is proven", async () => {
    const transport = successTransport();
    let now = 1_000_000;
    const first = await readPayeeLiveLookup(PAYEE, { fetchImpl: transport.fetchImpl, now: () => now });
    expect(first.cached).toBe(false);
    expect(transport.calls).toHaveLength(2);

    now += LIVE_CACHE_TTL_MS - 1;
    const second = await readPayeeLiveLookup(PAYEE, { fetchImpl: transport.fetchImpl, now: () => now });
    expect(second.cached).toBe(true);
    expect(second.status).toBe("live");
    expect(transport.calls).toHaveLength(2);

    now += LIVE_CACHE_TTL_MS + 1;
    const third = await readPayeeLiveLookup(PAYEE, { fetchImpl: transport.fetchImpl, now: () => now });
    expect(third.cached).toBe(false);
    expect(transport.calls).toHaveLength(4);
  });

  it("fails the fourth miss when the rate limit is three, and makes no RPC call", async () => {
    const transport = successTransport();
    let now = 2_000_000;
    for (const address of [PAYEE, OTHER_PAYEE, THIRD_PAYEE]) {
      const result = await readPayeeLiveLookup(address, { fetchImpl: transport.fetchImpl, now: () => now, rateLimitMax: 3 });
      expect(result.status).toBe("live");
      now += 1;
    }
    expect(transport.calls).toHaveLength(6);
    const limited = await readPayeeLiveLookup(`0x${"9".repeat(40)}`, {
      fetchImpl: transport.fetchImpl,
      now: () => now,
      rateLimitMax: 3,
    });
    expect(limited.status).toBe("failed");
    expect(limited.rateLimited).toBe(true);
    expect(limited.transfers).toBeNull();
    expect(limited.reason).toContain("rate limited");
    expect(transport.calls).toHaveLength(6);
    expect(LIVE_RATE_LIMIT_MAX).toBeGreaterThanOrEqual(1);
    expect(LIVE_RATE_LIMIT_WINDOW_MS).toBeGreaterThan(0);
  });

  it("times out and reads as failed, never as an empty window", async () => {
    const never = (() => new Promise<Response>(() => undefined)) as unknown as typeof fetch;
    const result = await readPayeeLiveLookup(PAYEE, { fetchImpl: never, timeoutMs: 20, now: () => 3_000_000 });
    expect(result.status).toBe("failed");
    expect(result.reason).toContain("timed out after 20 ms");
    expect(result.transfers).toBeNull();
    expect(result.window).toBeNull();
  });

  it("reads a transport failure as failed, not as zero", async () => {
    const failing = (async () => {
      throw new Error("connection refused");
    }) as unknown as typeof fetch;
    const result = await readPayeeLiveLookup(PAYEE, { fetchImpl: failing, now: () => 4_000_000 });
    expect(result.status).toBe("failed");
    expect(result.transfers).toBeNull();
    expect(result.reason).toContain("the live lookup failed");
  });

  it("reads an empty live window as live with no transfers, distinct from a failure", async () => {
    const transport = successTransport([]);
    const result = await readPayeeLiveLookup(PAYEE, { fetchImpl: transport.fetchImpl, now: () => 5_000_000 });
    expect(result.status).toBe("live");
    expect(result.transfers).toEqual([]);
    expect(result.totalInWindow).toBe(0);
    expect(result.reason).toContain("no USDC transfer");
  });

  it("refuses a non-EVM address before touching the network", async () => {
    const transport = successTransport();
    const result = await readPayeeLiveLookup("not-an-address", { fetchImpl: transport.fetchImpl });
    expect(result.status).toBe("failed");
    expect(result.transfers).toBeNull();
    expect(transport.calls).toHaveLength(0);
  });
});

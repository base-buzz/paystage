import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import {
  DENY_LIST_RATE_LIMIT,
  resetDenyListRateLimit,
} from "../src/deny-list.js";

/**
 * #1161: `GET /v1/deny-list` is the free, keyless JSON form of the public /lists page.
 *
 * The app is built with the payment gate ON so this proves the route answers without a key or
 * payment signature, and the limiter is exercised against its stated window.
 */
const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

const mockFacilitatorClient = () => ({
  getSupported: vi.fn().mockResolvedValue({
    kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
  }),
  verify: vi.fn(),
  settle: vi.fn(),
});

const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient() as never });

describe("GET /v1/deny-list", () => {
  beforeEach(() => resetDenyListRateLimit());

  it("answers 200 JSON with no key and no payment", async () => {
    const res = await app.request("/v1/deny-list", {
      headers: { "cf-connecting-ip": "203.0.113.10" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/application\/json/i);
    expect(res.headers.get("cache-control") ?? "").toContain("max-age=300");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const body = (await res.json()) as {
      entries: Array<{
        address: string;
        list: string;
        source: string | null;
        retrievedAt: string | null;
        lastChangedAt: string | null;
      }>;
      generatedAt: string;
      rateLimit: { limit: number; windowSeconds: number; scope: string };
    };
    expect(Array.isArray(body.entries)).toBe(true);
    expect(body.entries.length).toBeGreaterThan(0);
    expect(body.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.rateLimit).toMatchObject({
      limit: DENY_LIST_RATE_LIMIT.limit,
      windowSeconds: DENY_LIST_RATE_LIMIT.windowSeconds,
    });
    const lists = new Set(["ofac", "drainers", "nonReceivable", "circleBlacklist"]);
    for (const entry of body.entries) {
      expect(entry.address).toMatch(/^0x[0-9a-f]{40}$/);
      expect(lists.has(entry.list)).toBe(true);
      expect(entry.source === null || typeof entry.source === "string").toBe(true);
      expect(entry.retrievedAt === null || typeof entry.retrievedAt === "string").toBe(true);
      expect(entry.lastChangedAt === null || typeof entry.lastChangedAt === "string").toBe(true);
    }
  });

  it("states its rate limit in headers and enforces it with a retry-after", async () => {
    const headers = { "cf-connecting-ip": "203.0.113.11" };
    const first = await app.request("/v1/deny-list", { headers });
    expect(first.headers.get("x-ratelimit-limit")).toBe(String(DENY_LIST_RATE_LIMIT.limit));
    expect(first.headers.get("x-ratelimit-window")).toBe(String(DENY_LIST_RATE_LIMIT.windowSeconds));
    expect(first.headers.get("ratelimit-policy")).toBe(
      `${DENY_LIST_RATE_LIMIT.limit};w=${DENY_LIST_RATE_LIMIT.windowSeconds}`,
    );
    expect(Number(first.headers.get("x-ratelimit-remaining"))).toBe(DENY_LIST_RATE_LIMIT.limit - 1);

    for (let i = 1; i < DENY_LIST_RATE_LIMIT.limit; i += 1) {
      const res = await app.request("/v1/deny-list", { headers });
      expect(res.status).toBe(200);
    }
    const limited = await app.request("/v1/deny-list", { headers });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(limited.headers.get("x-ratelimit-remaining")).toBe("0");
    const body = (await limited.json()) as { error: string; limit: number; windowSeconds: number; retryAfterSeconds: number };
    expect(body.error).toBe("rate_limited");
    expect(body.limit).toBe(DENY_LIST_RATE_LIMIT.limit);
    expect(body.windowSeconds).toBe(DENY_LIST_RATE_LIMIT.windowSeconds);
    expect(body.retryAfterSeconds).toBeGreaterThan(0);

    // Another caller still has the full allowance.
    const other = await app.request("/v1/deny-list", { headers: { "cf-connecting-ip": "198.51.100.20" } });
    expect(other.status).toBe(200);
  });
});

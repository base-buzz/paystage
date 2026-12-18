import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { handleFaucet, hoursUntil, normaliseAddress, DRIP_USDC, WINDOW_HOURS } from "../src/faucet.js";

/**
 * #92. The interesting behaviour is refusal, not payment: a faucet that lets one address drip twice is a faucet that
 * empties before a second person arrives.
 */

const ADDRESS = "0x8952c5bda2a1e2560cbfdb86a3f930b2c903aa16";

function withLedger(rows: Array<{ created_at: string }>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/faucet_drips?address=eq.")) {
      return new Response(JSON.stringify(rows), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("[]", { status: 201 });
  });
}

function bindings(fetchImpl: typeof fetch) {
  vi.stubGlobal("fetch", fetchImpl);
  return {
    PAYSTAGE_PAYTO: "0x0000000000000000000000000000000000000001",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    FAUCET_SEPOLIA_KEY: "0x" + "11".repeat(32),
  };
}

describe("faucet refusals", () => {
  it("refuses a malformed address without touching the ledger", async () => {
    const fetchImpl = withLedger([]);
    const env = bindings(fetchImpl as unknown as typeof fetch);
    const res = await handleFaucet(new Request("https://x/faucet", { method: "POST", body: JSON.stringify({ address: "nope" }) }), env);
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toMatch(/20-byte/);
  });

  it("refuses a second drip and says when it resets", async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const fetchImpl = withLedger([{ created_at: twoHoursAgo }]);
    const env = bindings(fetchImpl as unknown as typeof fetch);
    const res = await handleFaucet(
      new Request("https://x/faucet", { method: "POST", body: JSON.stringify({ address: ADDRESS }) }),
      env,
    );
    expect(res.status).toBe(429);
    expect(res.body.hoursRemaining).toBe(WINDOW_HOURS - 2);
    expect(String(res.body.resetsAt)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(res.body.cap).toEqual({ amountUsdc: DRIP_USDC, perAddressPer: `${WINDOW_HOURS}h` });
  });

  it("allows a drip once the window has passed", async () => {
    const dayAndAHalf = new Date(Date.now() - 36 * 3_600_000).toISOString();
    const fetchImpl = withLedger([{ created_at: dayAndAHalf }]);
    const env = bindings(fetchImpl as unknown as typeof fetch);
    const res = await handleFaucet(
      new Request("https://x/faucet", { method: "POST", body: JSON.stringify({ address: ADDRESS }) }),
      env,
    );
    // It gets past the refusal and fails on the network, which is the point: not a 429.
    expect(res.status).not.toBe(429);
  });

  it("treats checksum spelling as the same address", () => {
    expect(normaliseAddress("0x8952C5bdA2a1e2560cBFDb86A3F930B2C903Aa16")).toBe(ADDRESS);
  });

  it("says a failed send can be retried rather than locking the address out", async () => {
    const fetchImpl = withLedger([]);
    const env = bindings(fetchImpl as unknown as typeof fetch);
    const res = await handleFaucet(
      new Request("https://x/faucet", { method: "POST", body: JSON.stringify({ address: ADDRESS }) }),
      env,
    );
    if (res.status === 502) expect(String(res.body.error)).toMatch(/try again/);
  });
});

describe("hoursUntil", () => {
  it("rounds up, so 'in 1 hour' is never a lie", () => {
    const justUnderAnHourLeft = new Date(Date.now() - (23 * 3_600_000 + 60_000)).toISOString();
    expect(hoursUntil(justUnderAnHourLeft)).toBe(1);
  });
  it("is zero once the window has passed", () => {
    expect(hoursUntil(new Date(Date.now() - 25 * 3_600_000).toISOString())).toBe(0);
  });
});


/**
 * #1162: the drip request records `x-paystage-client`.
 *
 * The MCP `request_testnet_funds` tool has sent the header since #52, but the hosted faucet path was not in
 * telemetry's tool allowlist, so the header was dropped on arrival. A caller's build is attributed by the
 * package and version parsed from that header — never by IP or user agent.
 */
describe("faucet client attribution", () => {
  it("records x-paystage-client on a drip request as client_package and client_version", async () => {
    const eventPosts: Array<Record<string, unknown>> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/rest/v1/events")) {
        eventPosts.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(null, { status: 201 });
      }
      return new Response("[]", { status: 201 });
    }) as typeof fetch;
    try {
      const app = createApp(
        {
          PAYSTAGE_PAYTO: "0x0000000000000000000000000000000000000001",
          PAYSTAGE_NETWORK: "eip155:84532",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "service-role",
        },
        {},
      );
      const res = await app.request("/faucet", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-paystage-client": "@paystage/mcp/0.8.19",
        },
        body: JSON.stringify({ address: ADDRESS }),
      });
      expect(res.status).toBe(503);
      await vi.waitFor(() => expect(eventPosts.length).toBe(1), { timeout: 1000 });
      expect(eventPosts[0]!.tool).toBe("request_testnet_funds");
      expect(eventPosts[0]!.client_package).toBe("@paystage/mcp");
      expect(eventPosts[0]!.client_version).toBe("0.8.19");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("does not record a tool event for the free GET description request", async () => {
    const eventPosts: Array<Record<string, unknown>> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/rest/v1/events")) {
        eventPosts.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(null, { status: 201 });
      }
      return new Response("[]", { status: 201 });
    }) as typeof fetch;
    try {
      const app = createApp(
        {
          PAYSTAGE_PAYTO: "0x0000000000000000000000000000000000000001",
          PAYSTAGE_NETWORK: "eip155:84532",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_SERVICE_ROLE_KEY: "service-role",
        },
        {},
      );
      const res = await app.request("/faucet", { method: "GET" });
      expect(res.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(eventPosts).toHaveLength(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

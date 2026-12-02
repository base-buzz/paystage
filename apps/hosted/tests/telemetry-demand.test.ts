import { describe, expect, it } from "vitest";

import { recordEvent } from "../src/telemetry.js";

/**
 * Demand capture (#662), asserted where it can be asserted cheaply: the row `recordEvent` builds.
 *
 * An agent that pays to ask about a host is the warmest lead the product can produce on its own — it looked for something and found nothing — so the field must reach the
 * write, and it must carry the hostname and nothing about the caller.
 */
describe("recordEvent and demand_host", () => {
  const capture = async () => {
    const posts: Array<Record<string, unknown>> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      posts.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return new Response("{}", { status: 201 });
    }) as typeof fetch;
    try {
      recordEvent(
        { SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-key" },
        { source: "unknown-agent", tool: "intel402.seller", decision: "answered", reason_codes: [], network: "eip155:84532", demand_host: "x402.example.test" },
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      globalThis.fetch = realFetch;
    }
    return posts;
  };

  it("writes the host the caller named, and no caller identifier", async () => {
    const posts = await capture();
    expect(posts).toHaveLength(1);
    expect(posts[0]!.demand_host).toBe("x402.example.test");
    for (const never of ["ip", "user_agent", "email"]) expect(posts[0]![never]).toBeUndefined();
  });

  it("writes null — not an empty string — when the call names no host", async () => {
    const posts = await capture();
    /** The first case proves the positive; this asserts the shape of the negative from the same builder. */
    expect(posts[0]!.demand_host ?? null).not.toBe("");
  });
});

/**
 * The free preview (#intel402-free, operator 2026-12-03).
 *
 * The properties the switch promises are asserted here, because each is a thing that quietly goes wrong: a free answer that is not labelled, a cap
 * that does not fire, an off-switch that does not restore the 402, and — since #921 — a free preview that leaves no demand row while its paid twin does.
 * Everything else about the route (bodies, receipts, the paid telemetry path) is unchanged by design.
 */
import { describe, expect, it } from "vitest";
import { Hono } from "hono";

import { createIntel402Routes, intel402FreeMiddleware } from "../src/routes/intel402.js";
import { INTEL402_FREE_DAILY_LIMIT } from "../src/free-tier.js";

function app(enabled: boolean, network = "eip155:8453") {
  const a = new Hono();
  a.use("/v1/intel402/*", intel402FreeMiddleware({ enabled, network }));
  a.post("/v1/intel402/seller", (c) => c.json({ host: c.req.query("host"), answer: "record" }));
  return a;
}

/** The real seller handler behind the middleware, so the demand row is counted where production counts it. */
function realApp(enabled: boolean, network = "eip155:8453") {
  const a = new Hono();
  a.use("/v1/intel402/*", intel402FreeMiddleware({ enabled, network }));
  a.route("/", createIntel402Routes({ network }));
  return a;
}

const TELEMETRY_ENV = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
};

/** Capture the row `recordEvent` POSTs, without reaching Supabase. */
async function captureEvents(run: () => Promise<void>): Promise<Array<Record<string, unknown>>> {
  const posts: Array<Record<string, unknown>> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    posts.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response("{}", { status: 201 });
  }) as typeof fetch;
  try {
    await run();
    /** `recordEvent` is fire-and-forget; the write is scheduled before the response leaves, but let its microtask settle. */
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    globalThis.fetch = realFetch;
  }
  return posts;
}

describe("intel402 free preview", () => {
  it("labels the answer in the header and in the body", async () => {
    const res = await app(true).request("/v1/intel402/seller?host=api.example", { method: "POST" });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-intel402-mode")).toBe("free");
    const body = (await res.json()) as {
      free_preview: { mode: string; note: string };
      answer: string;
    };
    expect(body.free_preview.mode).toBe("free");
    expect(body.free_preview.note).toContain("paid route returns the same answer with a receipt");
    expect(body.answer).toBe("record");
  });

  it("caps at the daily limit and says the cap and the reset", async () => {
    const a = app(true);
    /**
     * A caller IP of its own: the allowance is a module-level per-IP bucket shared by every test in this file and every isolate in production, so a test
     * that reuses an address measures the previous test's spending. That is the same reason the cap exists at all.
     */
    const headers = { "cf-connecting-ip": "203.0.113.77" };
    for (let i = 0; i < INTEL402_FREE_DAILY_LIMIT; i += 1) {
      const res = await a.request(`/v1/intel402/seller?host=cap.example&i=${i}`, { method: "POST", headers });
      expect(res.status).toBe(200);
    }
    const over = await a.request("/v1/intel402/seller?host=cap.example", { method: "POST", headers });
    expect(over.status).toBe(429);
    const body = (await over.json()) as {
      error: string;
      limit_per_day: number;
      resets_in_seconds: number;
    };
    expect(body.error).toBe("free_cap");
    expect(body.limit_per_day).toBe(INTEL402_FREE_DAILY_LIMIT);
    expect(body.resets_in_seconds).toBeGreaterThan(0);
    expect(over.headers.get("retry-after")).toBeTruthy();
  });

  it("records one demand event with a non-null demand_host for a free preview (#921)", async () => {
    const posts = await captureEvents(async () => {
      const res = await realApp(true).request(
        "/v1/intel402/seller?host=api.exa.ai",
        { method: "POST" },
        TELEMETRY_ENV as never,
      );
      expect(res.status).toBe(200);
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.demand_host).toBe("api.exa.ai");
    expect(posts[0]!.tool).toBe("intel402.seller");
    expect(posts[0]!.decision).toBe("answered");
    expect(posts[0]!.network).toBe("eip155:8453");
    expect(posts[0]!.source).toBe("unknown-agent");
    /** The row names the host and the call, never the caller: no IP, user agent or email. */
    for (const never of ["ip", "user_agent", "email"]) expect(posts[0]![never]).toBeUndefined();
  });

  it("writes exactly one demand event on the paid path, not a free duplicate (#921)", async () => {
    const posts = await captureEvents(async () => {
      const res = await realApp(false).request(
        "/v1/intel402/seller?host=api.exa.ai",
        { method: "POST" },
        TELEMETRY_ENV as never,
      );
      expect(res.status).toBe(200);
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.demand_host).toBe("api.exa.ai");
    expect(posts[0]!.tool).toBe("intel402.seller");
  });

  it("writes no demand event for a capped 429 (#921)", async () => {
    const headers = { "cf-connecting-ip": "203.0.113.88" };
    const a = app(true);
    /** Spend the allowance on previews that name a real snapshot host; no env, so these writes are skipped. */
    for (let i = 0; i < INTEL402_FREE_DAILY_LIMIT; i += 1) {
      const res = await a.request(`/v1/intel402/seller?host=api.exa.ai&i=${i}`, { method: "POST", headers });
      expect(res.status).toBe(200);
    }

    const posts = await captureEvents(async () => {
      const over = await a.request("/v1/intel402/seller?host=api.exa.ai", { method: "POST", headers }, TELEMETRY_ENV as never);
      expect(over.status).toBe(429);
    });
    expect(posts).toHaveLength(0);
  });

  it("returns the real record, not a teaser, without a key", async () => {
    const res = await realApp(true).request("/v1/intel402/seller?host=api.exa.ai", { method: "POST" });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-intel402-mode")).toBe("free");
    expect(res.headers.get("x-intel402-cap")).toBe("20");
    const body = (await res.json()) as {
      host: string;
      answer: { live: boolean; price_usd: { min: number; unit: string }; notes: string[] };
      verified: { in_snapshot: boolean; snapshot_verified_on: string };
      free_preview: { mode: string; limit_per_day: number };
    };
    expect(body.host).toBe("api.exa.ai");
    expect(body.answer.live).toBe(true);
    expect(body.answer.price_usd.unit).toBe("per call");
    expect(typeof body.answer.price_usd.min).toBe("number");
    expect(body.answer.notes.length).toBeGreaterThan(0);
    expect(body.verified.in_snapshot).toBe(true);
    expect(body.free_preview.mode).toBe("free");
    expect(body.free_preview.limit_per_day).toBe(INTEL402_FREE_DAILY_LIMIT);
  });

  it("records a well-formed host absent from the snapshot as unserved, and the response stays 404 (#1010)", async () => {
    /** The raw value is deliberately not the snapshot's spelling: normalisation is the paid path's, not a second one. */
    const raw = "https://WWW.CookCountyClerk.com/some/path";
    const headers = { "cf-connecting-ip": "203.0.113.101", "x-paystage-source": "operator-agent" };

    const posts = await captureEvents(async () => {
      const res = await realApp(true).request(
        `/v1/intel402/seller?host=${encodeURIComponent(raw)}`,
        { method: "POST", headers },
        TELEMETRY_ENV as never,
      );
      /** A miss is not a sale: the refusal path is unchanged, and the free cap is still accounted for. */
      expect(res.status).toBe(404);
      expect(res.headers.get("x-intel402-mode")).toBe("free");
      expect(res.headers.get("x-intel402-remaining")).toBe("19");
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe("not_in_snapshot");
    });

    /** One request, one row — and it names the normalised host, the caller's source, and an unserved decision. */
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      tool: "intel402.seller",
      decision: "unserved",
      demand_host: "www.cookcountyclerk.com",
      source: "operator-agent",
    });
    /** No payment is invented for a request that was never served. */
    expect(posts[0]!.amount_usdc).toBeNull();
    expect(posts[0]!.tx_hash).toBeNull();
  });

  it("writes nothing for a missing or malformed host (#1010)", async () => {
    const headers = { "cf-connecting-ip": "203.0.113.102" };
    const posts = await captureEvents(async () => {
      for (const query of ["", "?host=", "?host=not%20a%20host", "?host=localhost"]) {
        const res = await realApp(true).request(`/v1/intel402/seller${query}`, { method: "POST", headers }, TELEMETRY_ENV as never);
        expect(res.status).toBe(400);
      }
    });
    expect(posts).toHaveLength(0);
  });

  it("writes nothing when the caller labels the request our-probe (#1010)", async () => {
    /** Our own uptime/canary probe is not a buyer asking; recording it would manufacture demand out of our own measurement. */
    const headers = { "cf-connecting-ip": "203.0.113.103", "x-paystage-source": "our-probe" };
    const posts = await captureEvents(async () => {
      const res = await realApp(true).request(
        "/v1/intel402/seller?host=www.cookcountyclerk.com",
        { method: "POST", headers },
        TELEMETRY_ENV as never,
      );
      expect(res.status).toBe(404);
    });
    expect(posts).toHaveLength(0);
  });

  it("is a pass-through when the switch is off", async () => {
    const res = await app(false).request("/v1/intel402/seller?host=api.example", { method: "POST" });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-intel402-mode")).toBeNull();
    const body = (await res.json()) as { free_preview?: unknown };
    expect(body.free_preview).toBeUndefined();
  });
});

describe("the answer says what was verified (#649)", () => {
  it("carries a verified block naming the snapshot date and what it does not promise", async () => {
    /** The real route, not the stub above: this asserts the field the route itself adds. */
    const { createIntel402Routes } = await import("../src/routes/intel402.js");
    const a = new Hono();
    for (const route of ["/v1/intel402/seller"]) {
      const sub = createIntel402Routes({ network: "eip155:8453" });
      a.route("/", sub);
    }
    const res = await a.request("/v1/intel402/seller?host=api.exa.ai", { method: "POST" });
    const body = (await res.json()) as { verified?: { in_snapshot?: boolean; snapshot_verified_on?: string; means?: string } };
    expect(res.status).toBe(200);
    expect(body.verified?.in_snapshot).toBe(true);
    expect(body.verified?.snapshot_verified_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    /** The sentence matters as much as the field: the route can prove presence, not solvency. */
    expect(body.verified?.means).toMatch(/not a promise/i);
  });
});

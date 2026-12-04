/**
 * The free preview (#intel402-free, operator 2026-12-03).
 *
 * The three properties the switch promises are the three asserted here, because each is a thing that quietly goes wrong: a free answer that is not
 * labelled, a cap that does not fire, and an off-switch that does not restore the 402. Everything else about the route — bodies, receipts, telemetry —
 * is unchanged by design, so it is not re-tested here.
 */
import { describe, expect, it } from "vitest";
import { Hono } from "hono";

import { intel402FreeMiddleware } from "../src/routes/intel402.js";
import { INTEL402_FREE_DAILY_LIMIT } from "../src/free-tier.js";

function app(enabled: boolean) {
  const a = new Hono();
  a.use("/v1/intel402/*", intel402FreeMiddleware({ enabled }));
  a.post("/v1/intel402/seller", (c) => c.json({ host: c.req.query("host"), answer: "record" }));
  return a;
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

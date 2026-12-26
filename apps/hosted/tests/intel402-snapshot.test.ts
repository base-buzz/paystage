import { describe, expect, it } from "vitest";
import { Hono } from "hono";

import { createIntel402Routes } from "../src/routes/intel402.js";
import { SNAPSHOT } from "../src/intel402-catalogue.js";

/**
 * #1292 — the seller snapshot is rebuilt from the current census (5,705 host listings) joined to the
 * tools atlas (2,350 origins, 399,638 routes) and the checked-sellers probe (30 hosts).
 *
 * The checks here are the row's done-when, read from the route a buyer actually calls:
 *   - a host in the current census returns a certificate;
 *   - x402helper.xyz returns its route count (36,105 at 2026-11-29) and price band;
 *   - the snapshot date is in the response;
 *   - `not_in_snapshot` is reserved for a host absent from the current census;
 *   - an unprobed census host is never answered as `live` (no liveness claim for a host we did not call).
 */

function app(): Hono {
  const instance = new Hono();
  instance.route("/", createIntel402Routes({ network: "eip155:8453" }));
  return instance;
}

async function seller(host: string) {
  const res = await app().request(`/v1/intel402/seller?host=${encodeURIComponent(host)}`, { method: "POST" });
  return { res, body: (await res.json()) as Record<string, any> };
}

describe("#1292 intel402 seller snapshot", () => {
  it("answers x402helper.xyz with its route count, price band, top routes and snapshot date", async () => {
    const { res, body } = await seller("x402helper.xyz");
    expect(res.status).toBe(200);
    expect(body.host).toBe("x402helper.xyz");

    // The done-when's named host: 36,105 routes at 2026-11-29 and a price band.
    expect(body.answer.route_count).toBe(36105);
    expect(body.answer.route_count_as_of).toBe("2026-11-29");
    expect(body.answer.price_band).toMatchObject({ min: 0.0005, currency: "USD", unit: "per call" });
    expect(body.answer.price_band.p50).toBeGreaterThan(0);
    expect(body.answer.price_band.max).toBeLessThanOrEqual(body.answer.price_band.p50 * 100);
    expect(Array.isArray(body.answer.top_routes)).toBe(true);
    expect(body.answer.top_routes.length).toBeGreaterThan(0);
    expect(body.answer.top_routes.length).toBeLessThanOrEqual(5);
    expect(body.answer.top_routes[0]).toHaveProperty("method");
    expect(body.answer.top_routes[0]).toHaveProperty("path");
    expect(body.answer.top_routes[0]).toHaveProperty("price");

    // The snapshot date is in the answer and the envelope, and the atlas date travels with the count.
    expect(body.answer.snapshot_date).toBe(SNAPSHOT.verifiedOn);
    expect(body.verified.snapshot_verified_on).toBe(SNAPSHOT.verifiedOn);
    expect(body.snapshot.date).toBe(SNAPSHOT.verifiedOn);
    expect(body.snapshot.as_of).toBe(SNAPSHOT.verifiedOn);
    expect(body.snapshot.census.hosts).toBe(5705);
    expect(body.snapshot.atlas).toMatchObject({ date: "2026-11-29", origins: 2350, routes: 399638 });
    expect(body.snapshot.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.snapshot.as_of).toBe(body.snapshot.date);

    // We did not call x402helper: no liveness claim and no probe-gated payability claim.
    expect(body.answer.in_census).toBe(true);
    expect(body.answer.probed).toBe(false);
    expect(body.answer.liveness).toBe("in the census, not probed");
    expect(body.answer).not.toHaveProperty("live");
    expect(body.answer).not.toHaveProperty("payable");
    expect(body.verified.probed).toBe(false);
    expect(body.verified.means).toContain("not called by the checked-sellers probe");
  });

  it("returns a certificate for a census host that is in neither the atlas nor the probe", async () => {
    const { res, body } = await seller("www.stormstation247.com");
    expect(res.status).toBe(200);
    expect(body.host).toBe("www.stormstation247.com");
    expect(body.answer.in_census).toBe(true);
    expect(body.answer.probed).toBe(false);
    expect(body.answer).not.toHaveProperty("live");
    expect(body.answer.liveness).toBe("in the census, not probed");
    expect(body.answer).not.toHaveProperty("route_count");
    expect(body.answer.snapshot_date).toBe(SNAPSHOT.verifiedOn);
    expect(body.snapshot.census.date).toBe(SNAPSHOT.verifiedOn);
  });

  it("keeps not_in_snapshot for a host absent from the current census", async () => {
    const { body } = await seller("definitely-not-in-the-census-1292.example");
    const res = await app().request("/v1/intel402/seller?host=definitely-not-in-the-census-1292.example", {
      method: "POST",
    });
    expect(res.status).toBe(404);
    expect(body.error).toBe("not_in_snapshot");
    expect(body.detail).toContain("is not in the");
    expect(body.detail).toContain("census snapshot");
    expect(body.snapshot.date).toBe(SNAPSHOT.verifiedOn);
    expect(body.snapshot.as_of).toBe(SNAPSHOT.verifiedOn);
    expect(body.snapshot.census.hosts).toBe(5705);
  });

  it("still marks a host the checked-sellers probe called as probed, with its probe date", async () => {
    const { res, body } = await seller("api.arkm.com");
    expect(res.status).toBe(200);
    expect(body.answer.probed).toBe(true);
    expect(body.answer.live).toBe(true);
    expect(body.answer.last_verified).toBe("2026-11-27");
    expect(body.answer.route_count).toBe(92);
    expect(body.answer.route_count_as_of).toBe("2026-11-29");
    expect(body.answer.price_band).toMatchObject({ min: 0.2 });
  });

  it("never uses not_in_snapshot for a host that is in the census on the cost route", async () => {
    const res = await app().request("/v1/intel402/cost?host=www.stormstation247.com&calls=10", { method: "POST" });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; snapshot?: { date?: string } };
    expect(body.error).not.toBe("not_in_snapshot");
    expect(body.error).toBe("quote_unavailable");
    expect(body.snapshot?.date).toBe(SNAPSHOT.verifiedOn);
  });
});

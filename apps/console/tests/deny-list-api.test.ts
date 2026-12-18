import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LISTS } from "@/lib/lists.generated";
import { denyListRoutes } from "../../hosted/src/routes/deny-list";
import { DENY_LIST_RATE_LIMIT } from "../../hosted/src/deny-list";

/**
 * #1161: the JSON deny list and the /lists page must not drift.
 *
 * The page shows `LISTS.coverage.numerator` unique addresses and `LISTS.coverage.rawTotal` list
 * memberships across four cards. The endpoint is asserted against those same generated figures,
 * and the page source against the endpoint link and the stated limit.
 */
const PAGE = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");

async function getEndpoint() {
  const res = await denyListRoutes.request("/v1/deny-list", {
    headers: { "cf-connecting-ip": "203.0.113.50" },
  });
  expect(res.status).toBe(200);
  return (await res.json()) as {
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
}

describe("GET /v1/deny-list agrees with /lists", () => {
  it("returns the same row count and unique address count the page renders", async () => {
    const body = await getEndpoint();
    expect(body.entries).toHaveLength(LISTS.coverage.rawTotal);
    expect(new Set(body.entries.map((entry) => entry.address)).size).toBe(LISTS.coverage.numerator);
    expect(body.generatedAt).toBe(LISTS.generatedAt);
    for (const list of LISTS.coverage.perList) {
      expect(body.entries.filter((entry) => entry.list === list.id), list.id).toHaveLength(list.count);
    }
    // The page's lead prints the unique count, its caption the raw total and dedupe, and each
    // card its per-list entry count — all read from LISTS, which the endpoint just matched.
    expect(PAGE).toContain("coverage.numerator");
    expect(PAGE).toContain("coverage.rawTotal");
    expect(PAGE).toContain("card.addresses");
  });

  it("carries the same provenance the page shows, per list", async () => {
    const body = await getEndpoint();

    const ofac = body.entries.filter((entry) => entry.list === "ofac");
    expect(ofac).toHaveLength(LISTS.ofac.addresses);
    for (const entry of ofac) {
      expect(entry.source).toBe(LISTS.ofac.source);
      expect(entry.retrievedAt).toBe(LISTS.ofac.retrieved);
      expect(entry.lastChangedAt).toBe(LISTS.ofac.lastChangeAt);
    }

    const drainers = body.entries.filter((entry) => entry.list === "drainers");
    expect(drainers).toHaveLength(LISTS.drainers.entries.length);
    for (const entry of drainers) {
      const pageEntry = LISTS.drainers.entries.find((row) => row.address === entry.address);
      expect(pageEntry, entry.address).toBeDefined();
      expect(entry.source).toBe(pageEntry?.source);
      expect(entry.retrievedAt).toBe(pageEntry?.readDate);
      expect(entry.lastChangedAt).toBeNull();
    }

    const sinks = body.entries.filter((entry) => entry.list === "nonReceivable");
    expect(sinks).toHaveLength(LISTS.nonReceivable.addresses);
    for (const entry of sinks) {
      expect(entry.source).toContain("known-drainers.ts");
      expect(entry.retrievedAt).toBeNull();
      expect(entry.lastChangedAt).toBeNull();
    }

    const circle = body.entries.filter((entry) => entry.list === "circleBlacklist");
    expect(circle).toHaveLength(LISTS.circleBlacklist.addresses);
    const circleStates: Map<string, { address: string; state: string; since: string | null; blockNumber: number }> =
      new Map(LISTS.circleBlacklist.states.map((state) => [state.address, state]));
    for (const entry of circle) {
      const state = circleStates.get(entry.address);
      expect(state?.state).toBe("blacklisted");
      expect(entry.source).toBe(LISTS.circleBlacklist.source);
      expect(entry.retrievedAt).toBe(LISTS.circleBlacklist.collectedAt);
      expect(entry.lastChangedAt).toBe(state?.since ?? null);
    }
  });

  it("links the endpoint from the page and states the same rate limit in both", async () => {
    const body = await getEndpoint();
    expect(PAGE).toContain("https://api.paystage.xyz/v1/deny-list");
    expect(PAGE).toContain("DENY_LIST_RATE_LIMIT.limit");
    expect(PAGE).toContain("DENY_LIST_RATE_LIMIT.windowSeconds");
    expect(body.rateLimit).toMatchObject({
      limit: DENY_LIST_RATE_LIMIT.limit,
      windowSeconds: DENY_LIST_RATE_LIMIT.windowSeconds,
    });
  });
});

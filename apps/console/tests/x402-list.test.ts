import { describe, expect, it } from "vitest";
import {
  X402_LIST,
  X402_LIST_ATTRIBUTION,
  X402_LIST_LICENSE,
  X402_LIST_SOURCE_URL,
  X402_LIST_STATUS_NOTE,
  x402ListAttribution,
  x402ListCensusSentence,
  x402ListFetchDate,
  x402ListStatusSentence,
} from "@/lib/x402-list";

/**
 * #1298: the x402-list.com capture carries the CC BY 4.0 attribution, every host row's `source`
 * includes `x402-list`, the diff of hosts outside our census is computed, and `status` stays
 * x402-list.com's own third-party field rather than a PayStage liveness claim.
 */
describe("the x402-list.com capture", () => {
  it("names x402-list.com and the CC BY 4.0 attribution", () => {
    expect(X402_LIST_ATTRIBUTION).toBe("Data: x402-list.com (CC BY 4.0)");
    expect(X402_LIST.attribution).toBe(X402_LIST_ATTRIBUTION);
    expect(x402ListAttribution()).toBe(X402_LIST_ATTRIBUTION);
    expect(X402_LIST.license).toBe(X402_LIST_LICENSE);
    expect(X402_LIST.source.name).toBe("x402-list.com");
    expect(X402_LIST.source.url).toBe(X402_LIST_SOURCE_URL);
    expect(X402_LIST.source.attributionRequired).toBe(true);
    expect(X402_LIST.source.url).toContain("x402-list.com");
    expect(X402_LIST.attribution).toMatch(/CC BY 4\.0/);
  });

  it("carries every host's source as x402-list", () => {
    expect(X402_LIST.hosts.length).toBe(X402_LIST.counts.hosts);
    expect(X402_LIST.hosts.length).toBeGreaterThan(0);
    for (const host of X402_LIST.hosts) {
      expect(Array.isArray(host.source)).toBe(true);
      expect(host.source).toContain("x402-list");
    }
  });

  it("computes the diff of hosts outside the census", () => {
    expect(X402_LIST.census.hosts).toBeGreaterThan(0);
    expect(X402_LIST.census.hostsOutsideCensus).toBe(X402_LIST.outsideCensus.length);
    expect(X402_LIST.census.hostsOutsideCensus + X402_LIST.census.hostsInCensus).toBe(X402_LIST.counts.hosts);
    const hostSet = new Set(X402_LIST.hosts.map((row) => row.host));
    for (const host of X402_LIST.outsideCensus) expect(hostSet.has(host)).toBe(true);
    expect(X402_LIST.diff.added.length).toBe(0);
    expect(X402_LIST.diff.removed.length).toBe(0);
    expect(X402_LIST.diff.previousAt).toBeNull();
    expect(x402ListCensusSentence()).toContain(`${X402_LIST.census.hostsOutsideCensus} outside it`);
    expect(x402ListCensusSentence()).toContain(X402_LIST.census.at);
  });

  it("keeps status as x402-list.com's own status field, not a liveness claim", () => {
    expect(X402_LIST.statusNote).toBe(X402_LIST_STATUS_NOTE);
    expect(X402_LIST.statusNote).toMatch(/not a liveness/i);
    expect(x402ListStatusSentence()).toMatch(/third-party status, not a liveness claim/i);
    expect(x402ListStatusSentence()).toContain(X402_LIST.at);
    for (const host of X402_LIST.hosts) {
      expect(Object.hasOwn(host, "live")).toBe(false);
      expect(Object.hasOwn(host, "alive")).toBe(false);
      expect(Object.keys(host.statuses).every((status) => ["online", "offline", "degraded", "unknown"].includes(status))).toBe(true);
    }
    expect(x402ListFetchDate()).toBe(X402_LIST.at);
    expect(X402_LIST.complete).toBe(true);
    expect(X402_LIST.fetched).toBe(X402_LIST.sourceTotal);
  });
});

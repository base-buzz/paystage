import { describe, expect, it } from "vitest";
import { deriveMarket } from "../src/lib/board-model";
import { operatorOf, summariseOperators } from "../src/lib/market-operators";

describe("operator, not hostname (#625)", () => {
  it("collapses subdomains to the registrable domain", () => {
    expect(operatorOf("api.foo.com")).toBe("foo.com");
    expect(operatorOf("a.b.foo.com")).toBe("foo.com");
  });

  it("treats a multi-tenant suffix as its own operator", () => {
    expect(operatorOf("seller-one.workers.dev")).toBe("seller-one.workers.dev");
    expect(operatorOf("seller-one.vercel.app")).toBe("seller-one.vercel.app");
    expect(operatorOf("two-sellers.workers.dev")).not.toBe(operatorOf("one-seller.workers.dev"));
  });

  it("counts the pair and names the largest", () => {
    const hosts = ["api.foo.com", "www.foo.com", "bar.com", "a.workers.dev", "b.workers.dev", "baz.co.uk"];
    const summary = summariseOperators(hosts);
    expect(summary.hostnames).toBe(6);
    /**
     * Five, and the fifth is the honest one: `baz.co.uk` collapses to `co.uk` under the two-label rule. That is a known crudeness of this implementation, not a
     * property of the data — the fixture pins it so nobody discovers it in a published figure.
     */
    expect(summary.operators).toBe(5);
    expect(operatorOf("baz.co.uk")).toBe("co.uk");
    expect(summary.top[0]).toEqual({ operator: "foo.com", hostnames: 2 });
  });

  it("drops duplicate hosts rather than counting them twice", () => {
    expect(summariseOperators(["foo.com", "foo.com", "FOO.com"]).hostnames).toBe(1);
  });
});

describe("heat is relative, and first blood is a fact about settlements (#605 follow-up)", () => {
  /**
   * The two mechanisms that make the board feel like a race rather than a table.
   *
   * Heat must be **relative to the seller's own baseline**: an absolute threshold would only ever badge the biggest sellers, so a small seller having a good hour
   * would never show. And it must require more than one settlement — a single payment is an event, not a heat wave.
   */
  const seller = (host: string, settlements7d: number) => ({
    host,
    name: null,
    settlements7d,
    payers7d: 1,
    income7dUsd: 1,
    networks: ["base"],
    base: true,
    checkedAt: "2026-12-01",
    provenance: ["observatory"],
  });

  it("badges a seller running above its own average hour, not above a fixed number", () => {
    
    const now = Date.UTC(2026, 11, 1, 18);
    /** 168 settlements over 7 days is 1/hour; six in the last hour is 6x — hot, and small in absolute terms. */
    const settlements = Array.from({ length: 6 }, (_, i) => ({
      payee: "0xsmall",
      at: now - i * 60_000,
      tx: `0x${i}`,
    }));
    const view = deriveMarket(
      [seller("small.example", 168)] as never,
      settlements as never,
      now,
      false,
      new Map([["small.example", ["0xsmall"]]]),
    );
    expect(view.rows[0]?.heat).toBe("hot");
    expect(view.rows[0]?.firstAt).toBe(now - 5 * 60_000);
  });

  it("does not badge a single settlement, because one payment is not a heat wave", () => {
    
    const now = Date.UTC(2026, 11, 1, 18);
    const view = deriveMarket(
      [seller("quiet.example", 168)] as never,
      [{ payee: "0xquiet", at: now - 60_000, tx: "0x1" }] as never,
      now,
      false,
      new Map([["quiet.example", ["0xquiet"]]]),
    );
    expect(view.rows[0]?.heat).toBeNull();
  });
});

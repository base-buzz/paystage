import { describe, expect, it } from "vitest";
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

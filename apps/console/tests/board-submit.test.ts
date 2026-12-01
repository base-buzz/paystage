import { describe, expect, it } from "vitest";
import { validateSubmitUrl, MAX_SUBMIT_URL_LENGTH } from "../src/lib/board-submit";

/**
 * The five rejections that matter (#599) — and the accept that proves the check is not a wall. Every case here is a URL that would otherwise reach
 * `fetch()` from inside our Worker: the cloud metadata endpoint, the loopback, the private range, and a credential in the URL that would be logged by a proxy.
 */
describe("a submitted URL is validated before anything fetches it", () => {
  it("accepts a public https URL", () => {
    const result = validateSubmitUrl("https://api.example.com/x402");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.url).toContain("api.example.com");
  });

  it("rejects plain http", () => {
    const result = validateSubmitUrl("http://api.example.com/x402");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/https/i);
  });

  it("rejects localhost and loopback", () => {
    for (const url of ["https://localhost/x", "https://127.0.0.1/x", "https://[::1]/x"]) {
      expect(validateSubmitUrl(url).ok, url).toBe(false);
    }
  });

  it("rejects the cloud metadata address", () => {
    expect(validateSubmitUrl("https://169.254.169.254/latest/meta-data/").ok).toBe(false);
  });

  it("rejects a private range", () => {
    expect(validateSubmitUrl("https://192.168.1.5/x").ok).toBe(false);
  });

  it("rejects credentials in the URL", () => {
    expect(validateSubmitUrl("https://user:pass@api.example.com/x").ok).toBe(false);
  });

  it("rejects a URL longer than the column will hold", () => {
    expect(validateSubmitUrl(`https://api.example.com/${"a".repeat(MAX_SUBMIT_URL_LENGTH)}`).ok).toBe(false);
  });
});

/**
 * The probe's three outcomes (#599). A stub server is not a real seller, but it is enough to prove the *label* comes from the response and not from the
 * submitter: each case feeds a different response and asserts a different outcome.
 */
describe("the probe labels the row by what answered", () => {
  const stripHeaders = (headers: Record<string, string>) => headers;

  it("calls a 402 with a challenge `challenged`", async () => {
    const { probeSeller } = await import("../src/lib/board-probe");
    const challenge = Buffer.from(JSON.stringify({ accepts: [{ payTo: "0xabc", network: "base", maxAmountRequired: "2000" }] })).toString("base64");
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("{}", { status: 402, headers: stripHeaders({ "payment-required": challenge }) })) as typeof fetch;
    try {
      const result = await probeSeller("https://seller.example/x");
      expect(result.outcome).toBe("challenged");
      expect(result.payTo).toBe("0xabc");
      expect(result.priceUsdc).toBe("0.002");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("calls a 200 `no-challenge`", async () => {
    const { probeSeller } = await import("../src/lib/board-probe");
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response("ok", { status: 200 })) as typeof fetch;
    try {
      expect((await probeSeller("https://seller.example/x")).outcome).toBe("no-challenge");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("calls a thrown fetch `unreachable`, and always dates it", async () => {
    const { probeSeller } = await import("../src/lib/board-probe");
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("ENOTFOUND");
    }) as typeof fetch;
    try {
      const result = await probeSeller("https://nope.example/x");
      expect(result.outcome).toBe("unreachable");
      expect(Number.isFinite(Date.parse(result.probedAt))).toBe(true);
    } finally {
      globalThis.fetch = original;
    }
  });
});

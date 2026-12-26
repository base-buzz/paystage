import { describe, expect, it } from "vitest";
import {
  classifyQuoteIdentity,
  classifyQuoteResponse,
  quoteIdentityCanonicalHosts,
  quoteIdentityFlaggedRows,
  quoteIdentityFor,
  quoteIdentityNoResourceHosts,
} from "../src/lib/quote-identity";
import { probeSeller } from "../src/lib/board-probe";

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
const quoteHeader = (resourceUrl: string | null, description = "A quote description.") =>
  encode({
    x402Version: 2,
    accepts: [{ scheme: "exact", network: "eip155:8453", amount: "1000", payTo: "0xabc0000000000000000000000000000000000001" }],
    ...(resourceUrl === null ? {} : { resource: { url: resourceUrl, description } }),
  });

/** #1653 — the seller-probe reader compares the quote's resource.url path with the called URL. */
describe("the 402 quote identity check", () => {
  it("classifies a same-URL quote as same (not flagged)", () => {
    const got = classifyQuoteResponse({
      calledUrl: "https://seller.example/api/quote",
      status: 402,
      header: quoteHeader("https://seller.example/api/quote", "A quote that names the called URL."),
      body: '{"error":"Payment required"}',
    });
    expect(got.class).toBe("same");
    expect(got.flagged).toBe(false);
    expect(got.mismatch).toBe(false);
    expect(got.resourceUrl).toBe("https://seller.example/api/quote");
    expect(got.description).toBe("A quote that names the called URL.");
  });

  it("classifies a canonical-host quote (same path, another host) as canonical-host, not a mismatch", () => {
    const got = classifyQuoteResponse({
      calledUrl: "https://seller.up.railway.app/v1/verdict",
      status: 402,
      header: quoteHeader("https://canonical.example/v1/verdict", "Risk verdict from the canonical host."),
      body: '{"error":"Payment required"}',
    });
    expect(got.class).toBe("canonical-host");
    expect(got.flagged).toBe(false);
    expect(got.mismatch).toBe(false);
  });

  it("classifies a path-diff quote as path-diff and flagged", () => {
    const got = classifyQuoteResponse({
      calledUrl: "https://www.aidatatools.dev/api/api",
      status: 402,
      header: quoteHeader("https://www.aidatatools.dev/api", "Data Quality Gate: deterministic dataset quality verdict"),
      body: '{"error":"Payment required"}',
    });
    expect(got.class).toBe("path-diff");
    expect(got.flagged).toBe(true);
    expect(got.mismatch).toBe(true);
    expect(got.label).toBe("path-mismatch");
  });

  it("classifies a v1-body quote with no resource.url as no-resource-url, not a mismatch", () => {
    const body = JSON.stringify({
      x402Version: 1,
      error: "X-PAYMENT header is required",
      accepts: [{ scheme: "exact", network: "base", maxAmountRequired: "2000", payTo: "0xabc0000000000000000000000000000000000002" }],
    });
    const got = classifyQuoteResponse({ calledUrl: "https://x420.dev/api/puff", status: 402, header: null, body });
    expect(got.class).toBe("no-resource-url");
    expect(got.flagged).toBe(false);
    expect(got.mismatch).toBe(false);
    expect(got.resourceUrl).toBeNull();
  });

  it("classifies scheme, relative, identifier, hergertsynthora canonical mapping and placeholder", () => {
    expect(
      classifyQuoteIdentity({ calledUrl: "https://api.polym.uk/resolution-risk", resourceUrl: "http://api.polym.uk/resolution-risk" }),
    ).toMatchObject({ class: "scheme", flagged: false, mismatch: false });
    expect(
      classifyQuoteIdentity({ calledUrl: "https://nexus.example/v1/x402/fitness", resourceUrl: "/x402/fitness" }),
    ).toMatchObject({ class: "relative", label: "relative-path-mismatch", flagged: true, mismatch: true });
    expect(
      classifyQuoteIdentity({ calledUrl: "https://x402-data-tools.prd.arrays.org/api/v1/crypto/detail", resourceUrl: "/api/v1/crypto/detail" }),
    ).toMatchObject({ class: "relative", label: "relative-same-path", flagged: false, mismatch: false });
    expect(
      classifyQuoteIdentity({ calledUrl: "https://generativelanguage.google.gateway-402.com/v1beta/models/x", resourceUrl: "generativelanguage" }),
    ).toMatchObject({ class: "identifier", flagged: false });
    const hergert = classifyQuoteIdentity({
      calledUrl: "https://sentiment.hergertsynthora.com/service",
      resourceUrl: "https://api.hergertsynthora.com/v1/sentiment",
    });
    expect(hergert).toMatchObject({ class: "path-diff", label: "canonical-mapping", flagged: true, mismatch: false });
    expect(
      classifyQuoteIdentity({
        calledUrl: "https://www.aurelianflo.com/api/ofac-wallet-screen/:address",
        resourceUrl: "https://api.aurelianflo.com/api/ofac-wallet-screen/0x098B716B8Aaf21512996dC57EB0615e2383E2f96",
      }),
    ).toMatchObject({ class: "path-diff", label: "probe-placeholder", flagged: true, mismatch: false });
  });
});

/** The dated R609 quote-identity sample: 559 still 402 with the named groups. */
describe("the 2026-12-18 quote identity sample", () => {
  it("records 12 flagged rows, 57 canonical hosts (not a mismatch) and 24 no-resource-url rows", () => {
    expect(quoteIdentityFlaggedRows()).toHaveLength(12);
    expect(quoteIdentityFlaggedRows().map((row) => row.host)).toEqual(
      expect.arrayContaining([
        "sentiment.hergertsynthora.com",
        "codex-autonomous-worker.rwdburley.chatgpt.site",
        "www.aidatatools.dev",
        "www.aurelianflo.com",
        "nexus-m2m-gateway.rakhmadaa.workers.dev",
        "xibzsthfrbomefnvbicb.supabase.co",
      ]),
    );
    expect(quoteIdentityCanonicalHosts()).toHaveLength(57);
    for (const row of quoteIdentityCanonicalHosts()) {
      expect(row.class).toBe("canonical-host");
      expect(row.mismatch).toBe(false);
      expect(row.flagged).toBe(false);
    }
    expect(quoteIdentityNoResourceHosts()).toHaveLength(24);
    for (const row of quoteIdentityNoResourceHosts()) {
      expect(row.class).toBe("no-resource-url");
      expect(row.resource_url).toBeNull();
      expect(row.mismatch).toBe(false);
    }
  });

  it("labels the 7 hergertsynthora rows canonical mappings, not mismatches", () => {
    const hergert = quoteIdentityFlaggedRows().filter((row) => row.host.endsWith(".hergertsynthora.com"));
    expect(hergert).toHaveLength(7);
    for (const row of hergert) {
      expect(row.class).toBe("path-diff");
      expect(row.label).toBe("canonical-mapping");
      expect(row.mismatch).toBe(false);
    }
    const aidata = quoteIdentityFor("www.aidatatools.dev");
    expect(aidata).toMatchObject({ class: "path-diff", label: "path-mismatch", flagged: true, mismatch: true });
    const placeholder = quoteIdentityFor("www.aurelianflo.com");
    expect(placeholder).toMatchObject({ class: "path-diff", label: "probe-placeholder", flagged: true, mismatch: false });
    expect(quoteIdentityFor("not-in-the-sample.example")).toBeNull();
  });

  it("probeSeller returns the quote resource.url, description and identity class", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ x402Version: 2, accepts: [{ payTo: "0xabc0000000000000000000000000000000000004", network: "eip155:8453", amount: "1000" }] }), {
        status: 402,
        headers: {
          "content-type": "application/json",
          "payment-required": quoteHeader("https://canonical.example/v1/verdict", "Risk verdict from the canonical host."),
        },
      })) as typeof fetch;
    try {
      const result = await probeSeller("https://seller.up.railway.app/v1/verdict");
      expect(result.outcome).toBe("challenged");
      expect(result.envelope).toBe("v2-header");
      expect(result.resourceUrl).toBe("https://canonical.example/v1/verdict");
      expect(result.quoteDescription).toBe("Risk verdict from the canonical host.");
      expect(result.quoteIdentity).toBe("canonical-host");
      expect(result.quoteFlagged).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("probeSeller keeps a v1-body quote as no-resource-url, not a mismatch", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          x402Version: 1,
          accepts: [{ scheme: "exact", network: "base", maxAmountRequired: "2000", payTo: "0xabc0000000000000000000000000000000000005" }],
        }),
        { status: 402, headers: { "content-type": "application/json" } },
      )) as typeof fetch;
    try {
      const result = await probeSeller("https://x420.dev/api/puff");
      expect(result.outcome).toBe("challenged");
      expect(result.envelope).toBe("v1-body-only");
      expect(result.resourceUrl).toBeNull();
      expect(result.quoteIdentity).toBe("no-resource-url");
      expect(result.quoteFlagged).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
  });
});

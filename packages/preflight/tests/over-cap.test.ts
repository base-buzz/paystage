import { describe, expect, it } from "vitest";
import fixture from "./fixtures/over-cap-bodies.json";
import {
  DOCUMENTED_CAPS,
  OVER_CAP_REREAD_DATE,
  OVER_CAP_RULE_HEADLINE,
  OVER_CAP_SOURCE,
  OVER_CAP_SOURCE_DATE,
  OVER_CAP_SETTLEMENT_SENTENCE,
  documentedCapFor,
  formatQuotedUsd,
  overCapRuleSentence,
  overCapWarning,
  overCapWarnings,
  parseRequestBody,
} from "../src/over-cap.js";

describe("#1854 the over-cap warning", () => {
  for (const testCase of fixture.cases) {
    it(testCase.name, () => {
      const warnings = overCapWarnings({
        url: testCase.url,
        body: testCase.body,
        amountAtomic: testCase.amountAtomic,
      });
      if (!testCase.expect.warn) {
        expect(warnings).toEqual([]);
        return;
      }
      expect(warnings).toHaveLength(1);
      const warning = warnings[0]!;
      expect(warning.code).toBe("over_documented_cap");
      expect(warning.field).toBe(testCase.expect.field);
      expect(warning.cap).toBe(testCase.expect.cap);
      expect(warning.value).toBe(testCase.expect.value);
      expect(warning.amountUsd).toBe(testCase.expect.quotedUsd);
      // The warning names the field, the value, the cap, the quoted amount and the dated source.
      expect(warning.message).toContain(`${testCase.expect.field}=${testCase.expect.value}`);
      expect(warning.message).toContain(`cap of ${testCase.expect.cap}`);
      expect(warning.message).toContain(testCase.expect.quotedUsd);
      expect(warning.message).toContain(OVER_CAP_SOURCE);
      expect(warning.message).toContain(OVER_CAP_SOURCE_DATE);
      // The two false readings R822 rules out must never appear as claims about the quote.
      expect(warning.message).not.toMatch(/cap clamps the price|settles? at the cap|refunds? the (?:difference|rest)/i);
    });
  }

  it("says the 402 amount is the price signed and settlement equals the quote", () => {
    const warning = overCapWarning({
      url: "https://x402.orthogonal.com/scrapegraphai/api/search",
      body: { numResults: 200 },
      amountAtomic: "2000000",
    });
    expect(warning?.message).toContain("The 402 amount ($2.00) is the price signed");
    expect(warning?.message).toContain("settlement equals the quote");
    expect(warning?.message).toContain("no refund in the exact scheme");
    expect(OVER_CAP_SETTLEMENT_SENTENCE).toContain("settlement equals the quote");
  });

  it("reads a JSON string body and a URL-encoded body, not only an object", () => {
    const json = overCapWarning({
      url: "https://x402.orthogonal.com/tavily/map",
      body: JSON.stringify({ url: "https://example.com", limit: 200 }),
      amountAtomic: "200000",
    });
    expect(json?.field).toBe("limit");
    const form = overCapWarning({
      url: "https://x402.orthogonal.com/tavily/map",
      body: new URLSearchParams({ url: "https://example.com", limit: "200" }),
      amountAtomic: "200000",
    });
    expect(form?.field).toBe("limit");
  });

  it("returns no warning for an unlisted host/path or an unreadable stream-shaped body", () => {
    expect(
      overCapWarning({
        url: "https://example.com/scrapegraphai/api/search",
        body: { numResults: 200 },
        amountAtomic: "2000000",
      }),
    ).toBeNull();
    expect(
      overCapWarning({
        url: "https://x402.orthogonal.com/scrapegraphai/api/search",
        body: { numResults: 200 },
        amountAtomic: "2000000",
      })?.value,
    ).toBe(200);
    // A ReadableStream is never consumed by the warning path.
    const stream = new ReadableStream({ start(controller) { controller.close(); } });
    expect(
      overCapWarnings({
        url: "https://x402.orthogonal.com/scrapegraphai/api/search",
        body: stream,
        amountAtomic: "2000000",
      }),
    ).toEqual([]);
  });

  it("keeps the dated cap table keyed by host, path and field", () => {
    expect(DOCUMENTED_CAPS.map(({ host, path, field, cap }) => ({ host, path, field, cap }))).toEqual([
      { host: "x402.orthogonal.com", path: "/scrapegraphai/api/search", field: "numResults", cap: 20 },
      { host: "x402.orthogonal.com", path: "/tavily/map", field: "limit", cap: 100 },
      { host: "x402.orthogonal.com", path: "/crustdata/person/search", field: "limit", cap: 1000 },
    ]);
    for (const entry of DOCUMENTED_CAPS) {
      expect(entry.source).toBe(OVER_CAP_SOURCE);
      expect(entry.sourceDate).toBe(OVER_CAP_SOURCE_DATE);
      expect(documentedCapFor(`https://${entry.host}${entry.path}`, entry.field)).toBe(entry);
    }
    expect(documentedCapFor("https://x402.orthogonal.com/tavily/map", "numResults")).toBeNull();
  });

  it("formats atomic quotes as dollars and keeps precision", () => {
    expect(formatQuotedUsd("2000000", 6)).toBe("$2.00");
    expect(formatQuotedUsd("200000", 6)).toBe("$0.20");
    expect(formatQuotedUsd("1875000", 6)).toBe("$1.875");
    expect(formatQuotedUsd("9375000", 6)).toBe("$9.375");
    expect(formatQuotedUsd("9375", 6)).toBe("$0.009375");
    expect(formatQuotedUsd(null)).toBeNull();
    expect(parseRequestBody("not json")).toBeNull();
  });

  it("states the over-cap rule beside the market price band, derived from the table", () => {
    const sentence = overCapRuleSentence();
    expect(sentence).toContain("A documented cap is a buyer caution, not a guarantee about the 402");
    for (const entry of DOCUMENTED_CAPS) {
      expect(sentence).toContain(`${entry.host}${entry.path}`);
      expect(sentence).toContain(`cap of ${entry.cap}`);
      expect(sentence).toContain(entry.overCapQuote.usd);
    }
    expect(sentence).toContain(OVER_CAP_SOURCE_DATE);
    expect(sentence).toContain(OVER_CAP_REREAD_DATE);
    expect(sentence).toContain("The guard warns when a body field is above the cap; it never clamps the price.");
    expect(OVER_CAP_RULE_HEADLINE).toContain("the 402 amount is the price signed");
  });
});

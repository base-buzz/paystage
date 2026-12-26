import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ResourceQuoteLine, ResourceQuotePanel } from "@/components/board-site/ResourceQuotePanel";

/** The rendered text with inline elements joined (no artificial space), as a reader sees it. */
function joinedTextOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function textOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * #1653 — the 402 quote identity panel and the per-seller line.
 *
 * The panel shows the quote's resource.url and description beside the called URL for every class,
 * counts the 559 captured envelopes, and keeps "canonical host" and "no resource.url" out of the
 * mismatch language. The seller line prints the class or "not probed", never a default class.
 */
describe("#1653 the quote identity panel", () => {
  it("renders the classes with counts and the 559 population", () => {
    const html = renderToStaticMarkup(createElement(ResourceQuotePanel));
    const text = textOf(createElement(ResourceQuotePanel));
    expect(html).toContain("data-resource-quotes");
    expect(text).toContain("559 census 402 envelopes");
    for (const cls of ["same", "canonical-host", "scheme", "path-diff", "relative", "no-resource-url", "identifier"]) {
      expect(html).toContain(`data-quote-group="${cls}"`);
      expect(text).toContain(cls);
    }
    expect(text).toContain("455");
    expect(text).toContain("57");
    expect(text).toContain("24");
    expect(text).toContain("A canonical host is not a mismatch, and no resource URL is not a wrong one.");
  });

  it("shows the called URL, the quote's resource.url and the description on a path-diff row", () => {
    const html = renderToStaticMarkup(createElement(ResourceQuotePanel));
    expect(html).toContain('data-quote-host="sentiment.hergertsynthora.com"');
    expect(html).toContain('data-full="https://sentiment.hergertsynthora.com/service"');
    expect(html).toContain('data-full="https://api.hergertsynthora.com/v1/sentiment"');
    const text = joinedTextOf(createElement(ResourceQuotePanel));
    expect(text).toContain("https://sentiment.hergertsynthora.com/service");
    expect(text).toContain("https://api.hergertsynthora.com/v1/sentiment");
    expect(text).toMatch(/Real-time crowd sentiment oracle/);
  });

  it("names the 7 hergertsynthora as canonical mappings and the placeholder as a probe artefact", () => {
    const text = textOf(createElement(ResourceQuotePanel));
    expect(text).toContain("Canonical mappings (7)");
    expect(text).toContain("Placeholder probe (1)");
    expect(text).toContain(":address");
    expect(text).toContain("probe artefact");
  });

  it("labels a no-resource-url row as cannot-be-checked, with no resource URL", () => {
    const html = renderToStaticMarkup(createElement(ResourceQuotePanel));
    expect(html).toContain('data-quote-host="x402-nvidia.vercel.app"');
    const text = textOf(createElement(ResourceQuotePanel));
    expect(text).toContain("no resource.url");
    expect(text).toContain("mostly v1-body challenges");
  });

  it("keeps the fleet model mismatch out of the panel's census path", () => {
    const text = textOf(createElement(ResourceQuotePanel));
    expect(text).toContain("#1625");
    expect(text).toContain("not this one-path census sample");
  });

  it("renders a seller line with its class, and 'not probed' for a host outside the capture", () => {
    const known = renderToStaticMarkup(createElement(ResourceQuoteLine, { host: "sentiment.hergertsynthora.com" }));
    expect(known).toContain('data-quote-class="path-diff"');
    expect(known).toContain("https://api.hergertsynthora.com/v1/sentiment");
    const unknown = renderToStaticMarkup(createElement(ResourceQuoteLine, { host: "seller.example" }));
    expect(unknown).toContain("not probed");
    expect(unknown).not.toContain("data-quote-class");
  });
});

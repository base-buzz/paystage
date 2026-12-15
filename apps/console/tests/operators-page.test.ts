import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OperatorsView } from "@/app/operators/OperatorsView";
import {
  HOSTED_BY_LABEL,
  HOSTED_NETWORK,
  SOURCE_PROVENANCE_LABEL,
  declaredSource,
  type HostedEndpoint,
} from "@/lib/hosted-endpoints";

/**
 * `hosted by 402board` is the disclosure that makes a hosted listing honest: when a payment settles, 402board is the
 * merchant of record. A page that lists a hosted endpoint without the label hides the counterparty, so this test
 * checks the rendered output — every `<li>`, not the page's prose — rather than the source text.
 */

const ROWS: HostedEndpoint[] = [
  {
    slug: "alpha-echo",
    price_micro_usd: 10_000,
    handler: "echo",
    pay_to: "0x1111111111111111111111111111111111111111",
    network: HOSTED_NETWORK,
    created_at: "2026-12-02T00:00:00.000Z",
  },
  {
    slug: "beta-json",
    price_micro_usd: 2_000_000,
    handler: "json",
    pay_to: "0x2222222222222222222222222222222222222222",
    network: HOSTED_NETWORK,
    created_at: null,
    source_url: "https://example.com/declared-source",
    source_provenance: SOURCE_PROVENANCE_LABEL,
  },
];

describe("hosted endpoint listings", () => {
  it("renders `hosted by 402board` inside every listing", () => {
    const html = renderToStaticMarkup(createElement(OperatorsView, { rows: ROWS }));
    const items = html.split("<li").slice(1);
    expect(items).toHaveLength(ROWS.length);
    for (const item of items) {
      expect(item).toContain(HOSTED_BY_LABEL);
    }
    expect(html.match(/hosted by 402board/g)?.length ?? 0).toBeGreaterThanOrEqual(ROWS.length);
  });

  it("renders each row's real price and an honest unknown for a missing date", () => {
    const html = renderToStaticMarkup(createElement(OperatorsView, { rows: ROWS }));
    expect(html).toContain("$0.01");
    expect(html).toContain("$2");
    expect(html).toContain("registration date unknown");
  });

  it("shows the buyer the declared source URL and its provenance label on the listing", () => {
    const html = renderToStaticMarkup(createElement(OperatorsView, { rows: ROWS }));
    expect(html).toContain("source:");
    expect(html).toContain(SOURCE_PROVENANCE_LABEL);
    expect(html.replace(/<wbr\s*\/?>/g, "")).toContain("https://example.com/declared-source");
    expect(html).toContain('data-source-provenance="declared"');
    // The static echo handler has no upstream URL, so the listing says so instead of inventing one.
    expect(html).toContain("not declared");
  });

  it("falls back to the fetch handler's URL for an older row with no source columns", () => {
    expect(
      declaredSource({ handler: "fetch:https://example.com/old", source_url: null, source_provenance: null }),
    ).toEqual({ kind: "declared", label: SOURCE_PROVENANCE_LABEL, url: "https://example.com/old" });
    expect(declaredSource({ handler: "echo" })).toEqual({
      kind: "none",
      label: "not declared",
      url: null,
    });
    expect(declaredSource({ handler: "fetch:javascript:alert(1)" }).kind).toBe("none");
  });

  it("says the list is empty in a sentence, not with a fake row", () => {
    const html = renderToStaticMarkup(createElement(OperatorsView, { rows: [] }));
    expect(html).toContain("No hosted endpoints are registered yet");
    expect(html).not.toContain("<li");
  });
});

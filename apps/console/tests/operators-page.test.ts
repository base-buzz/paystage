import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { OperatorsView } from "@/app/operators/OperatorsView";
import { HOSTED_BY_LABEL, HOSTED_NETWORK, type HostedEndpoint } from "@/lib/hosted-endpoints";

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
    expect(html).toContain("USDC on Base · $0.01");
    expect(html).toContain("$2");
    expect(html).toContain("registration date unknown");
  });

  it("says the list is empty in a sentence, not with a fake row", () => {
    const html = renderToStaticMarkup(createElement(OperatorsView, { rows: [] }));
    expect(html).toContain("No hosted endpoints are registered yet");
    expect(html).not.toContain("<li");
  });
});

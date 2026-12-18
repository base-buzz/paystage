import { readFileSync } from "node:fs";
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
import { historyBasis } from "@/lib/mint/kind";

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

  it("loads the shared landing stylesheet so the site header lays out in one row", () => {
    // #1243 vision pass: without landing.css the global header stacked the nav, ⋯ menu and wallet into four lines.
    const page = readFileSync(new URL("../src/app/operators/page.tsx", import.meta.url), "utf8");
    expect(page).toContain('import "../landing.css";');
    const newPage = readFileSync(new URL("../src/app/operators/new/page.tsx", import.meta.url), "utf8");
    expect(newPage).toContain('import "../../landing.css";');
  });
});

describe("history listings (#1249)", () => {
  const HISTORY_BASIS = historyBasis({ baseSample: 21, baseReadOn: "2026-12-05" });
  const HISTORY_ROW: HostedEndpoint = {
    slug: "mint-history-forex",
    price_micro_usd: 125_000,
    handler: "fetch:https://api.example.com/forex-history",
    pay_to: "0x3333333333333333333333333333333333333333",
    network: HOSTED_NETWORK,
    created_at: "2026-12-14T00:00:00.000Z",
    data_kind: "history",
    price_basis: HISTORY_BASIS,
  };

  it("shows the history mark, the 2.5× default and the measured pair on the listing", () => {
    const html = renderToStaticMarkup(createElement(OperatorsView, { rows: [HISTORY_ROW] }));
    expect(html).toContain("history series");
    expect(html).toContain("$0.125");
    expect(html).toContain("2.5× the comparable current-value price");
    expect(html).toContain("not a market rate");
    expect(html).toContain("api.kadec0.xyz");
    expect(html).toContain("/v1/exchange-rate");
    expect(html).toContain("/v1/forex-history");
    expect(html).toContain("$0.02");
    expect(html).toContain("$0.05");
  });

  it("still names the measured pair when a history row carries no stored basis", () => {
    const html = renderToStaticMarkup(
      createElement(OperatorsView, { rows: [{ ...HISTORY_ROW, price_basis: null }] }),
    );
    expect(html).toContain("api.kadec0.xyz");
    expect(html).toContain("not a market rate");
  });

  it("marks a current-value listing as current and carries its basis", () => {
    const html = renderToStaticMarkup(
      createElement(OperatorsView, {
        rows: [
          {
            ...ROWS[0],
            data_kind: "current",
            price_basis: "p50–p90 of 21 Base USDC prices advertised by x402 sellers, read 2026-12-05.",
          },
        ],
      }),
    );
    expect(html).toContain("current value");
    expect(html).toContain("p50–p90 of 21 Base USDC prices");
    expect(html).not.toContain("history series");
  });
});

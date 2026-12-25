import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RouteAcceptsLine, routeAcceptsCoverage } from "@/components/RouteAcceptsLine";
import { ReceiptView } from "@/app/mint/[id]/ReceiptView";
import { OperatorsView } from "@/app/operators/OperatorsView";
import { ExternalEndpointsView } from "@/app/operators/ExternalEndpoints";
import { parseChallenge } from "@/lib/mint/challenge";
import type { MintRequestRow } from "@/lib/mint/receipt";
import { HOSTED_NETWORK, type HostedEndpoint } from "@/lib/hosted-endpoints";
import type { ExternalEndpoint } from "@/lib/mint/external";

const PAY_TO = "0x1111111111111111111111111111111111111111";
const READ_AT = "2026-12-21T08:00:00.000Z";

function receiptRow(): MintRequestRow {
  return {
    id: "3f2a9c1b-0000-4000-8000-000000000000",
    created_at: "2026-12-13T00:00:00.000Z",
    source_url: "https://example.com/data",
    final_url: "https://example.com/data",
    status_code: 200,
    content_type: "text/html; charset=utf-8",
    title: "Example data",
    bytes: 120,
    endpoint_slug: "mint-3f2a9c1b",
    endpoint_url: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
    listing_url: "https://mint402.xyz/operators#endpoint-mint-3f2a9c1b",
    price_micro_usd: 3000,
    price_basis: "read 2026-12-05.",
    pay_to: PAY_TO,
    network: HOSTED_NETWORK,
    first_challenge_status: null,
    first_challenge_header: null,
    first_challenge_at: null,
  };
}

function challengeHeader(networks: string[]): string {
  const payload = {
    x402Version: 2,
    resource: "https://mint402.xyz/api/hosted/mint-3f2a9c1b",
    accepts: networks.map((network) => ({
      scheme: "exact",
      network,
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: PAY_TO,
      amount: "3000",
      maxTimeoutSeconds: 60,
    })),
  };
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

function renderReceipt(networks: string[]) {
  const header = challengeHeader(networks);
  const live = parseChallenge(402, new Headers({ "payment-required": header }), "{}", READ_AT);
  return renderToStaticMarkup(
    createElement(ReceiptView, {
      row: receiptRow(),
      outcome: { ok: true as const, live, via: "http" as const, first: null, checkedAt: READ_AT },
    }),
  );
}

describe("#1812 route pages list network coverage from the challenge, never a risk badge", () => {
  it("renders one network for a single-network route with the read time beside the line", () => {
    const markup = renderReceipt([HOSTED_NETWORK]);
    const line = markup.match(/<p[^>]*data-route-accepts-line[^>]*>([\s\S]*?)<\/p>/)?.[0] ?? "";
    expect(line).toContain("accepts: Base (eip155:8453)");
    expect(line).toContain("data-route-read-time");
    expect(line).toContain(READ_AT);
    expect(markup).not.toMatch(/risk[- ]?badge/i);
  });

  it("renders every network for a multi-network route, deduplicated", () => {
    const markup = renderReceipt([HOSTED_NETWORK, "eip155:42161", HOSTED_NETWORK]);
    const line = markup.match(/<p[^>]*data-route-accepts-line[^>]*>([\s\S]*?)<\/p>/)?.[0] ?? "";
    expect(line).toContain("accepts: Base (eip155:8453), Arbitrum One (eip155:42161)");
    expect(line).toContain("data-route-read-time");
    expect(line).toContain(READ_AT);
    expect(line.match(/Base \(eip155:8453\)/g)?.length).toBe(1);
  });

  it("labels the same accepts on an external multi-network endpoint listing and a hosted single-network listing", () => {
    const hosted: HostedEndpoint = {
      slug: "alpha-echo",
      price_micro_usd: 10_000,
      handler: "echo",
      pay_to: PAY_TO,
      network: HOSTED_NETWORK,
      created_at: "2026-12-02T00:00:00.000Z",
    };
    const hostedHtml = renderToStaticMarkup(createElement(OperatorsView, { rows: [hosted], readAt: READ_AT }));
    expect(hostedHtml).toContain("accepts: Base (eip155:8453)");
    expect(hostedHtml).toContain(READ_AT);
    expect(hostedHtml).not.toContain("risk badge");

    const external: ExternalEndpoint = {
      slug: "example-price-api",
      service_name: "Example Data API",
      endpoint_url: "https://api.example.com/v1/price/{symbol}",
      method: "GET",
      price_micro_usd: 10_000,
      pay_to: PAY_TO,
      networks: ["eip155:8453", "eip155:42161"],
      tags: [],
      example_url: "https://api.example.com/v1/price/BTC",
      description: null,
      parameters: null,
      response_format: null,
      response_example: null,
      rate_limit: null,
      source_url: null,
      created_at: "2026-12-15T00:00:00.000Z",
      probe_status: 402,
      probe_at: "2026-12-15T04:00:00.000Z",
      probe_challenged: true,
      probe_pay_to: PAY_TO,
      probe_network: "eip155:8453",
      probe_amount_atomic: "10000",
      probe_matched: true,
      probe_detail: null,
    };
    const externalHtml = renderToStaticMarkup(createElement(ExternalEndpointsView, { rows: [external], readAt: READ_AT }));
    expect(externalHtml).toContain("accepts: Base (eip155:8453), Arbitrum One (eip155:42161)");
    expect(externalHtml).toContain(READ_AT);
    expect(externalHtml).not.toContain("risk badge");
  });

  it("keeps the parsed challenge accepts and prints an honest absence when no network is stated", () => {
    const parsed = parseChallenge(
      402,
      new Headers({ "payment-required": challengeHeader(["eip155:8453", "eip155:42161"]) }),
      "",
      READ_AT,
    );
    expect(routeAcceptsCoverage(parsed.accepts.map((accept) => accept.network)).line).toBe(
      "accepts: Base (eip155:8453), Arbitrum One (eip155:42161)",
    );
    const empty = renderToStaticMarkup(createElement(RouteAcceptsLine, { networks: [null, ""], readAt: null }));
    expect(empty).toContain("accepts: not stated by the 402 challenge");
    expect(empty).toContain("read time not stated");
  });
});

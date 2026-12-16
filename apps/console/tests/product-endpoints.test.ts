import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ProductEndpointView } from "@/components/board-site/ProductEndpointView";
import {
  PRODUCT_ENDPOINTS,
  classifyEndpoint,
  freeEndpointRows,
  formatEndpointCount,
  formatEndpointPrice,
  missingEndpointRows,
  otherEndpointRows,
  type ProductEndpointsSnapshot,
} from "@/lib/product-endpoints";

/**
 * #1376 — a documented endpoint that answers 200 with no payment challenge is labelled `free`, never
 * missing a 402 and never given a price; a 404 path stays `missing`; a product's paid-endpoint count
 * excludes free, missing and other rows.
 */
describe("the committed product/endpoint snapshot", () => {
  it("classifies 476 products and 1,513 endpoints as 1,495 paid, 6 free, 11 missing and 1 other", () => {
    expect(PRODUCT_ENDPOINTS.summary).toEqual({
      products: 476,
      documentedEndpoints: 1513,
      paid: 1495,
      free: 6,
      missing: 11,
      other: 1,
    });
    expect(PRODUCT_ENDPOINTS.measuredOn).toBe("2026-12-16");
  });

  it("carries exactly the six 200 endpoints as free, with the method and path and no price", () => {
    expect(
      freeEndpointRows().map(({ product, endpoint }) => `${product.name} ${endpoint.method} ${endpoint.path}`),
    ).toEqual([
      "agentid POST /v1/verify",
      "evmrpc GET /v1/chains",
      "fleetdata GET /v1/portals",
      "llmmedia GET /v1/models",
      "llmmodels GET /v1/models",
      "venicechat GET /v1/models",
    ]);
    for (const { endpoint } of freeEndpointRows()) {
      expect(endpoint.status).toBe(200);
      expect(endpoint.amountMicroUsd).toBeNull();
      expect(classifyEndpoint(endpoint)).toBe("free");
    }
  });

  it("leaves 404 paths missing, not free", () => {
    const missing = missingEndpointRows();
    expect(missing.length).toBe(11);
    expect(missing.every(({ endpoint }) => endpoint.status === 404 && endpoint.kind === "missing")).toBe(true);
    expect(missing.some(({ endpoint }) => endpoint.status === 404 && classifyEndpoint(endpoint) === "free")).toBe(false);
    const other = otherEndpointRows();
    expect(other).toHaveLength(1);
    expect(other[0].product.name).toBe("alquran");
    expect(other[0].endpoint).toMatchObject({ method: "GET", path: "/v1/editions", status: 500 });
    expect(classifyEndpoint(other[0].endpoint)).toBe("other");
  });

  it("keeps each product's paid-endpoint count to its 402 answers only", () => {
    const paidCount = (name: string) => PRODUCT_ENDPOINTS.products.find((product) => product.name === name)?.paidEndpointCount;
    expect(paidCount("agentid")).toBe(1);
    expect(paidCount("evmrpc")).toBe(4);
    expect(paidCount("fleetdata")).toBe(2);
    expect(paidCount("llmmedia")).toBe(0);
    expect(paidCount("llmmodels")).toBe(0);
    expect(paidCount("venicechat")).toBe(0);
    for (const product of PRODUCT_ENDPOINTS.products) {
      expect(product.paidEndpointCount).toBe(
        product.endpoints.filter((endpoint) => classifyEndpoint(endpoint) === "paid").length,
      );
    }
  });

  it("formats a challenge amount without rounding a sub-cent price to zero", () => {
    expect(formatEndpointPrice(1000)).toBe("$0.001");
    expect(formatEndpointPrice(5000)).toBe("$0.005");
    expect(formatEndpointPrice(null)).toBeNull();
    expect(formatEndpointCount(1513)).toBe("1,513");
  });
});

describe("the product/endpoint view", () => {
  const html = renderToStaticMarkup(createElement(ProductEndpointView));

  it("renders the summary and all six free endpoints with the free label", () => {
    expect(html).toMatch(/data-summary-free[^>]*>6</);
    expect(html).toMatch(/data-summary-missing[^>]*>11</);
    const required = [
      ["agentid", "POST", "/v1/verify"],
      ["evmrpc", "GET", "/v1/chains"],
      ["fleetdata", "GET", "/v1/portals"],
      ["llmmedia", "GET", "/v1/models"],
      ["llmmodels", "GET", "/v1/models"],
      ["venicechat", "GET", "/v1/models"],
    ];
    for (const [name, method, path] of required) {
      const row = new RegExp(
        `<tr[^>]*data-endpoint-kind="free"[^>]*data-product="${name}"[^>]*data-endpoint-method="${method}"[^>]*data-endpoint-path="${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>([\\s\\S]*?)</tr>`,
      ).exec(html);
      expect(row, `${name} ${method} ${path} must render as free`).not.toBeNull();
      expect(row![1]).toContain('data-endpoint-label="free"');
      expect(row![1]).toContain(">free<");
      expect(row![1]).not.toContain("$");
    }
  });

  it("renders a 404 path as missing, not free, and a product paid count excluding free paths", () => {
    const row = /<tr[^>]*data-endpoint-kind="missing"[^>]*data-product="agentid"[^>]*data-endpoint-method="GET"[^>]*data-endpoint-path="\/v1\/session\/\{sid\}"[^>]*>([\s\S]*?)<\/tr>/.exec(
      html,
    );
    expect(row).not.toBeNull();
    expect(row![1]).toContain('data-endpoint-label="missing"');
    expect(row![1]).toContain("missing — HTTP 404");
    expect(row![1]).not.toContain('data-endpoint-label="free"');
    expect(html).toMatch(/data-product="agentid"[^>]*data-paid-endpoint-count="1"/);
    expect(html).toMatch(/data-product="fleetdata"[^>]*data-paid-endpoint-count="2"/);
    expect(html).toMatch(/data-product="llmmodels"[^>]*data-paid-endpoint-count="0"/);
  });

  it("renders the fixture classes: 200 free, 402 paid at its price, 404 missing and 500 other", () => {
    const fixture: ProductEndpointsSnapshot = {
      schema: "paystage-product-endpoints/v1",
      measuredOn: "2026-12-16",
      probedAt: "2026-12-16T03:14:36.978Z",
      source: {
        products: "fixture",
        fleetSnapshot: "fixture",
        probeArtifacts: [],
        catalogCommit: null,
        rule: "fixture",
      },
      summary: { products: 1, documentedEndpoints: 4, paid: 1, free: 1, missing: 1, other: 1 },
      products: [
        {
          name: "sample",
          category: "test",
          priceUsdc: "0.01",
          url: "https://sample.example",
          host: "sample.example",
          path: "/",
          servedAs: "own-host",
          dedicatedHost: "sample.example",
          documentedEndpoints: 4,
          paidEndpointCount: 1,
          freeEndpointCount: 1,
          missingEndpointCount: 1,
          otherEndpointCount: 1,
          endpoints: [
            {
              method: "GET",
              path: "/v1/free",
              resolvedPath: "/v1/free",
              url: "https://sample.example/v1/free",
              status: 200,
              error: null,
              acceptsCount: 0,
              amountMicroUsd: null,
              kind: "free",
            },
            {
              method: "POST",
              path: "/v1/paid",
              resolvedPath: "/v1/paid",
              url: "https://sample.example/v1/paid",
              status: 402,
              error: null,
              acceptsCount: 1,
              amountMicroUsd: 5000,
              kind: "paid",
            },
            {
              method: "GET",
              path: "/v1/missing",
              resolvedPath: "/v1/missing",
              url: "https://sample.example/v1/missing",
              status: 404,
              error: null,
              acceptsCount: 0,
              amountMicroUsd: null,
              kind: "missing",
            },
            {
              method: "GET",
              path: "/v1/broken",
              resolvedPath: "/v1/broken",
              url: "https://sample.example/v1/broken",
              status: 500,
              error: null,
              acceptsCount: 0,
              amountMicroUsd: null,
              kind: "other",
            },
          ],
        },
      ],
    };
    const rendered = renderToStaticMarkup(createElement(ProductEndpointView, { snapshot: fixture }));
    expect(rendered).toContain('data-endpoint-label="free"');
    expect(rendered).toContain("paid $0.005");
    expect(rendered).toContain("missing — HTTP 404");
    expect(rendered).toContain("not classified — HTTP 500");
    expect(rendered).toMatch(/data-product="sample"[^>]*data-paid-endpoint-count="1"/);
  });
});

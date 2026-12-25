import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import SellerPage from "@/app/board-site/seller/[address]/page";
import PayeePage from "@/app/board-site/p/[payee]/page";
import { CertifySellerAction } from "@/components/board-site/CertifySellerAction";
import {
  CERTIFY_SELLER_LABEL,
  INTEL402_SELLER_PRICE,
  INTEL402_SELLER_ROUTE,
  intel402SellerRecordUrl,
} from "@/lib/board-site";
import { sellersFromDirectory } from "@/lib/board-model";
import { readPayeeProfile } from "@/lib/payee-page";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/board", () => ({
  readBoard: async () => ({ ok: false, reason: "test-unreadable", query: "" }),
}));

vi.mock("@/lib/payee-live", () => ({
  readPayeeLiveLookup: async () => ({
    status: "failed",
    reason: "test-unreadable",
    readAt: "2026-12-20T00:00:00Z",
    cached: false,
    rateLimited: false,
    window: null,
    endpoint: null,
    transfers: null,
    totalInWindow: null,
    truncated: false,
  }),
}));

const decode = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#x2014;/g, "—");

describe("#1732 Certify this seller — $0.02 on seller and payee pages", () => {
  const seller = sellersFromDirectory().sellers.find((entry) => entry.host && entry.payees[0])!;

  it("names the $0.02 price and the paid POST route in the helper", () => {
    expect(CERTIFY_SELLER_LABEL).toBe("Certify this seller — $0.02");
    expect(INTEL402_SELLER_PRICE).toBe("$0.02");
    expect(intel402SellerRecordUrl("API.Example.com")).toBe(`${INTEL402_SELLER_ROUTE}?host=api.example.com`);
    expect(intel402SellerRecordUrl(null)).toBe(INTEL402_SELLER_ROUTE);
  });

  it("renders the action for a host, and the bare POST route when no single host is known", () => {
    const hosted = decode(renderToStaticMarkup(createElement(CertifySellerAction, { host: "API.Example.com" })));
    expect(hosted).toContain(CERTIFY_SELLER_LABEL);
    expect(hosted).toContain(`href="${INTEL402_SELLER_ROUTE}?host=api.example.com"`);
    expect(hosted).toContain('data-certify-seller="api.example.com"');
    expect(hosted).toContain("POST");

    const hostless = decode(renderToStaticMarkup(createElement(CertifySellerAction, { host: null })));
    expect(hostless).toContain(CERTIFY_SELLER_LABEL);
    expect(hostless).toContain(`href="${INTEL402_SELLER_ROUTE}"`);
    expect(hostless).toContain('data-certify-seller="route"');
  });

  it("renders the link with the seller host on a fixture seller page", async () => {
    const element = await SellerPage({ params: Promise.resolve({ address: seller.payees[0] }) });
    const html = decode(renderToStaticMarkup(element));
    expect(html).toContain(CERTIFY_SELLER_LABEL);
    expect(html).toContain(`href="${intel402SellerRecordUrl(seller.host)}"`);
    expect(html).toContain(`data-certify-seller="${seller.host}"`);
  });

  it("renders the link on a fixture payee profile page", async () => {
    const singleHostPayee = sellersFromDirectory().sellers.flatMap((entry) =>
      entry.payees.map((payee) => ({ host: entry.host, payee, profile: readPayeeProfile(payee) })),
    ).find((entry) => entry.profile && entry.profile.hosts.length === 1)!;
    const element = await PayeePage({ params: Promise.resolve({ payee: singleHostPayee.payee }) });
    const html = decode(renderToStaticMarkup(element));
    expect(html).toContain(CERTIFY_SELLER_LABEL);
    expect(html).toContain(`href="${intel402SellerRecordUrl(singleHostPayee.profile!.hosts[0].host)}"`);
    expect(html).toContain(`data-certify-seller="${singleHostPayee.profile!.hosts[0].host}"`);
  });

  it("renders the bare POST route on a payee page with no single host, never a guessed host", async () => {
    const unknown = `0x${"9".repeat(40)}`;
    const element = await PayeePage({ params: Promise.resolve({ payee: unknown }) });
    const html = decode(renderToStaticMarkup(element));
    expect(html).toContain(CERTIFY_SELLER_LABEL);
    expect(html).toContain(`href="${INTEL402_SELLER_ROUTE}"`);
    expect(html).toContain('data-certify-seller="route"');
  });
});

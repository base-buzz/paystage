import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CertifySellerAction } from "@/components/board-site/CertifySellerAction";
import { INTEL402_SELLER_DOCS, INTEL402_SELLER_PRICE, intel402SellerUrl } from "@/lib/board-site";

/**
 * #1732 — the paid call where a buyer already is. A fixture renders the action, not the live page: the seller and
 * payee routes read the board and the directory, and this test fixes the link, its host and the $0.02 price.
 */

const render = (host: string | null) => renderToStaticMarkup(createElement(CertifySellerAction, { host }));

describe("#1732 the certify action on the 402board seller and payee pages", () => {
  it("links to the intel402 seller record for the host, with the $0.02 price in the label", () => {
    const markup = render("api.arkm.com");
    expect(markup).toContain('data-certify-seller="api.arkm.com"');
    expect(markup).toContain('href="https://api.paystage.xyz/v1/intel402/seller?host=api.arkm.com"');
    expect(markup).toContain("Certify this seller — $0.02");
    expect(markup).toContain(INTEL402_SELLER_PRICE);
    expect(markup).toContain("POST");
    expect(markup).toContain(INTEL402_SELLER_DOCS);
  });

  it("lower-cases and encodes the host, and builds the record URL", () => {
    expect(intel402SellerUrl("API.Arkm.com")).toBe("https://api.paystage.xyz/v1/intel402/seller?host=api.arkm.com");
    const markup = render("Winner.Example.com");
    expect(markup).toContain('host=winner.example.com');
    expect(markup).not.toContain("Winner.Example.com");
  });

  it("renders the certificate documentation and no per-host record when a payee has no probed host", () => {
    const markup = render(null);
    expect(markup).toContain('data-certify-seller="none"');
    expect(markup).toContain("Certify a seller — $0.02");
    expect(markup).toContain(`href="${INTEL402_SELLER_DOCS}"`);
    expect(markup).not.toContain("/v1/intel402/seller?host=");
    expect(markup).toContain("No probed host is tied to this payee");
  });

  it("the seller page and the payee page both mount the action", () => {
    const seller = readFileSync(new URL("../src/app/board-site/seller/[address]/page.tsx", import.meta.url), "utf8");
    expect(seller).toContain('import { CertifySellerAction } from "@/components/board-site/CertifySellerAction"');
    expect(seller).toContain("<CertifySellerAction host={seller.host} />");

    const payee = readFileSync(new URL("../src/app/board-site/p/[payee]/page.tsx", import.meta.url), "utf8");
    expect(payee).toContain('import { CertifySellerAction } from "@/components/board-site/CertifySellerAction"');
    expect(payee).toContain("held.hosts");
    expect(payee).toContain("<CertifySellerAction host={null} />");
  });
});

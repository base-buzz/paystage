import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Ax1PartnerPlacementPanel } from "@/components/board-site/Ax1PartnerPlacementPanel";
import { AX1_PARTNER_PLACEMENT, partnerBazaarScope, partnerPlacementSentence, placedPartners } from "@/lib/ax1-partner-placement";

/**
 * #1577 — the rendered panel reads its links and statuses back out of the markup.
 *
 * The panel is the surface a reader sees, so the test asserts on the HTML it produces, not on the record it reads:
 * both Base App links and Upshot's AX1 campaign are anchors, and neither partner is shown as an x402 seller or a
 * Bazaar listing.
 */
describe("#1577 the AX1 partner placement panel", () => {
  const html = renderToStaticMarkup(createElement(Ax1PartnerPlacementPanel));

  it("links every Base App page and Upshot's AX1 campaign", () => {
    for (const url of ["https://base.app/app/sport.fun", "https://base.app/app/upshot.cards", "https://base.app/app/upshot.xyz", "https://upshot.cards/sponsor/AX1"]) {
      expect(html).toContain(`href="${url}"`);
    }
  });

  it("says both have no x402 host/payee and are not in the x402 Bazaar", () => {
    expect(html.match(/no x402 host\/payee/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain(`not in Coinbase&#x27;s x402 Bazaar`);
    expect(html).toContain(`${partnerBazaarScope().totalResources.toLocaleString("en-US")} resources`);
  });

  it("never calls a partner an x402 seller", () => {
    for (const segment of html.replace(/<[^>]+>/g, " ").split(/(?<=[.!?])\s+/)) {
      if (!/sport\.fun|Upshot/i.test(segment)) continue;
      const affirmative = segment.replace(/\b(?:no|not|neither|never)\s+(?:an?\s+)?x402\s+(?:host|payee|seller)s?\b/gi, "");
      expect(affirmative, segment).not.toMatch(/\bx402\s+(?:seller|host|payee)\b/i);
    }
  });

  it("renders one row per placed partner, each with its own x402 status", () => {
    for (const partner of placedPartners) {
      expect(html).toContain(`data-partner-placement-row="${partner.name}"`);
      expect(html).toContain(`data-partner-x402-status="${partner.name}"`);
    }
    expect(placedPartners.map((partner) => partner.name)).toEqual(["sport.fun", "Upshot"]);
  });

  it("quotes the Console line and marks the Bazaar half unsupported", () => {
    expect(html).toContain(AX1_PARTNER_PLACEMENT.console.partnerListQuote.replace(/&/g, "&amp;").replace(/'/g, "&#x27;"));
    expect(html).toContain("The x402-Bazaar half of that sentence is not supported for these two names.");
  });

  it("builds the placement sentence without a seller or Bazaar-listing claim", () => {
    for (const partner of placedPartners) {
      const sentence = partnerPlacementSentence(partner);
      expect(sentence).toContain("not an x402 seller");
      expect(sentence).toContain("not listed in Coinbase&#x27;s x402 Bazaar".replace("&#x27;", "'"));
    }
  });
});

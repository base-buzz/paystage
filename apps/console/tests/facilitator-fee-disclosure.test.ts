import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FacilitatorDisclosurePanel } from "@/components/FacilitatorDisclosurePanel";
import DISCLOSURE from "@/lib/facilitator-disclosure.json";
import realMap from "../../../data/exclusions/facilitator-addresses.json";

/**
 * #1777 — the CDP facilitator fee is a seller-side cost, the live CDP settler set is the map's
 * tx-sender join, and both carry their capture dates and the pricing URL beside them.
 */
const CDP_PRICING_URL = "https://docs.cdp.coinbase.com/x402/seller/facilitator.md";
const RETIRED_CDP_SETTER = "0x001ddabba5782ee48842318bd9ff4008647c8d9c";
const LIVE_CDP_SETTER = "0x14fda13953fc30428938e6bf950d036e77214e52";

interface DisclosureRow {
  name: string;
  fee: string;
  feeNote: string;
  feeSourceUrl?: string;
  feeReadOn?: string;
}

describe("the CDP facilitator fee is labelled seller-side with its pricing URL (#1777)", () => {
  const rows = DISCLOSURE.rows as DisclosureRow[];
  const cdp = rows.find((row) => row.name === "Coinbase CDP")!;

  it("marks the CDP fee published, seller-side, deducted at the seller's account and never added to the route price", () => {
    expect(cdp.fee).toBe("published");
    expect(cdp.feeNote).toMatch(/seller-side/i);
    expect(cdp.feeNote).toMatch(/deducted from the seller's CDP account/i);
    expect(cdp.feeNote).toMatch(/never added to the route price/i);
    expect(cdp.feeNote).toMatch(/1,000/);
    expect(cdp.feeNote).toMatch(/\$0\.001/);
  });

  it("carries CDP's pricing URL and read date beside the fee", () => {
    expect(cdp.feeSourceUrl).toBe(CDP_PRICING_URL);
    expect(cdp.feeReadOn).toBe("2026-12-20");
    const markup = renderToStaticMarkup(createElement(FacilitatorDisclosurePanel));
    expect(markup).toContain(CDP_PRICING_URL);
    expect(markup).toContain("seller-side");
    expect(markup).toContain("deducted from the seller");
  });

  it("describes the hosted CDP-settled route's fee as seller-side on the pricing page, with the URL beside it", () => {
    const pricing = readFileSync(new URL("../src/app/pricing/page.tsx", import.meta.url), "utf8");
    expect(pricing).toContain(CDP_PRICING_URL);
    expect(pricing).toMatch(/The CDP fee is seller-side/);
    expect(pricing).toMatch(/hosted 0\.002 USDC route settles through Coinbase CDP/);
    expect(pricing).toMatch(/never added to the route price/);
  });
});

describe("the facilitator map's Coinbase entry is the live 20-signer CDP settler set (#1777)", () => {
  const entries = (realMap as { readOn: string; entries: Array<{ address: string; operator: string; readOn: string }> }).entries;
  const coinbase = entries.filter((entry) => /coinbase/i.test(entry.operator));

  it("uses the 20 exposed live settler addresses, with the 2026-12-20 capture date", () => {
    expect((realMap as { readOn: string }).readOn).toBe("2026-12-20");
    expect(coinbase).toHaveLength(20);
    for (const entry of coinbase) expect(entry.readOn).toBe("2026-12-20");
  });

  it("includes a live settler and omits a retired one", () => {
    const addresses = new Set(coinbase.map((entry) => entry.address.toLowerCase()));
    expect(addresses.has(LIVE_CDP_SETTER)).toBe(true);
    expect(addresses.has(RETIRED_CDP_SETTER)).toBe(false);
  });
});

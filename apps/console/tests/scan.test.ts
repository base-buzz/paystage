import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PayeeLivePanel } from "@/components/board-site/PayeePanels";
import { ScanResultCard } from "@/components/board-site/ScanResults";
import { PAYEE_MARKET } from "@/lib/market-payees";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";
import type { PayeeLiveLookup } from "@/lib/payee-live";
import { heldPayee, parsePriceQuery, scanKindLabel, searchScan } from "@/lib/scan";

/**
 * #1074 — the scan view's safety.
 *
 * The load-bearing assertion is the last one: a listing-only hit and a settlement hit render with different
 * `kind` labels. Without that, a search page is a machine for turning a challenge read into a sales claim.
 */
const marketAddresses = new Set(PAYEE_MARKET.payees.map((row) => row.address.toLowerCase()));
const listingRow = PAYEE_SWEEP.rows.find(
  (row) => (row.payees ?? []).length > 0 && !marketAddresses.has(row.payees[0].toLowerCase()),
);
const settlement = PAYEE_MARKET.payees[0];

describe("#1074 a search returns four labelled kinds", () => {
  it("finds a host as a listing, with its source and date", () => {
    expect(listingRow, "the sweep must hold a listing-only host for this test").toBeTruthy();
    const results = searchScan(listingRow!.host);
    const hit = results.find((result) => result.kind === "host" && result.title === listingRow!.host);
    expect(hit).toBeTruthy();
    expect(hit!.basis).toBe("listing");
    expect(scanKindLabel(hit!)).toBe("host · listing");
    expect(hit!.source.date).toBe(PAYEE_SWEEP.sweepDate);
    expect(hit!.facts.some((fact) => fact.label === "quoted price")).toBe(true);
  });

  it("finds a payee with measured volume as a settlement, with its window", () => {
    expect(settlement).toBeTruthy();
    const hit = searchScan(settlement.address).find((result) => result.kind === "payee");
    expect(hit).toBeTruthy();
    expect(hit!.basis).toBe("settlement");
    expect(scanKindLabel(hit!)).toBe("payee · settlement");
    expect(hit!.href).toBe(`/p/${settlement.address}`);
    expect(hit!.source.date).toBe(PAYEE_SWEEP.sweepDate);
    expect(hit!.source.joinedDate).toBeTruthy();
  });

  it("labels an address we do not hold as not measured, never as zero", () => {
    const unknown = `0x${"1".repeat(40)}`;
    const hit = searchScan(unknown).find((result) => result.kind === "payee");
    expect(hit).toBeTruthy();
    expect(hit!.basis).toBe("not-measured");
    expect(scanKindLabel(hit!)).toBe("payee · not measured");
    expect(hit!.facts.find((fact) => fact.label === "7-day volume")?.value).toBe("not measured");
    expect(hit!.facts.some((fact) => fact.value === "$0.00" || fact.value === "0")).toBe(false);
  });

  it("finds a provider name as a provider listing", () => {
    const named = PROVIDER_RESOURCES.providers.find(
      (record) => record.name && record.name.trim() !== "" && record.name.trim() !== record.host,
    );
    expect(named).toBeTruthy();
    const hit = searchScan(named!.name!.trim()).find((result) => result.kind === "provider");
    expect(hit).toBeTruthy();
    expect(scanKindLabel(hit!)).toBe("provider · listing");
    expect(hit!.facts.some((fact) => fact.label === "payer wallets")).toBe(true);
  });

  it("offers a break at path separators, so a narrow card does not split a path segment at its hyphen", () => {
    const provider = searchScan("ax1").find((result) => result.subtitle?.includes("q-verdict/resource"));
    expect(provider, "the ax1 provider row must carry the q-verdict path").toBeTruthy();
    const html = renderToStaticMarkup(createElement(ScanResultCard, { result: provider! }));
    // Each path segment is an atomic inline block, with `/` as the break point; the hyphen is not one.
    expect(html).toContain('class="scan-path-part"');
    expect(html).toContain("<wbr");
    expect(html.replace(/<[^>]+>/g, "")).toContain("q-verdict/resource");
  });

  it("finds rows at or near a price, without ranking them by income", () => {
    const results = searchScan("$0.002");
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) {
      expect(result.kind).toBe("price");
      expect(scanKindLabel(result)).toBe("price · listing");
      const quoted = result.facts.find((fact) => fact.label === "quoted price")?.value ?? "";
      const value = Number(quoted.replace(/[^0-9.]/g, ""));
      expect(Math.abs(value - 0.002)).toBeLessThanOrEqual(0.002 * 0.05 + 1e-12);
    }
  });

  it("supports cheapest <term> as a price-led search", () => {
    const results = searchScan("cheapest weather");
    expect(results.length).toBeGreaterThan(1);
    const prices = results.map((result) => Number((result.facts.find((fact) => fact.label === "quoted price")?.value ?? "$0").replace(/[^0-9.]/g, "")));
    expect(prices[0]).toBeLessThanOrEqual(prices[prices.length - 1]);
    expect(results.every((result) => result.kind === "price" && result.basis === "listing")).toBe(true);
  });

  it("parses the price spellings a stranger types and refuses hostnames", () => {
    expect(parsePriceQuery("$0.002")).toBe(0.002);
    expect(parsePriceQuery("0.002")).toBe(0.002);
    expect(parsePriceQuery("USD 0.002")).toBe(0.002);
    expect(parsePriceQuery("api.example.com")).toBeNull();
    expect(parsePriceQuery("free")).toBeNull();
  });

  it("returns no result for an unknown term rather than inventing one", () => {
    expect(searchScan("zzzz-not-a-real-provider-zzzz")).toEqual([]);
    expect(searchScan("   ")).toEqual([]);
  });
});

describe("#1074 a listing hit and a settlement hit render different kind labels", () => {
  it("renders host · listing and payee · settlement as distinct DOM labels", () => {
    const listing = searchScan(listingRow!.host).find((result) => result.kind === "host")!;
    const payee = searchScan(settlement.address).find((result) => result.kind === "payee")!;

    const listingHtml = renderToStaticMarkup(createElement(ScanResultCard, { result: listing }));
    const settlementHtml = renderToStaticMarkup(createElement(ScanResultCard, { result: payee }));

    expect(listingHtml).toContain('data-kind-label="host · listing"');
    expect(settlementHtml).toContain('data-kind-label="payee · settlement"');
    expect(listingHtml).not.toContain('data-kind-label="payee · settlement"');
    expect(scanKindLabel(listing)).not.toBe(scanKindLabel(payee));
    // Both print the source and date on the card, not only in a header.
    expect(listingHtml).toMatch(/source: .* — \d{4}-\d{2}-\d{2}/);
    expect(settlementHtml).toMatch(/source: .* — \d{4}-\d{2}-\d{2}/);
  });
});

describe("#1074 the payee page separates held from live", () => {
  it("holds the 7-day figure for a measured payee with both capture dates", () => {
    const held = heldPayee(settlement.address);
    expect(held.market).toBeTruthy();
    expect(held.transferRank).not.toBeNull();
    expect(held.window.sweepDate).toBe(PAYEE_SWEEP.sweepDate);
    expect(held.window.volumeDate).toBeTruthy();
    expect(held.perTransferUsd).not.toBeNull();
  });

  it("prints not measured, not zero, when the capture has no row", () => {
    const held = heldPayee(`0x${"1".repeat(40)}`);
    expect(held.market).toBeNull();
    expect(held.transferRank).toBeNull();
    expect(held.payerSum).toBeNull();
    expect(held.listedHosts).toBe(0);
  });

  it("renders the live payer as a short link with the full address kept in title", () => {
    const payer = `0x${"6".repeat(40)}`;
    const tx = `0x${"ab".repeat(32)}`;
    const live: PayeeLiveLookup = {
      status: "live",
      reason: null,
      readAt: "2026-12-13T00:00:00.000Z",
      cached: false,
      rateLimited: false,
      window: { fromBlock: 100, toBlock: 2_099, blocks: 2_000, approxSeconds: 400 },
      endpoint: "https://mainnet.base.org",
      transfers: [{ tx, block: 1_234, payer, amountUsd: 2 }],
      totalInWindow: 1,
      truncated: false,
    };
    const html = renderToStaticMarkup(createElement(PayeeLivePanel, { lookup: live }));
    expect(html).toContain(`title="${payer}"`);
    expect(html).toContain(`href="https://basescan.org/address/${payer}"`);
    expect(html).toContain("0x66666666…666666");
    // The cell is the short label; a 42-character address is not printed as five wrapped lines again.
    expect(html).not.toContain(`>${payer}</a>`);
  });

  it("renders a failed live lookup as failed and an empty window as empty", () => {
    const base: PayeeLiveLookup = {
      status: "failed",
      reason: "the live lookup timed out after 4000 ms",
      readAt: "2026-12-13T00:00:00.000Z",
      cached: false,
      rateLimited: false,
      window: null,
      endpoint: null,
      transfers: null,
      totalInWindow: null,
      truncated: false,
    };
    const failedHtml = renderToStaticMarkup(createElement(PayeeLivePanel, { lookup: base }));
    expect(failedHtml).toContain('data-live-status="failed"');
    expect(failedHtml).toContain("Lookup failed — not zero.");
    expect(failedHtml).not.toContain("empty window");

    const emptyHtml = renderToStaticMarkup(
      createElement(PayeeLivePanel, {
        lookup: {
          ...base,
          status: "live",
          reason: "the node answered; no USDC transfer to this payee in this block window",
          window: { fromBlock: 100, toBlock: 2_099, blocks: 2_000, approxSeconds: 400 },
          endpoint: "https://mainnet.base.org",
          transfers: [],
          totalInWindow: 0,
        },
      }),
    );
    expect(emptyHtml).toContain('data-live-status="live"');
    expect(emptyHtml).toContain("empty window, not a failed lookup");
    expect(emptyHtml).not.toContain("Lookup failed");
  });
});

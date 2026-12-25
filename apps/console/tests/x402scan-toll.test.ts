import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DiscoveryToll } from "@/components/board-site/DiscoveryToll";
import { X402SCAN_TOLL, formatTollUsd } from "@/lib/x402scan-toll";

/**
 * #1278 — 402board publishes x402scan's measured toll beside our free-index line.
 *
 * The guard is the three ways the sentence can go wrong:
 *
 *  1. a toll without its date, its one payTo and its `eth_getLogs` 180-day method;
 *  2. a hand-typed number rather than the committed chain-scan artefact;
 *  3. a short window treated as a verdict on the model ("dead from three days").
 */
function textOf(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;|&rsquo;|&#x2019;|\u2018|\u2019/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const html = renderToStaticMarkup(createElement(DiscoveryToll));
const text = textOf(createElement(DiscoveryToll));

describe("#1278 the free-index line and the measured paid toll render together", () => {
  it("puts the free index beside x402scan's paid read and its price", () => {
    expect(html).toContain("bs-toll-free");
    expect(html).toContain("bs-toll-paid");
    expect(text).toContain("Our index is free to read");
    expect(text).toContain("x402scan's paid API");
    expect(text).toContain("$0.01 a read");
    expect(text).toContain("toll on the discovery step");
  });

  it("states the measurement date, the method, the single payTo and the 180-day window", () => {
    expect(text).toContain("2026-12-15");
    expect(text).toContain("eth_getLogs over 180 days");
    expect(text).toContain("One payTo");
    expect(text).toContain(X402SCAN_TOLL.payTo);
    expect(text).toContain("7,805 payments from 227 wallets, $80.12");
  });

  it("derives the numbers from the artefact rather than the copy", () => {
    const mutant = { ...X402SCAN_TOLL, transfers180d: 9, distinctWallets: 4, totalUsdc: 0.09 };
    const mutated = textOf(createElement(DiscoveryToll, { toll: mutant }));
    expect(mutated).toContain("9 payments from 4 wallets, $0.09");
    expect(mutated).not.toContain("7,805");
  });

  it("keeps the level apart from a verdict and never calls the model dead", () => {
    expect(text).toContain("not a verdict on the paid-read model");
    expect(text).not.toMatch(/\b(dead|failing|inactive|abandoned)\b/i);
    expect(text).not.toMatch(/opening three days|three-day-old|three days old/i);
  });

  it("guards the committed chain-scan artefact and the corrected recent windows", () => {
    expect(X402SCAN_TOLL.windowDays).toBe(180);
    expect(X402SCAN_TOLL.method).toMatch(/eth_getLogs/);
    expect(X402SCAN_TOLL.method).toMatch(/Base USDC/);
    expect(X402SCAN_TOLL.payTo).toBe("0x2EC4545f96A24876764bF2B04D54E66A1351bE71");
    expect(X402SCAN_TOLL.transfers180d).toBe(7805);
    expect(X402SCAN_TOLL.distinctWallets).toBe(227);
    expect(X402SCAN_TOLL.totalUsdc).toBe(80.12);
    // R385's 3-day slice and R394's 7-day slice, reproduced by the 180-day scan.
    expect(X402SCAN_TOLL.windows.days3).toMatchObject({ transfers3d: 110, distinctWallets: 13, totalUsdc: 1.1 });
    expect(X402SCAN_TOLL.windows.days7).toMatchObject({ transfers7d: 196, distinctWallets: 18, totalUsdc: 1.96 });
    expect(formatTollUsd(1.1)).toBe("$1.10");
  });
});

/**
 * #1395 — the price-band copy states its own denominator and concentration, and a band may not be called
 * "converting" without them.
 *
 * R446's band (`0.25 < cheapestUsd ≤ 1.0`, 2026-12-14 snapshot): 113 hosts, 36 with any payer (31.9%), 115 payers,
 * top 10 hosts 72 payers (62.6%); 3 of the 113 are Base Sepolia-only and none has a payer. These tests pin the
 * sentence to that shape and prove a Base Sepolia-only host cannot enter a mainnet band's activity.
 */
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PriceBandActivityNote } from "@/components/board-site/MarketSections";
import StateOfX402 from "@/app/state-of-x402/page";
import { MARKET } from "@/lib/listings";
import {
  PRICE_BAND,
  assertBandConversionCopy,
  bandConversionViolations,
  isTestnetOnlyListing,
  priceBandActivity,
  priceBandActivitySentence,
  type PriceBandListing,
} from "@/lib/market-series";

const mainnet = (host: string, cheapestUsd: number | null, payers7d = 0): PriceBandListing => ({
  host,
  cheapestUsd,
  payers7d,
  networks: ["eip155:8453"],
});

const sepolia = (host: string, cheapestUsd: number | null, payers7d = 0): PriceBandListing => ({
  host,
  cheapestUsd,
  payers7d,
  networks: ["eip155:84532"],
});

/** The R446 band, reconstructed from its published counts. */
function r446Fixture(): PriceBandListing[] {
  const rows: PriceBandListing[] = [];
  // 36 hosts with a payer, 115 payers; the top ten hold 72 of them.
  const topTen = [9, 8, 8, 8, 7, 7, 7, 6, 6, 6];
  topTen.forEach((payers7d, index) => rows.push(mainnet(`top-${index}.example`, 0.5, payers7d)));
  for (let i = 0; i < 17; i += 1) rows.push(mainnet(`active-2-${i}.example`, 0.5, 2));
  for (let i = 0; i < 9; i += 1) rows.push(mainnet(`active-1-${i}.example`, 0.5, 1));
  // 77 hosts with no payer, three of them Base Sepolia-only.
  for (let i = 0; i < 74; i += 1) rows.push(mainnet(`idle-${i}.example`, 0.5, 0));
  for (let i = 0; i < 3; i += 1) rows.push(sepolia(`sepolia-${i}.example`, 0.5, 0));
  return rows;
}

describe("#1395 price-band activity", () => {
  it("states the 36-of-113 count beside the top-10 share for the R446 band", () => {
    const activity = priceBandActivity(r446Fixture());
    expect(activity.allHosts).toBe(113);
    expect(activity.allHostsWithAnyPayer).toBe(36);
    expect(activity.allAnyPayerShare).toBeCloseTo(36 / 113, 10);
    expect(activity.mainnetHosts).toBe(110);
    expect(activity.hostsWithAnyPayer).toBe(36);
    expect(activity.payers).toBe(115);
    expect(activity.top10Payers).toBe(72);
    expect(activity.top10Share).toBeCloseTo(72 / 115, 10);
    expect(activity.testnetOnlyHosts).toHaveLength(3);

    const sentence = priceBandActivitySentence(activity);
    expect(sentence).toContain("36 of 110 hosts have any payer (32.7%)");
    expect(sentence).toContain("the top 10 hosts hold 72 of 115 payers (62.6%)");
    expect(sentence).toContain("the full band is 36 of 113 hosts with any payer (31.9%)");
    expect(sentence).toContain("Excluded from this band: 3 testnet-only listings (Base Sepolia)");
    expect(bandConversionViolations(sentence, activity)).toEqual([]);
  });

  it("refuses a band described as converting without the hosts-with-any-payer count and the top-10 share", () => {
    const activity = priceBandActivity(r446Fixture());
    const bare = "The $0.25–$1 band converts at 31.9%.";
    expect(bandConversionViolations(bare, activity)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("36 of 113"),
        expect.stringContaining("top-10"),
      ]),
    );
    expect(() => assertBandConversionCopy(bare, activity)).toThrow(/price-band copy refused/);

    const countOnly = "The $0.25–$1 band converts at 31.9%: 36 of 113 hosts have any payer.";
    expect(bandConversionViolations(countOnly, activity)).toEqual(
      expect.arrayContaining([expect.stringContaining("top-10")]),
    );
    expect(() => assertBandConversionCopy(countOnly, activity)).toThrow(/top-10/);
  });

  it("fails a Base Sepolia-only fixture in a mainnet band: it is excluded from activity and the top-10 sum", () => {
    const fixture: PriceBandListing[] = [
      mainnet("main.example", 0.5, 2),
      sepolia("sepolia.example", 0.5, 5),
    ];
    expect(isTestnetOnlyListing(fixture[1]!)).toBe(true);
    const activity = priceBandActivity(fixture);
    expect(activity.allHosts).toBe(2);
    expect(activity.mainnetHosts).toBe(1);
    expect(activity.hostsWithAnyPayer).toBe(1);
    expect(activity.payers).toBe(2);
    expect(activity.top10Payers).toBe(2);
    expect(activity.testnetOnlyHosts).toEqual(["sepolia.example"]);
    expect(activity.testnetOnlyNetworks).toEqual(["eip155:84532"]);
    // If the Sepolia host were counted in the mainnet band, these would move to 2, 2, 7 and 7.
    expect(activity.mainnetHosts).not.toBe(2);
  });

  it("keeps the band bounds exact: 0.25 excluded, 1.0 included", () => {
    const activity = priceBandActivity([
      mainnet("at-quarter.example", 0.25, 1),
      mainnet("at-dollar.example", 1.0, 1),
      mainnet("above.example", 1.01, 1),
      mainnet("unpriced.example", null, 1),
    ]);
    expect(activity.allHosts).toBe(1);
    expect(activity.mainnetHosts).toBe(1);
    expect(PRICE_BAND.lowerUsd).toBe(0.25);
    expect(PRICE_BAND.upperUsd).toBe(1.0);
  });

  it("renders the band line on the market component and the state-of-x402 page", () => {
    const activity = priceBandActivity(MARKET.listings);
    const expected = `${activity.hostsWithAnyPayer} of ${activity.mainnetHosts} hosts have any payer`;
    const market = renderToStaticMarkup(createElement(PriceBandActivityNote));
    const state = renderToStaticMarkup(createElement(StateOfX402));
    for (const html of [market, state]) {
      expect(html).toContain("data-price-band-activity");
      expect(html).toContain(expected);
      expect(html).toContain("top 10 hosts hold");
      expect(html).toMatch(/Excluded from this band: \d+ testnet-only listings? \(Base Sepolia\)/);
    }
  });

  it("prints the committed snapshot's band with its counts, share and exclusions", () => {
    const activity = priceBandActivity(MARKET.listings);
    const sentence = priceBandActivitySentence(activity);
    expect(sentence).toMatch(/\d+ of \d+ hosts have any payer \(\d+\.\d%\)/);
    expect(sentence).toMatch(/the top 10 hosts hold \d+ of \d+ payers \(\d+\.\d%\)/);
    expect(sentence).toMatch(/Excluded from this band: \d+ testnet-only listings? \(Base Sepolia\)/);
    expect(sentence).toMatch(/Across the snapshot, \d+ of [\d,]+ listings advertise a testnet/);
    expect(sentence).toContain(`of ${activity.snapshotListings.toLocaleString("en-US")} listings advertise a testnet`);
    expect(sentence).toContain(`${activity.allHostsWithAnyPayer} of ${activity.allHosts}`);
    expect(bandConversionViolations(sentence, activity)).toEqual([]);
  });
});

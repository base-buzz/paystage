import { describe, expect, it } from "vitest";

import {
  CHAIN_SPLIT,
  LATEST,
  NOT_MEASURED,
  formatChainCell,
  formatPercent,
  formatUsd,
  type ChainSplitSeller,
} from "@/lib/market-chain-split";

/**
 * #691 — the read side cannot turn a gap into a number.
 *
 * The generator and its guard own the arithmetic; this file owns the one presentational rule that can
 * quietly undo it: a `null` per-chain cell must render as `not measured`, never `$0`.
 */
describe("the per-chain split's formatters", () => {
  it("renders a null as not measured, and a real zero as a zero", () => {
    expect(formatUsd(null)).toBe(NOT_MEASURED);
    expect(formatPercent(null)).toBe(NOT_MEASURED);
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatPercent(0)).toBe("0.0%");
  });

  it("gives a multi-chain seller not measured in a cell it does not list", () => {
    const seller = {
      host: "multi.example",
      networks: ["eip155:8453", "eip155:42161"],
      perChain: [
        { chain: "eip155:8453", chainName: "Base", status: "not measured", incomeUsd: null },
        { chain: "eip155:42161", chainName: "Arbitrum", status: "not measured", incomeUsd: null },
      ],
    } as unknown as ChainSplitSeller;
    expect(formatChainCell(seller, "eip155:8453")).toBe(NOT_MEASURED);
    expect(formatChainCell(seller, "eip155:42161")).toBe(NOT_MEASURED);
    expect(formatChainCell(seller, "eip155:137")).toBe(NOT_MEASURED);
  });

  it("publishes a series whose weeks are ascending and whose seller cells agree with their status", () => {
    expect(CHAIN_SPLIT.weeks.length).toBeGreaterThan(0);
    const weeks = CHAIN_SPLIT.weeks.map((week) => week.week);
    expect([...weeks].sort()).toEqual(weeks);
    expect(LATEST).not.toBeNull();
    expect(LATEST?.sellers.length).toBe(50);
    for (const seller of LATEST?.sellers ?? []) {
      for (const cell of seller.perChain) {
        if (seller.status === "counted") expect(cell.incomeUsd).not.toBeNull();
        else expect(cell.incomeUsd).toBeNull();
      }
    }
  });
});

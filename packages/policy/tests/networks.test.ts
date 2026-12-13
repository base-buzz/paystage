import { describe, expect, it } from "vitest";
import { NETWORK_ID, NETWORK_LABELS, networkLabel, networkLine } from "../src/index.js";

/**
 * The CAIP-2 label table is shared by the pass today and the console next; these tests pin the two
 * properties that sharing depends on: one id has one label, and an unknown id is never presented as
 * if the raw string were its name.
 */
describe("@paystage/policy — CAIP-2 network labels", () => {
  it("names the chains the product has seen", () => {
    expect(networkLabel("eip155:8453")).toBe("Base");
    expect(networkLabel("eip155:42161")).toBe("Arbitrum One");
    expect(networkLabel("eip155:137")).toBe("Polygon PoS");
    // Any Solana cluster id is the same chain for display: the suffix names a cluster, not a chain.
    expect(networkLabel("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp")).toBe("Solana");
    expect(networkLabel("solana:*")).toBe("Solana");
    expect(Object.isFrozen(NETWORK_LABELS)).toBe(true);
  });

  it("returns null for an unknown id instead of echoing it as a label", () => {
    expect(networkLabel("eip155:1")).toBeNull();
    expect(networkLabel("eip155:84532")).toBeNull();
    expect(networkLabel("")).toBeNull();
  });

  it("renders no line for absent, empty or non-string input, and no default chain", () => {
    expect(networkLine(undefined)).toBeNull();
    expect(networkLine(null)).toBeNull();
    expect(networkLine([])).toBeNull();
    // A malformed array is treated as absent rather than guessed at.
    expect(networkLine(["", 7 as unknown as string])).toBeNull();
  });

  it("joins known labels and marks an unknown id as unrecognised", () => {
    expect(networkLine(["eip155:8453"])).toBe("Base");
    expect(networkLine(["eip155:8453", "eip155:42161"])).toBe("Base · Arbitrum One");
    expect(networkLine(["eip155:8453", "eip155:1"])).toBe("Base · Unrecognised network (eip155:1)");
    // The raw id is only ever shown inside the explicit "unrecognised" sentence.
    expect(networkLine(["eip155:1"])).not.toBe("eip155:1");
  });

  it("NETWORK_ID accepts CAIP-2 ids and rejects display names and addresses", () => {
    expect(NETWORK_ID.test("eip155:8453")).toBe(true);
    expect(NETWORK_ID.test("eip155:84532")).toBe(true);
    expect(NETWORK_ID.test("solana:*")).toBe(true);
    expect(NETWORK_ID.test("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp")).toBe(true);
    expect(NETWORK_ID.test("Base")).toBe(false);
    expect(NETWORK_ID.test("eip155:")).toBe(false);
    expect(NETWORK_ID.test("eip155:abc")).toBe(false);
    expect(NETWORK_ID.test("0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE")).toBe(false);
  });
});

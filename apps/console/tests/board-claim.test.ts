import { describe, expect, it } from "vitest";
import { CLAIM_MIN_ATOMIC, verifyClaim } from "../src/lib/board-claim";

/**
 * The verifier's job is to refuse (#600). Every case here is a transaction that *looks* like a claim and is not: a hash that is not a hash, a reverted
 * transfer, a payment from the wrong address, a dust transfer, and a transfer to somebody else. The accept case is last, and it is the one that proves the
 * others are not refused for the wrong reason.
 */
const TREASURY = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";
const PAYEE = "0xabf4fabd7c416fb67202e5f9002389fc75e2a9d0";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const addrTopic = (address: string) => `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;

function stubRpc(receipt: unknown) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: receipt }), { status: 200 })) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

const goodLog = (from: string, to: string, amount: bigint) => ({
  address: USDC,
  topics: [TOPIC, addrTopic(from), addrTopic(to)],
  data: `0x${amount.toString(16).padStart(64, "0")}`,
});

describe("a claim is verified on-chain, not asserted", () => {
  it("rejects a string that is not a transaction hash", async () => {
    const result = await verifyClaim("0x1234", PAYEE, TREASURY);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/hash/i);
  });

  it("rejects a transaction that is not mined", async () => {
    const restore = stubRpc(null);
    try {
      expect((await verifyClaim(`0x${"a".repeat(64)}`, PAYEE, TREASURY)).reason).toMatch(/not on Base yet/i);
    } finally {
      restore();
    }
  });

  it("rejects a reverted transaction", async () => {
    const restore = stubRpc({ status: "0x0", logs: [] });
    try {
      expect((await verifyClaim(`0x${"a".repeat(64)}`, PAYEE, TREASURY)).reason).toMatch(/reverted/i);
    } finally {
      restore();
    }
  });

  it("rejects a payment from a different address", async () => {
    const restore = stubRpc({ status: "0x1", logs: [goodLog("0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef", TREASURY, 10_000n)] });
    try {
      const result = await verifyClaim(`0x${"a".repeat(64)}`, PAYEE, TREASURY);
      expect(result.ok).toBe(false);
      expect(result.reason).toMatch(/not from the payee/i);
    } finally {
      restore();
    }
  });

  it("rejects a transfer below a cent", async () => {
    const restore = stubRpc({ status: "0x1", logs: [goodLog(PAYEE, TREASURY, CLAIM_MIN_ATOMIC - 1n)] });
    try {
      expect((await verifyClaim(`0x${"a".repeat(64)}`, PAYEE, TREASURY)).reason).toMatch(/at least 0.01/i);
    } finally {
      restore();
    }
  });

  it("rejects a transfer to somebody else", async () => {
    const restore = stubRpc({ status: "0x1", logs: [goodLog(PAYEE, "0x1111111111111111111111111111111111111111", 10_000n)] });
    try {
      expect((await verifyClaim(`0x${"a".repeat(64)}`, PAYEE, TREASURY)).reason).toMatch(/no USDC transfer/i);
    } finally {
      restore();
    }
  });

  it("accepts exactly one cent from the payee to us", async () => {
    const restore = stubRpc({ status: "0x1", logs: [goodLog(PAYEE, TREASURY, 10_000n)] });
    try {
      const result = await verifyClaim(`0x${"a".repeat(64)}`, PAYEE, TREASURY);
      expect(result.ok).toBe(true);
      expect(result.amountUsdc).toBe("0.01");
    } finally {
      restore();
    }
  });
});

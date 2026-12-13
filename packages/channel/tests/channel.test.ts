import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  readChannel,
  decodeChannelLog,
  BATCH_SETTLEMENT_ADDRESS,
  CHANNEL_EVENT_TOPICS,
  CHANNELS_SELECTOR,
  PENDING_WITHDRAWALS_SELECTOR,
  type JsonRpcClient,
} from "../src/index.js";
import {
  RECORDED_CHANNEL_ID,
  RECORDED_CHANNELS_HEX,
  RECORDED_CHANNEL_CREATED_LOG,
  RECORDED_CLAIMED_LOG,
  RECORDED_PENDING_WITHDRAWALS_HEX,
  RECORDED_SETTLED_LOG,
  SYNTHETIC_PENDING_WITHDRAWALS_HEX,
  VOUCHER_SIGNED_MAX_CLAIMABLE,
} from "./fixtures.js";

interface RecordedCall {
  method: string;
  to: string;
  data: string;
}

function mockRpc(
  channels: string,
  pending: string,
): { client: JsonRpcClient; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const client: JsonRpcClient = {
    async request(method: string, params: unknown[]): Promise<unknown> {
      const call = params[0] as { to: string; data: string };
      calls.push({ method, to: call.to, data: call.data });
      if (method !== "eth_call") throw new Error(`unexpected RPC method ${method}`);
      if (call.data.startsWith(CHANNELS_SELECTOR)) return channels;
      if (call.data.startsWith(PENDING_WITHDRAWALS_SELECTOR)) return pending;
      throw new Error(`unexpected call data ${call.data}`);
    },
  };
  return { client, calls };
}

describe("readChannel against a recorded eth_call", () => {
  it("decodes balance, withdrawRequestedAt, totalClaimed and the pending amount", async () => {
    const { client } = mockRpc(
      RECORDED_CHANNELS_HEX,
      RECORDED_PENDING_WITHDRAWALS_HEX,
    );
    const reading = await readChannel({
      channelId: RECORDED_CHANNEL_ID,
      chain: "eip155:8453",
      client,
    });

    expect(reading.balance).toBe(20_001_600n);
    expect(reading.totalClaimed).toBe(19_958_880n);
    expect(reading.withdrawRequestedAt).toBe(0);
    expect(reading.pendingWithdrawalAmount).toBe(0n);
    expect(reading.expiry).toBeNull();
    expect(reading.raw.channels).toBe(RECORDED_CHANNELS_HEX);
    expect(reading.raw.pendingWithdrawals).toBe(RECORDED_PENDING_WITHDRAWALS_HEX);
    expect(reading.contract).toBe(BATCH_SETTLEMENT_ADDRESS.toLowerCase());
    expect(reading.network).toBe("eip155:8453");
  });

  it("returns signedMaxClaimable as null and says why, because it is not on chain", async () => {
    const { client } = mockRpc(
      RECORDED_CHANNELS_HEX,
      RECORDED_PENDING_WITHDRAWALS_HEX,
    );
    const reading = await readChannel({
      channelId: RECORDED_CHANNEL_ID,
      chain: 8453,
      client,
    });

    expect(reading.signedMaxClaimable).toBeNull();
    expect(reading.unavailable.join(" ")).toContain("off-chain cumulative voucher");
  });

  it("uses a supplied voucher value for signedMaxClaimable without claiming it came from the chain", async () => {
    const { client } = mockRpc(
      RECORDED_CHANNELS_HEX,
      RECORDED_PENDING_WITHDRAWALS_HEX,
    );
    const reading = await readChannel({
      channelId: RECORDED_CHANNEL_ID,
      chain: "base",
      client,
      signedMaxClaimable: VOUCHER_SIGNED_MAX_CLAIMABLE,
    });

    expect(reading.signedMaxClaimable).toBe(25_000_000n);
    expect(reading.unavailable).toEqual([]);
  });

  it("calls only the two view selectors, with eth_call, at the configured contract", async () => {
    const { client, calls } = mockRpc(
      RECORDED_CHANNELS_HEX,
      RECORDED_PENDING_WITHDRAWALS_HEX,
    );
    await readChannel({
      channelId: RECORDED_CHANNEL_ID,
      chain: "eip155:8453",
      client,
    });

    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.method === "eth_call")).toBe(true);
    expect(calls[0].data).toBe(`${CHANNELS_SELECTOR}${RECORDED_CHANNEL_ID.slice(2)}`);
    expect(calls[1].data).toBe(
      `${PENDING_WITHDRAWALS_SELECTOR}${RECORDED_CHANNEL_ID.slice(2)}`,
    );
    expect(calls[0].to).toBe(BATCH_SETTLEMENT_ADDRESS.toLowerCase());
  });

  it("computes expiry from a SYNTHETIC pending withdrawal and a supplied withdraw delay", async () => {
    const { client } = mockRpc(
      RECORDED_CHANNELS_HEX,
      SYNTHETIC_PENDING_WITHDRAWALS_HEX,
    );
    const reading = await readChannel({
      channelId: RECORDED_CHANNEL_ID,
      chain: "eip155:8453",
      client,
      withdrawDelay: 86_400,
    });

    expect(reading.withdrawRequestedAt).toBe(1_700_000_000);
    expect(reading.pendingWithdrawalAmount).toBe(5_000_000n);
    expect(reading.expiry).toBe(1_700_086_400);
  });

  it("says expiry is unavailable when a withdrawal is pending but the delay is unknown", async () => {
    const { client } = mockRpc(
      RECORDED_CHANNELS_HEX,
      SYNTHETIC_PENDING_WITHDRAWALS_HEX,
    );
    const reading = await readChannel({
      channelId: RECORDED_CHANNEL_ID,
      chain: "eip155:8453",
      client,
    });

    expect(reading.expiry).toBeNull();
    expect(reading.unavailable.join(" ")).toContain("withdrawDelay");
  });

  it("rejects malformed inputs before any RPC call", async () => {
    const { client, calls } = mockRpc(
      RECORDED_CHANNELS_HEX,
      RECORDED_PENDING_WITHDRAWALS_HEX,
    );
    await expect(
      readChannel({ channelId: "0x1234", chain: "eip155:8453", client }),
    ).rejects.toThrow(/channelId/);
    await expect(
      readChannel({
        channelId: RECORDED_CHANNEL_ID,
        chain: "eip155:1",
        client,
      }),
    ).rejects.toThrow(/Unsupported chain/);
    expect(calls).toHaveLength(0);
  });

  it("rejects an empty eth_call result instead of decoding zeroes", async () => {
    const { client } = mockRpc("0x", "0x");
    await expect(
      readChannel({
        channelId: RECORDED_CHANNEL_ID,
        chain: "eip155:8453",
        client,
      }),
    ).rejects.toThrow(/empty data/);
  });
});

/**
 * Crude but honest: the safety claim is that this package has no signing or
 * sending path. Scan the source for the words that would create one.
 */
describe("no write path", () => {
  const readAll = (relative: string): string => {
    const dir = fileURLToPath(new URL(relative, import.meta.url));
    return readdirSync(dir)
      .filter((name) => /\.(ts|mjs|js)$/.test(name))
      .map((name) => readFileSync(join(dir, name), "utf8"))
      .join("\n");
  };
  const source = [readAll("../src/"), readAll("../scripts/")].join("\n");

  const forbidden = [
    "walletClient",
    "writeContract",
    "sendTransaction",
    "sendRawTransaction",
    "privateKey",
    "private_key",
    "mnemonic",
    "signTypedData",
    "signMessage",
    "signTransaction",
    "eth_sendTransaction",
    "eth_sign",
  ];

  it("contains none of the signing/sending identifiers", () => {
    const hits = forbidden.filter((token) => source.includes(token));
    expect(hits).toEqual([]);
  });

  it("declares no runtime dependency that could sign", () => {
    const pkg = JSON.parse(
      readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
    ) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies ?? {}).toEqual({});
  });
});

/**
 * The decoder is the read-only half of the batch-settlement proposal: a third
 * party must be able to take a transaction's logs, find the channel and the
 * claim amount, and check them without trusting the facilitator.
 */
describe("decodeChannelLog against recorded Base logs", () => {
  it("decodes ChannelCreated into the full channel config", () => {
    const event = decodeChannelLog(RECORDED_CHANNEL_CREATED_LOG);
    expect(event).not.toBeNull();
    if (event?.type !== "ChannelCreated") throw new Error("wrong event type");
    expect(event.channelId).toBe(
      "0xc55b3c2707fc7459048b6296b6f967aed7e9c3a7ec5e975ea47cbf64809150a3",
    );
    expect(event.config.receiver).toBe(
      "0x52e29e0d2aa49bfbfc548c0a9f2196f4aa51f3ea",
    );
    expect(event.config.receiverAuthorizer).toBe(
      "0x11df9f6280632ab8f12926b3f569e493eaecf81b",
    );
    expect(event.config.token).toBe(
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
    expect(event.config.withdrawDelay).toBe(86_400);
    expect(event.blockNumber).toBe(67_033_349);
    expect(event.transactionHash).toBe(
      "0xf6015e53499066dc8cbec949d387c2ef010ca29a4bd35dec658b20f34e1e7184",
    );
  });

  it("decodes Claimed into channelId, sender and cumulative amounts", () => {
    const event = decodeChannelLog(RECORDED_CLAIMED_LOG);
    expect(event).not.toBeNull();
    if (event?.type !== "Claimed") throw new Error("wrong event type");
    expect(event.channelId).toBe(
      "0xc55b3c2707fc7459048b6296b6f967aed7e9c3a7ec5e975ea47cbf64809150a3",
    );
    expect(event.sender).toBe("0xca5e87f82b3fa093800e6ad67d621a427d79c70d");
    expect(event.claimAmount).toBe(1000n);
    expect(event.newTotalClaimed).toBe(1000n);
    expect(event.blockNumber).toBe(67_033_359);
  });

  it("decodes Settled into receiver, token, sender and amount", () => {
    const event = decodeChannelLog(RECORDED_SETTLED_LOG);
    expect(event).not.toBeNull();
    if (event?.type !== "Settled") throw new Error("wrong event type");
    expect(event.receiver).toBe(
      "0x52e29e0d2aa49bfbfc548c0a9f2196f4aa51f3ea",
    );
    expect(event.token).toBe(
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
    expect(event.sender).toBe("0x772003a2e9c2ccc8af956870a37a66f64f8cec38");
    expect(event.amount).toBe(1000n);
    expect(event.blockNumber).toBe(67_033_362);
  });

  it("returns null for a log from another contract event instead of guessing", () => {
    expect(
      decodeChannelLog({
        address: BATCH_SETTLEMENT_ADDRESS,
        topics: [
          "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
        ],
        data: "0x",
      }),
    ).toBeNull();
  });

  it("rejects a log whose topics or data are short", () => {
    expect(() =>
      decodeChannelLog({
        address: BATCH_SETTLEMENT_ADDRESS,
        topics: [CHANNEL_EVENT_TOPICS.Settled],
        data: "0x",
      }),
    ).toThrow(/missing indexed topic/);
    expect(() =>
      decodeChannelLog({
        address: BATCH_SETTLEMENT_ADDRESS,
        topics: [
          CHANNEL_EVENT_TOPICS.Claimed,
          RECORDED_CHANNEL_ID,
          "0x000000000000000000000000ca5e87f82b3fa093800e6ad67d621a427d79c70d",
        ],
        data: "0x",
      }),
    ).toThrow(/data word/);
  });

  it("covers every topic the constants expose", () => {
    for (const topic of Object.values(CHANNEL_EVENT_TOPICS)) {
      expect(typeof topic).toBe("string");
      expect(topic).toMatch(/^0x[0-9a-f]{64}$/);
    }
    expect(Object.keys(CHANNEL_EVENT_TOPICS)).toHaveLength(8);
  });
});

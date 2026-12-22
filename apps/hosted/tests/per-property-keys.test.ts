/**
 * #1636 — the key wired into intel402's per-key preview and over-limit answer.
 *
 * The preview allowance is 20/day per key account; when it is spent the answer is x402
 * (the key never makes a paid route free), and the 402 identifies the key whose allowance was
 * spent and says the key is identity, not payment.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { hashApiKey, type ApiKeyAccount, type ApiKeyStore, type ApiKeyUsageRecord } from "../src/api-keys.js";
import { resetFreeTierBuckets, INTEL402_FREE_DAILY_LIMIT } from "../src/free-tier.js";

const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  INTEL402_FREE_MODE: "1",
};

const ACCOUNTS: Array<ApiKeyAccount & { key: string }> = [
  {
    id: "a1a1a1a1a1a1a1a1a1a1a1a1",
    key: "psk_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    owner_address: null,
    property: "intel402.xyz",
    name: "intel-key-a",
    key_prefix: "psk_aaaaaaaa",
    created_at: "2026-12-18T00:00:00.000Z",
    claimed_at: null,
    revoked_at: null,
  },
  {
    id: "b1b1b1b1b1b1b1b1b1b1b1b1",
    key: "psk_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    owner_address: "0x1111111111111111111111111111111111111111",
    property: "intel402.xyz",
    name: "intel-key-b",
    key_prefix: "psk_bbbbbbbb",
    created_at: "2026-12-18T00:00:00.000Z",
    claimed_at: "2026-12-18T00:05:00.000Z",
    revoked_at: null,
  },
];

const byHash = new Map<string, ApiKeyAccount>();
const usage: ApiKeyUsageRecord[] = [];
const store: ApiKeyStore = {
  async findByKeyHash(hash: string) {
    const found = byHash.get(hash);
    return found ? { ...found } : null;
  },
  async recordUsage(record) {
    usage.push(record);
  },
};

function mockFacilitatorClient() {
  return {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: vi.fn(),
    settle: vi.fn(),
    list: vi.fn().mockResolvedValue({ items: [] }),
  };
}

function post(app: ReturnType<typeof createApp>, key: string, ip: string) {
  return app.request(
    "/v1/intel402/seller?host=api.exa.ai",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
        "cf-connecting-ip": ip,
      },
    },
    baseEnv as never,
  );
}

describe("#1636 intel402 keyed preview", () => {
  beforeEach(async () => {
    resetFreeTierBuckets();
    byHash.clear();
    usage.length = 0;
    for (const account of ACCOUNTS) {
      const { key, ...row } = account;
      byHash.set(await hashApiKey(key), row);
    }
  });

  it("counts the 20/day preview per key, labels the key and says it is identity, not payment", async () => {
    const app = createApp(baseEnv as never, {
      facilitatorClient: mockFacilitatorClient() as never,
      apiKeyStore: store,
    });
    const keyA = ACCOUNTS[0]!.key;
    const keyB = ACCOUNTS[1]!.key;

    for (let i = 0; i < INTEL402_FREE_DAILY_LIMIT; i += 1) {
      const res = await post(app, keyA, "203.0.113.10");
      expect(res.status, `preview ${i}`).toBe(200);
      expect(res.headers.get("x-intel402-limit-scope")).toBe("key");
      expect(res.headers.get("x-paystage-key-prefix")).toBe("psk_aaaaaaaa");
      const body = (await res.json()) as {
        free_preview: { scope: string; key_prefix: string; identity_not_payment: string; note: string };
      };
      expect(body.free_preview.scope).toBe("key_account");
      expect(body.free_preview.key_prefix).toBe("psk_aaaaaaaa");
      expect(body.free_preview.identity_not_payment).toMatch(/identity.*not payment/i);
      expect(body.free_preview.note).toContain("paid route returns the same answer with a receipt");
    }

    // Over the allowance the key gets the x402 challenge, not a keyed bypass; the answer names the key.
    const over = await post(app, keyA, "203.0.113.10");
    expect(over.status).toBe(402);
    expect(over.headers.get("x-intel402-mode")).toBe("keyed");
    expect(over.headers.get("x-intel402-limit-scope")).toBe("key");
    expect(over.headers.get("x-intel402-remaining")).toBe("0");
    expect(over.headers.get("x-paystage-free-tier")).toBe("exhausted");
    expect(over.headers.get("x-paystage-key-prefix")).toBe("psk_aaaaaaaa");
    const overBody = (await over.json()) as {
      free_preview: {
        limited: boolean;
        scope: string;
        key_prefix: string;
        limit_per_day: number;
        remaining_today: number;
        identity_not_payment: string;
      };
    };
    expect(overBody.free_preview.limited).toBe(true);
    expect(overBody.free_preview.scope).toBe("key_account");
    expect(overBody.free_preview.key_prefix).toBe("psk_aaaaaaaa");
    expect(overBody.free_preview.limit_per_day).toBe(INTEL402_FREE_DAILY_LIMIT);
    expect(overBody.free_preview.remaining_today).toBe(0);
    expect(overBody.free_preview.identity_not_payment).toMatch(/identity.*not payment/i);

    // A second key still has its own 20 preview calls — the cap is per key, not per IP.
    const other = await post(app, keyB, "203.0.113.10");
    expect(other.status).toBe(200);
    expect(other.headers.get("x-paystage-key-prefix")).toBe("psk_bbbbbbbb");

    // The key was recorded as usage for each call, and the over-limit call is payment_required.
    expect(usage.some((row) => row.account_id === ACCOUNTS[0]!.id && row.decision === "payment_required")).toBe(true);
  });

  it("keeps the unkeyed per-IP preview's 429 cap unchanged", async () => {
    const app = createApp(baseEnv as never, {
      facilitatorClient: mockFacilitatorClient() as never,
      apiKeyStore: store,
    });
    const headers = { "cf-connecting-ip": "203.0.113.99" };
    for (let i = 0; i < INTEL402_FREE_DAILY_LIMIT; i += 1) {
      const res = await app.request(
        `/v1/intel402/seller?host=api.exa.ai&i=${i}`,
        { method: "POST", headers },
        baseEnv as never,
      );
      expect(res.status).toBe(200);
    }
    const over = await app.request(
      "/v1/intel402/seller?host=api.exa.ai",
      { method: "POST", headers },
      baseEnv as never,
    );
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ error: "free_cap", free_preview: true });
  });
});

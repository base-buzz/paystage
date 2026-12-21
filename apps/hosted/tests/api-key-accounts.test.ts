/**
 * #1631 — the fixture with an anonymous key, a claimed key and an over-allowance call.
 *
 * The fixture is `tests/fixtures/api-key-accounts/cases.json`; it is also mirrored in the ops
 * check `bin/check-1631-api-key-accounts.mjs`. The cases run against the real Hono app with an
 * in-memory key store, so the auth middleware, the free-tier counter, the x402 gate and the
 * per-key usage writer are all exercised together.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { hashApiKey, type ApiKeyAccount, type ApiKeyStore, type ApiKeyUsageRecord } from "../src/api-keys.js";
import { resetFreeTierBuckets } from "../src/free-tier.js";
import { resetPaidQuota } from "../src/paid-quota.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(resolve(HERE, "fixtures/api-key-accounts/cases.json"), "utf8"),
) as {
  allowancePerDay: number;
  accounts: Array<ApiKeyAccount & { key: string }>;
  cases: Array<{
    name: string;
    account?: string;
    rawKey?: string;
    ip: string;
    prefillNoKey?: number;
    path: string;
    body?: unknown;
    expectStatus: number;
    expectFreeTier?: string;
    expectError?: string;
    expectUsageDecision?: string;
    expectUsage?: boolean;
  }>;
};

const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_DAILY_LIMIT: String(fixture.allowancePerDay),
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

const validBody = {
  payment_required: {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: "eip155:84532",
        amount: "2000",
        payTo: FAKE_PAYTO,
        maxTimeoutSeconds: 60,
        asset: USDC,
      },
    ],
  },
  policy: {
    version: 1,
    max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [FAKE_PAYTO],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:84532" }],
    allowed_networks: ["eip155:84532"],
    max_timeout_seconds: 300,
    unknown_payee: "review",
  },
};

const keysByAccount = new Map<string, string>();
const accountsByHash = new Map<string, ApiKeyAccount>();
const usage: ApiKeyUsageRecord[] = [];
const store: ApiKeyStore = {
  async findByKeyHash(hash: string) {
    const found = accountsByHash.get(hash);
    return found ? { ...found } : null;
  },
  async recordUsage(record: ApiKeyUsageRecord) {
    usage.push(record);
  },
};

async function prepareStore() {
  accountsByHash.clear();
  keysByAccount.clear();
  usage.length = 0;
  for (const account of fixture.accounts) {
    const { key, ...row } = account;
    keysByAccount.set(account.id, key);
    accountsByHash.set(await hashApiKey(key), row);
  }
}

describe("#1631 API key accounts fixture", () => {
  beforeEach(async () => {
    resetFreeTierBuckets();
    resetPaidQuota();
    await prepareStore();
  });

  it("runs every fixture case: anonymous key, claimed key, over allowance and paid routes", async () => {
    const app = createApp(baseEnv as never, {
      facilitatorClient: mockFacilitatorClient() as never,
      apiKeyStore: store,
    });
    const usageBefore = new Map<string, number>();

    const post = async (path: string, ip: string, headers: Record<string, string>, body: unknown) =>
      app.request(
        path,
        {
          method: "POST",
          headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...headers },
          body: JSON.stringify(body ?? validBody),
        },
        baseEnv as never,
      );

    for (const testCase of fixture.cases) {
      const before = usage.length;

      for (let i = 0; i < (testCase.prefillNoKey ?? 0); i += 1) {
        const pre = await post(testCase.path, testCase.ip, {}, validBody);
        expect([200, 402], `${testCase.name} prefill #${i}`).toContain(pre.status);
        if (pre.status === 200) expect(pre.headers.get("x-paystage-free-tier")).toBe("free");
      }

      const key = testCase.rawKey ?? (testCase.account ? keysByAccount.get(testCase.account) : undefined);
      if (testCase.account && !key) throw new Error(`fixture named unknown account ${testCase.account}`);
      const headers: Record<string, string> = {};
      if (key) headers.authorization = `Bearer ${key}`;

      const res = await post(testCase.path, testCase.ip, headers, testCase.body);
      expect(res.status, testCase.name).toBe(testCase.expectStatus);
      if (testCase.expectFreeTier) {
        expect(res.headers.get("x-paystage-free-tier"), testCase.name).toBe(testCase.expectFreeTier);
      }
      if (testCase.expectError) {
        const errorBody = (await res.json()) as { error?: string };
        expect(errorBody.error, testCase.name).toBe(testCase.expectError);
      }
      if (key && testCase.expectUsage !== false) {
        expect(res.headers.get("x-paystage-key-prefix"), testCase.name).toBeTruthy();
      }

      const added = usage.slice(before);
      if (testCase.expectUsage === false) {
        expect(added, testCase.name).toHaveLength(0);
      } else if (testCase.expectUsageDecision) {
        expect(added, testCase.name).toHaveLength(1);
        expect(added[0], testCase.name).toMatchObject({
          account_id: testCase.account,
          path: testCase.path,
          method: "POST",
          status: testCase.expectStatus,
          decision: testCase.expectUsageDecision,
        });
        expect(added[0]!.key_prefix).toBe(`psk_${key!.slice(4, 12)}`);
      }
      usageBefore.set(testCase.name, before);
    }
  });

  it("authenticates a paid /v1 call carrying both the key and an x402 payment", async () => {
    const PAYER = "0x00000000000000000000000000000000000000A1";
    const facilitator = {
      getSupported: vi.fn().mockResolvedValue({
        kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
      }),
      verify: vi.fn().mockResolvedValue({ isValid: true, payer: PAYER }),
      settle: vi.fn().mockResolvedValue({
        success: true,
        transaction: `0x${"ab".repeat(32)}`,
        network: "eip155:84532",
        payer: PAYER,
      }),
    };
    const env = { ...baseEnv, FREE_TIER_ENABLED: "false" };
    const app = createApp(env as never, {
      facilitatorClient: facilitator as never,
      apiKeyStore: store,
    });
    const key = keysByAccount.get("b1b1b1b1b1b1b1b1b1b1b1b1") as string;
    const challenge = await app.request(
      "/v1/evaluate_mcp_payment",
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify(validBody),
      },
      env as never,
    );
    expect(challenge.status).toBe(402);
    // The challenge itself is a keyed call and recorded usage too; count only the settled retry below.
    usage.length = 0;
    const decoded = JSON.parse(
      Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
    ) as { accepts: unknown[] };
    const paymentHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: decoded.accepts[0],
        payload: { authorization: { from: PAYER }, signature: `0x${"22".repeat(65)}` },
      }),
    ).toString("base64");

    const paid = await app.request(
      "/v1/evaluate_mcp_payment",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
          "payment-signature": paymentHeader,
        },
        body: JSON.stringify(validBody),
      },
      env as never,
    );
    expect(paid.status).toBe(200);
    expect(paid.headers.get("x-paystage-key-prefix")).toBe("psk_bbbbbbbb");
    expect(facilitator.settle).toHaveBeenCalledTimes(1);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      account_id: "b1b1b1b1b1b1b1b1b1b1b1b1",
      key_prefix: "psk_bbbbbbbb",
      path: "/v1/evaluate_mcp_payment",
      status: 200,
      decision: "paid",
    });
  });

  it("fails closed with 503 when the key store is unavailable", async () => {
    const app = createApp(baseEnv as never, {
      facilitatorClient: mockFacilitatorClient() as never,
      apiKeyStore: null,
    });
    const res = await app.request(
      "/v1/evaluate_mcp_payment",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.90",
          authorization: `Bearer ${keysByAccount.get("b1b1b1b1b1b1b1b1b1b1b1b1")}`,
        },
        body: JSON.stringify(validBody),
      },
      baseEnv as never,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "api_key_store_unavailable" });
  });

  it("refuses a key when store lookup throws instead of admitting the request", async () => {
    const app = createApp(baseEnv as never, {
      facilitatorClient: mockFacilitatorClient() as never,
      apiKeyStore: {
        async findByKeyHash() {
          throw new Error("supabase down");
        },
        async recordUsage() {},
      },
    });
    const res = await app.request(
      "/v1/evaluate_mcp_payment",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.91",
          authorization: `Bearer ${keysByAccount.get("b1b1b1b1b1b1b1b1b1b1b1b1")}`,
        },
        body: JSON.stringify(validBody),
      },
      baseEnv as never,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "api_key_store_unavailable" });
  });

  it("keeps a no-key caller on the original per-IP counter", async () => {
    const app = createApp(baseEnv as never, {
      facilitatorClient: mockFacilitatorClient() as never,
      apiKeyStore: store,
    });
    const call = () =>
      app.request(
        "/v1/evaluate_mcp_payment",
        {
          method: "POST",
          headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.70" },
          body: JSON.stringify(validBody),
        },
        baseEnv as never,
      );
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const over = await call();
    expect(over.status).toBe(402);
    expect(over.headers.get("x-paystage-free-tier")).toBe("exhausted");
    expect(usage).toHaveLength(0);
  });
});

/**
 * #1638 — the free, keyed x402 data ask endpoint.
 *
 * The eval set is `tests/fixtures/intel402-ask/questions.json` (the same cases are mirrored in the
 * ops guard). Each case is a natural-language question expected to be answered only from the
 * committed snapshot, with citations and dates; unknown hosts and unnamed sellers must not
 * produce an invented seller or price. The key-gate tests prove the endpoint is free, requires a
 * psk_ key, and writes one usage row per keyed call (per key account).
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
  readFileSync(resolve(HERE, "fixtures/intel402-ask/questions.json"), "utf8"),
) as {
  row: number;
  snapshot: { id: string; verified_on: string };
  questions: Array<{
    id: string;
    question: string;
    expectStatus: number;
    expectHost?: string;
    expectError?: string;
    expectFound?: boolean;
    expectIntents?: string[];
    expectFacts?: Record<string, unknown>;
    expectFactIncludes?: Array<{ field: string; contains: string }>;
    expectFactsAbsent?: string[];
    expectFactsEmpty?: boolean;
    expectCitationTypes?: string[];
    expectCitationIncludes?: Array<{
      type: string;
      refPrefix?: string;
      resourceContains?: string;
      date?: string;
    }>;
    answerContains?: string[];
    answerMustNotContain?: string[];
    answerMustNotMatch?: string[];
  }>;
};

const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_DAILY_LIMIT: "1000",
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

const ACCOUNT_A_KEY = `psk_${"a".repeat(48)}`;
const ACCOUNT_B_KEY = `psk_${"b".repeat(48)}`;
const REVOKED_KEY = `psk_${"c".repeat(48)}`;
const accounts: Array<ApiKeyAccount & { key: string }> = [
  {
    id: "a".repeat(24),
    owner_address: null,
    property: "intel402.xyz",
    name: "ask-key-a",
    key_prefix: `psk_${ACCOUNT_A_KEY.slice(4, 12)}`,
    created_at: "2026-12-18T00:00:00.000Z",
    claimed_at: null,
    revoked_at: null,
    key: ACCOUNT_A_KEY,
  },
  {
    id: "b".repeat(24),
    owner_address: null,
    property: "intel402.xyz",
    name: "ask-key-b",
    key_prefix: `psk_${ACCOUNT_B_KEY.slice(4, 12)}`,
    created_at: "2026-12-18T00:00:00.000Z",
    claimed_at: null,
    revoked_at: null,
    key: ACCOUNT_B_KEY,
  },
  {
    id: "c".repeat(24),
    owner_address: null,
    property: "intel402.xyz",
    name: "ask-key-revoked",
    key_prefix: `psk_${REVOKED_KEY.slice(4, 12)}`,
    created_at: "2026-12-18T00:00:00.000Z",
    claimed_at: null,
    revoked_at: "2026-12-18T01:00:00.000Z",
    key: REVOKED_KEY,
  },
];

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
  usage.length = 0;
  for (const account of accounts) {
    const { key, ...row } = account;
    accountsByHash.set(await hashApiKey(key), row);
  }
}

function appWith(storeOverride: ApiKeyStore | null = store) {
  return createApp(baseEnv as never, {
    facilitatorClient: mockFacilitatorClient() as never,
    apiKeyStore: storeOverride,
  });
}

async function ask(
  app: ReturnType<typeof createApp>,
  question: unknown,
  headers: Record<string, string> = { authorization: `Bearer ${ACCOUNT_A_KEY}` },
) {
  return app.request(
    "/v1/intel402/ask",
    {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.44", ...headers },
      body: JSON.stringify({ question }),
    },
    baseEnv as never,
  );
}

type AskBody = {
  found: boolean;
  host?: string;
  intents?: string[];
  error?: string;
  answer: string;
  facts: Array<{ field: string; value: unknown; date: string; source: string }>;
  citations: Array<{
    type: string;
    ref: string;
    date: string;
    as_of?: string;
    resource?: string;
    fields?: string[];
  }>;
  dates?: { as_of?: string; snapshot?: string; snapshot_generated_at?: string };
  snapshot?: { as_of?: string; date?: string; generated_at?: string };
  model: { runtime_llm: boolean };
  key: { required: boolean; free: boolean; key_prefix: string; usage_scope: string };
};

function factValuesDeep(value: unknown, out: Array<number | string> = []): Array<number | string> {
  if (typeof value === "number" || typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) factValuesDeep(item, out);
  else if (value && typeof value === "object") for (const item of Object.values(value)) factValuesDeep(item, out);
  return out;
}

describe("#1638 x402 data ask endpoint", () => {
  beforeEach(async () => {
    resetFreeTierBuckets();
    resetPaidQuota();
    await prepareStore();
  });

  it("passes the natural-language eval set with citations, dates and no invented sellers or prices", async () => {
    const app = appWith();
    for (const testCase of fixture.questions) {
      const res = await ask(app, testCase.question);
      expect(res.status, testCase.id).toBe(testCase.expectStatus);
      const body = (await res.json()) as AskBody;
      expect(res.headers.get("x-intel402-mode"), testCase.id).toBe("free");
      if (testCase.expectError) expect(body.error, testCase.id).toBe(testCase.expectError);
      if (testCase.expectHost) expect(body.host, testCase.id).toBe(testCase.expectHost);
      if (testCase.expectFound !== undefined) expect(body.found, testCase.id).toBe(testCase.expectFound);
      if (testCase.expectIntents) expect(body.intents, testCase.id).toEqual(testCase.expectIntents);
      if (testCase.expectFactsEmpty) expect(body.facts, testCase.id).toEqual([]);
      for (const [field, expected] of Object.entries(testCase.expectFacts ?? {})) {
        const found = body.facts.find((fact) => fact.field === field);
        expect(found, `${testCase.id}: fact ${field}`).toBeTruthy();
        expect(found!.value, `${testCase.id}: fact ${field}`).toEqual(expected);
      }
      for (const check of testCase.expectFactIncludes ?? []) {
        const found = body.facts.find((fact) => fact.field === check.field);
        expect(found, `${testCase.id}: fact ${check.field}`).toBeTruthy();
        expect(JSON.stringify(found!.value), `${testCase.id}: fact ${check.field} includes ${check.contains}`).toContain(
          check.contains,
        );
      }
      for (const field of testCase.expectFactsAbsent ?? []) {
        expect(
          body.facts.some((fact) => fact.field === field),
          `${testCase.id}: fact ${field} should be absent`,
        ).toBe(false);
      }
      for (const type of testCase.expectCitationTypes ?? []) {
        expect(
          body.citations.some((citation) => citation.type === type),
          `${testCase.id}: citation ${type}`,
        ).toBe(true);
      }
      for (const expected of testCase.expectCitationIncludes ?? []) {
        const found = body.citations.find((citation) => citation.type === expected.type);
        expect(found, `${testCase.id}: citation ${expected.type}`).toBeTruthy();
        if (expected.refPrefix) expect(found!.ref.startsWith(expected.refPrefix), testCase.id).toBe(true);
        if (expected.resourceContains) expect(found!.resource ?? "", testCase.id).toContain(expected.resourceContains);
        if (expected.date) expect(found!.date, testCase.id).toBe(expected.date);
      }
      /* Every answer cites the snapshot with its date as the first citation, and the one date is as_of. */
      expect(body.citations[0]?.type, testCase.id).toBe("snapshot");
      expect(body.citations[0]?.date, testCase.id).toBe(fixture.snapshot.verified_on);
      expect(body.citations[0]?.as_of, testCase.id).toBe(fixture.snapshot.verified_on);
      expect(body.dates?.as_of, testCase.id).toBe(fixture.snapshot.verified_on);
      expect(body.snapshot?.as_of, testCase.id).toBe(fixture.snapshot.verified_on);
      for (const text of testCase.answerContains ?? []) {
        expect(body.answer, `${testCase.id}: answer contains ${text}`).toContain(text);
      }
      for (const text of testCase.answerMustNotContain ?? []) {
        expect(body.answer, `${testCase.id}: answer must not contain ${text}`).not.toContain(text);
      }
      for (const pattern of testCase.answerMustNotMatch ?? []) {
        expect(body.answer, `${testCase.id}: answer must not match ${pattern}`).not.toMatch(new RegExp(pattern));
      }
      /* No price appears in the answer unless a fact with that numeric value backs it. */
      const allowedNumbers = body.facts
        .flatMap((fact) => factValuesDeep(fact.value))
        .filter((value): value is number => typeof value === "number");
      for (const match of body.answer.matchAll(/\$([0-9]+(?:\.[0-9]+)?)/g)) {
        const amount = Number(match[1]);
        expect(
          allowedNumbers.some((value) => Math.abs(value - amount) < 1e-9),
          `${testCase.id}: answer quoted $${match[1]} without a measured fact`,
        ).toBe(true);
      }
      expect(body.key.required, testCase.id).toBe(true);
      expect(body.key.free, testCase.id).toBe(true);
      expect(body.model.runtime_llm, testCase.id).toBe(false);
    }
  });

  it("requires a free API key: no key, malformed, unknown and revoked answer 401", async () => {
    const app = appWith();
    const before = usage.length;

    const noKey = await ask(app, "What does api.exa.ai charge?", {});
    expect(noKey.status).toBe(401);
    expect(((await noKey.json()) as { error: string }).error).toBe("api_key_required");

    const malformed = await ask(app, "What does api.exa.ai charge?", { authorization: "Bearer psk_short" });
    expect(malformed.status).toBe(401);
    expect(((await malformed.json()) as { error: string }).error).toBe("invalid_api_key");

    const unknown = await ask(app, "What does api.exa.ai charge?", {
      authorization: `Bearer psk_${"f".repeat(48)}`,
    });
    expect(unknown.status).toBe(401);
    expect(((await unknown.json()) as { error: string }).error).toBe("invalid_api_key");

    const revoked = await ask(app, "What does api.exa.ai charge?", { authorization: `Bearer ${REVOKED_KEY}` });
    expect(revoked.status).toBe(401);
    expect(((await revoked.json()) as { error: string }).error).toBe("revoked_api_key");

    expect(usage).toHaveLength(before);
    expect(usage.some((row) => [ACCOUNT_A_KEY, ACCOUNT_B_KEY, REVOKED_KEY].some((key) => row.key_prefix === `psk_${key.slice(4, 12)}`))).toBe(false);
  });

  it("is free with a key and records usage per key account (no 402, no payment fields)", async () => {
    const app = appWith();
    const before = usage.length;
    const res = await ask(app, "What does api.exa.ai charge?");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-intel402-mode")).toBe("free");
    expect(res.headers.get("x-intel402-key-required")).toBe("true");
    expect(res.headers.get("x-paystage-key-prefix")).toBe(`psk_${ACCOUNT_A_KEY.slice(4, 12)}`);
    const body = (await res.json()) as AskBody & { price_paid?: unknown; receipt?: unknown };
    expect(body.price_paid).toBeUndefined();
    expect(body.receipt).toBeUndefined();
    expect(body.key).toMatchObject({
      required: true,
      free: true,
      key_prefix: `psk_${ACCOUNT_A_KEY.slice(4, 12)}`,
      usage_scope: "per_key",
    });

    const afterA = usage.slice(before);
    expect(afterA).toHaveLength(1);
    expect(afterA[0]).toMatchObject({
      account_id: "a".repeat(24),
      key_prefix: `psk_${ACCOUNT_A_KEY.slice(4, 12)}`,
      path: "/v1/intel402/ask",
      method: "POST",
      status: 200,
      decision: "free",
    });
    /* Privacy: usage stores the path/method/decision, never the question text. */
    expect(Object.keys(afterA[0]!)).not.toContain("question");
    expect(JSON.stringify(afterA[0])).not.toContain("api.exa.ai");

    const resB = await ask(app, "Is agent402.tools live?", { authorization: `Bearer ${ACCOUNT_B_KEY}` });
    expect(resB.status).toBe(200);
    const afterB = usage.slice(before);
    expect(afterB).toHaveLength(2);
    expect(afterB[1]).toMatchObject({
      account_id: "b".repeat(24),
      key_prefix: `psk_${ACCOUNT_B_KEY.slice(4, 12)}`,
      path: "/v1/intel402/ask",
      status: 200,
      decision: "free",
    });

    const resA2 = await ask(app, "Who gets paid by api.exa.ai?");
    expect(resA2.status).toBe(200);
    const all = usage.slice(before);
    expect(all).toHaveLength(3);
    expect(all.filter((row) => row.account_id === "a".repeat(24))).toHaveLength(2);
    expect(all.filter((row) => row.account_id === "b".repeat(24))).toHaveLength(1);
  });

  it("answers 400 for malformed input and records the keyed error usage row", async () => {
    const app = appWith();
    const before = usage.length;

    const noType = await app.request(
      "/v1/intel402/ask",
      { method: "POST", headers: { authorization: `Bearer ${ACCOUNT_A_KEY}` }, body: JSON.stringify({ question: "x" }) },
      baseEnv as never,
    );
    expect(noType.status).toBe(400);
    expect(((await noType.json()) as { error: string }).error).toBe("invalid_body");

    const badJson = await app.request(
      "/v1/intel402/ask",
      {
        method: "POST",
        headers: { authorization: `Bearer ${ACCOUNT_A_KEY}`, "content-type": "application/json" },
        body: "{not json",
      },
      baseEnv as never,
    );
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as { error: string }).error).toBe("invalid_body");

    const missing = await ask(app, undefined);
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: string }).error).toBe("missing_question");

    const tooLong = await ask(app, "a".repeat(1001));
    expect(tooLong.status).toBe(400);
    expect(((await tooLong.json()) as { error: string }).error).toBe("question_too_long");

    const rows = usage.slice(before);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.account_id === "a".repeat(24) && row.status === 400 && row.decision === "error")).toBe(true);
  });

  it("caps the free keyed ask allowance at 429 free_cap per key account", async () => {
    /* The route's own cap is tested directly with a one-call limit so the test writes only two usage rows. */
    const { Hono } = await import("hono");
    const { apiKeyMiddleware } = await import("../src/api-keys.js");
    const { createIntel402AskRoutes } = await import("../src/routes/intel402-ask.js");
    const localUsage: ApiKeyUsageRecord[] = [];
    const localStore: ApiKeyStore = {
      async findByKeyHash(hash: string) {
        const found = accountsByHash.get(hash);
        return found ? { ...found } : null;
      },
      async recordUsage(record: ApiKeyUsageRecord) {
        localUsage.push(record);
      },
    };
    const a = new Hono();
    a.use("*", apiKeyMiddleware({ store: localStore }));
    a.route("/", createIntel402AskRoutes({ dailyLimit: 1 }));
    const call = () =>
      a.request(
        "/v1/intel402/ask",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${ACCOUNT_A_KEY}`,
            "cf-connecting-ip": "203.0.113.44",
          },
          body: JSON.stringify({ question: "What does api.exa.ai charge?" }),
        },
        baseEnv as never,
      );

    const first = await call();
    expect(first.status).toBe(200);
    expect(first.headers.get("x-paystage-free-tier")).toBe("free");
    expect(first.headers.get("x-paystage-free-remaining")).toBe("0");

    const second = await call();
    expect(second.status).toBe(429);
    const body = (await second.json()) as { error: string; limit_per_day: number; resets_in_seconds: number; key_required: boolean; free: boolean };
    expect(body.error).toBe("free_cap");
    expect(body.limit_per_day).toBe(1);
    expect(body.resets_in_seconds).toBeGreaterThan(0);
    expect(body.key_required).toBe(true);
    expect(body.free).toBe(true);
    expect(second.headers.get("retry-after")).toBeTruthy();
    expect(second.headers.get("x-intel402-mode")).toBe("free");
    expect(localUsage).toHaveLength(2);
    expect(localUsage[1]).toMatchObject({ account_id: "a".repeat(24), path: "/v1/intel402/ask", status: 429 });
  });

  it("never calls a network or model while answering", async () => {
    const app = appWith();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("network/model call is not allowed on the ask path");
    }) as typeof fetch;
    try {
      const res = await ask(app, "What does api.exa.ai charge?");
      expect(res.status).toBe(200);
      const body = (await res.json()) as AskBody;
      expect(body.model.runtime_llm).toBe(false);
      expect(body.answer).toContain("2026-12-01");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

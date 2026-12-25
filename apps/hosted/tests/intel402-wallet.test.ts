import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { INTEL402_PRICES, INTEL402_WALLET_SCHEMA } from "../src/routes/intel402.js";
import type {
  PayeeObservationRow,
  PayeeObservationStore,
} from "../src/payee-observation-store.js";

/**
 * #1277 — the 2¢ wallet-observation route.
 *
 * It is a paid read over the stored payee categories: labels, observations and disagreements with
 * per-source provenance, pinned to one Base block height, with the snapshot date stated and every
 * expected source that has no row at that height named `unknown` — never `false`. There is no score
 * field and no send/block verdict vocabulary anywhere in the answer.
 */
const ADDRESS = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const LOWER = ADDRESS.toLowerCase();
const READ_AT = "2026-12-15T00:00:00.000Z";
const PINNED_BLOCK = 31_000_000;
const OLDER_BLOCK = 30_999_999;
const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const TX_HASH = `0x${"cd".repeat(32)}`;
const PAYER = "0x00000000000000000000000000000000000000A2";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

function mockFacilitatorClient(paid: boolean) {
  return {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: vi.fn().mockResolvedValue(paid ? { isValid: true, payer: PAYER } : { isValid: false }),
    settle: vi.fn().mockResolvedValue({
      success: true,
      transaction: TX_HASH,
      network: "eip155:84532",
      payer: PAYER,
    }),
  };
}

function storeOf(rows: PayeeObservationRow[]): PayeeObservationStore & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async list(address: string): Promise<PayeeObservationRow[]> {
      calls.push(address);
      return rows;
    },
    async lastCollectedAt(): Promise<string | null> {
      return rows[0]?.observed_at ?? null;
    },
  };
}

const PINNED_ROWS: PayeeObservationRow[] = [
  { source: "base-rpc eth_getCode", observed_at: READ_AT, field: "code", value: false, block_number: PINNED_BLOCK },
  { source: "base-rpc eth_getTransactionCount", observed_at: READ_AT, field: "nonce", value: 42, block_number: PINNED_BLOCK },
  {
    source: "base-rpc eth_call balanceOf",
    observed_at: READ_AT,
    field: "holds_asset",
    value: { asset: USDC, holds: true },
    block_number: PINNED_BLOCK,
  },
  { source: "OFAC SDN list (@paystage/preflight)", observed_at: READ_AT, field: "sanctions", value: false, block_number: PINNED_BLOCK },
];

type App = ReturnType<typeof createApp>;

async function signedHeaderFor(app: App, path: string): Promise<string> {
  const challenge = await app.request(path, { method: "POST" });
  const decoded = JSON.parse(
    Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
  ) as { accepts: unknown[] };
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: decoded.accepts[0],
      payload: { authorization: { from: PAYER }, signature: `0x${"22".repeat(65)}` },
    }),
  ).toString("base64");
}

function assertNoNull(value: unknown, path = "body"): void {
  if (value === null) throw new Error(`${path} is null — the contract forbids null; omit the key and add a note`);
  if (Array.isArray(value)) value.forEach((item, index) => assertNoNull(item, `${path}[${index}]`));
  else if (typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) assertNoNull(child, `${path}.${key}`);
  }
}

/** Walk every key and string value and refuse verdict-shaped vocabulary from the row's done-when. */
function assertNoVerdictVocabulary(value: unknown, path = "body"): void {
  if (typeof value === "string") {
    if (/\b(send|block|score|risk|verdict)\b/i.test(value)) {
      throw new Error(`${path} contains forbidden verdict vocabulary: ${JSON.stringify(value)}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoVerdictVocabulary(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (/^(score|risk|trust|verdict|action)$/i.test(key)) {
        throw new Error(`${path}.${key} is a score/verdict field`);
      }
      assertNoVerdictVocabulary(child, `${path}.${key}`);
    }
  }
}

describe("POST /v1/intel402/wallet", () => {
  it("answers 402 at 2¢ and publishes the wallet output schema before payment", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(false),
      payeeObservationStore: storeOf(PINNED_ROWS),
    });
    const res = await app.request(`/v1/intel402/wallet?address=${ADDRESS}`, { method: "POST" });
    expect(res.status).toBe(402);
    expect(INTEL402_PRICES.wallet).toBe("20000");
    const header = res.headers.get("payment-required");
    expect(header).toBeTruthy();
    const challenge = JSON.parse(Buffer.from(header as string, "base64").toString("utf8")) as {
      accepts: Array<{ amount: string; network: string }>;
    };
    expect(challenge.accepts[0]?.amount).toBe("20000");
    expect(JSON.stringify(challenge)).toContain("outputSchemaUrl");
    const url = /"outputSchemaUrl":"([^"]+)"/.exec(JSON.stringify(challenge))?.[1];
    expect(url).toContain("/schema/intel402-wallet");
    const schemaRes = await app.request(new URL(url as string).pathname);
    expect(schemaRes.status).toBe(200);
    const schema = (await schemaRes.json()) as { required?: string[]; properties?: Record<string, unknown> };
    expect(schema.required).toEqual(expect.arrayContaining(["address", "blockNumber", "snapshot", "answer"]));
    expect(schema.properties).toHaveProperty("blockNumber");
  });

  it("on payment returns the categorised stored observations with provenance, a pinned height and the snapshot date", async () => {
    const client = mockFacilitatorClient(true);
    const store = storeOf(PINNED_ROWS);
    const app = createApp(baseEnv, { facilitatorClient: client, payeeObservationStore: store });
    const path = `/v1/intel402/wallet?address=${ADDRESS}`;
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);
    expect(client.settle).toHaveBeenCalledTimes(1);
    expect(store.calls).toEqual([LOWER]);

    const body = (await res.json()) as {
      schema: string;
      address: string;
      question: string;
      blockNumber: number;
      snapshot: { observed_at: string; date: string; blockNumber: number; source: string };
      answer: {
        labels: Array<{ field: string; value: unknown; provenance: Array<{ source: string; observed_at: string }> }>;
        observations: Array<{ source: string; observed_at: string; field: string; value: unknown }>;
        disagreements: unknown[];
        unknown: Array<{ source: string; fields: string[]; status: string; reason: string }>;
        notes: string[];
      };
      price_paid: { amount_atomic: string; network: string; asset: string };
      receipt: { tx: string; settled_at: string };
    };

    expect(body.schema).toBe(INTEL402_WALLET_SCHEMA);
    expect(body.address).toBe(LOWER);
    expect(body.question).toBe("what was observed about this wallet");
    expect(body.blockNumber).toBe(PINNED_BLOCK);
    expect(body.snapshot).toEqual({
      observed_at: READ_AT,
      date: "2026-12-15",
      blockNumber: PINNED_BLOCK,
      source: "payee_observations",
    });
    expect(body.price_paid).toMatchObject({ amount_atomic: "20000", asset: "USDC", network: "eip155:84532" });
    expect(body.receipt.tx).toBe(TX_HASH);

    expect(body.answer.observations).toHaveLength(4);
    for (const observation of body.answer.observations) {
      expect(observation.source).not.toBe("");
      expect(observation.observed_at).toBe(READ_AT);
    }
    expect(body.answer.labels).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "kind",
          value: "eoa",
          provenance: [{ source: "base-rpc eth_getCode", observed_at: READ_AT }],
        }),
        expect.objectContaining({ field: "activity_band", value: "10-99" }),
        expect.objectContaining({ field: "holds_asset", value: { asset: USDC, holds: true } }),
      ]),
    );
    expect(body.answer.disagreements).toEqual([]);
    expect(body.answer.notes.length).toBeGreaterThan(0);
    assertNoNull(body);
    assertNoVerdictVocabulary(body);
  });

  it("names a source with no row at the pinned height as unknown, never false", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(true),
      payeeObservationStore: storeOf(PINNED_ROWS),
    });
    const path = `/v1/intel402/wallet?address=${ADDRESS}`;
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      answer: {
        observations: Array<{ field: string; value: unknown }>;
        unknown: Array<{ source: string; fields: string[]; status: string }>;
        notes: string[];
      };
    };

    const goplus = body.answer.unknown.find((entry) => entry.source === "GoPlus address_security");
    expect(goplus).toBeDefined();
    expect(goplus?.fields).toContain("goplus");
    expect(goplus?.status).toBe("unknown");
    expect(body.answer.observations.some((observation) => observation.field === "goplus")).toBe(false);
    expect(body.answer.observations.filter((observation) => observation.field === "goplus")).toEqual([]);
    // Every unknown entry carries a named status, not a false observation.
    for (const entry of body.answer.unknown) expect(entry.status).toBe("unknown");
    expect(body.answer.notes.some((note) => note.includes("unknown, never false"))).toBe(true);
  });

  it("pins the answer to the newest stored height and excludes older rows", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(true),
      payeeObservationStore: storeOf([
        { source: "base-rpc eth_getCode", observed_at: "2026-12-14T00:00:00.000Z", field: "code", value: true, block_number: OLDER_BLOCK },
        ...PINNED_ROWS,
      ]),
    });
    const path = `/v1/intel402/wallet?address=${ADDRESS}`;
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      blockNumber: number;
      answer: { labels: Array<{ field: string; value: unknown }>; notes: string[]; observations: unknown[] };
    };
    expect(body.blockNumber).toBe(PINNED_BLOCK);
    expect(body.answer.observations).toHaveLength(4);
    expect(body.answer.labels).toContainEqual(expect.objectContaining({ field: "kind", value: "eoa" }));
    expect(body.answer.labels).not.toContainEqual(expect.objectContaining({ field: "kind", value: "contract" }));
    expect(body.answer.notes.some((note) => note.includes("excluded 1"))).toBe(true);
  });

  it("refuses before settlement when the address has no stored observations", async () => {
    const client = mockFacilitatorClient(true);
    const app = createApp(baseEnv, { facilitatorClient: client, payeeObservationStore: storeOf([]) });
    const path = `/v1/intel402/wallet?address=${ADDRESS}`;
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; detail: string };
    expect(body.error).toBe("not_observed");
    expect(body.detail).toContain("no payment was settled");
    expect(client.settle).not.toHaveBeenCalled();
  });

  it("refuses an unpinned stored snapshot rather than inventing a height", async () => {
    const client = mockFacilitatorClient(true);
    const unpinned = PINNED_ROWS.map(({ block_number: _drop, ...row }) => row);
    const app = createApp(baseEnv, { facilitatorClient: client, payeeObservationStore: storeOf(unpinned) });
    const path = `/v1/intel402/wallet?address=${ADDRESS}`;
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string; detail: string };
    expect(body.error).toBe("observation_not_pinned");
    expect(body.detail).toContain("no payment was settled");
    expect(client.settle).not.toHaveBeenCalled();
  });

  it("answers 400 on a missing or malformed address without settling", async () => {
    const client = mockFacilitatorClient(true);
    const app = createApp(baseEnv, { facilitatorClient: client, payeeObservationStore: storeOf(PINNED_ROWS) });
    const missing = await app.request("/v1/intel402/wallet", { method: "POST" });
    expect(missing.status).toBe(402);
    for (const q of ["", "?address=", "?address=not-an-address"]) {
      const path = `/v1/intel402/wallet${q}`;
      const header = await signedHeaderFor(app, path);
      const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string; field: string; is_retriable: boolean };
      expect(["missing_query", "invalid_query"]).toContain(body.error);
      expect(body.field).toBe("address");
      expect(body.is_retriable).toBe(false);
    }
    expect(client.settle).not.toHaveBeenCalled();
  });

  it("turns a failed or corrupt store read into 503 and never settles", async () => {
    for (const [store, expected] of [
      [
        {
          async list(): Promise<PayeeObservationRow[]> {
            throw new Error("postgrest down");
          },
          async lastCollectedAt(): Promise<string | null> {
            return null;
          },
        },
        "payee_storage_unavailable",
      ],
      [storeOf([{ source: "source-a", observed_at: READ_AT, field: "reputation", value: 99, block_number: PINNED_BLOCK }]), "payee_store_corrupt"],
    ] as const) {
      const client = mockFacilitatorClient(true);
      const app = createApp(baseEnv, { facilitatorClient: client, payeeObservationStore: store });
      const path = `/v1/intel402/wallet?address=${ADDRESS}`;
      const header = await signedHeaderFor(app, path);
      const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: string }).error).toBe(expected);
      expect(client.settle).not.toHaveBeenCalled();
    }
  });

  it("answers 503 without a configured store and never settles", async () => {
    const client = mockFacilitatorClient(true);
    const app = createApp(baseEnv, { facilitatorClient: client });
    const path = `/v1/intel402/wallet?address=${ADDRESS}`;
    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "POST", headers: { "payment-signature": header } });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("payee_storage_not_configured");
    expect(client.settle).not.toHaveBeenCalled();
  });

  it("is not reachable without payment by GET", async () => {
    const app = createApp(baseEnv, {
      facilitatorClient: mockFacilitatorClient(false),
      payeeObservationStore: storeOf(PINNED_ROWS),
    });
    const res = await app.request(`/v1/intel402/wallet?address=${ADDRESS}`, { method: "GET" });
    expect(res.status).toBe(404);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

import { createApp } from "../src/app.js";
import { categorySlugs } from "../src/intel402-catalogue.js";
import {
  DEFAULT_REPLAY_TTL_MS,
  REPLAY_HEADER,
  createMemoryReplayStore,
  sha256Hex,
  type PaymentReplayRecord,
  type PaymentReplayStore,
} from "../src/payment-replay.js";

/**
 * **#978 — a replay on the paid path must not charge twice.**
 *
 * The facilitator is mocked and *counts its invocations*. The client half of the handshake is the
 * same one `intel402.test.ts` uses: read the real 402 challenge, then sign exactly its terms. No
 * network, no key, no real facilitator: the only thing under test is whether the second identical
 * request reaches `verify`/`settle` again.
 */
const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const PAYER = "0x00000000000000000000000000000000000000A1";
const NETWORK = "eip155:84532";
/**
 * A read-only paid route using x402's default authorization flow (verify -> resource -> settle).
 * The side-effectful routes (evaluate, `/v1/intel402/seller`) settle before the handler (#1525)
 * and are covered separately; these cases exercise the replay store around the default flow.
 */
const PATH = `/v1/intel402/category?c=${encodeURIComponent(categorySlugs()[0] as string)}`;

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: NETWORK,
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
  PAID_QUOTA_ENABLED: "false",
};

interface MockFacilitator {
  client: {
    getSupported: ReturnType<typeof vi.fn>;
    verify: ReturnType<typeof vi.fn>;
    settle: ReturnType<typeof vi.fn>;
  };
  verifyCalls: () => number;
  settleCalls: () => number;
}

/**
 * A facilitator that counts what the gate asks it to do. `settle` returns a fresh transaction per
 * call, so a second settlement is visible in the receipt as well as in the counter.
 */
function mockFacilitator(options: { verify?: () => boolean; settle?: (n: number) => boolean } = {}): MockFacilitator {
  let settles = 0;
  const client = {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: NETWORK }],
    }),
    verify: vi.fn().mockImplementation(async () => {
      const valid = options.verify ? options.verify() : true;
      return valid ? { isValid: true, payer: PAYER } : { isValid: false, invalidReason: "invalid_payment" };
    }),
    settle: vi.fn().mockImplementation(async () => {
      settles += 1;
      const success = options.settle ? options.settle(settles) : true;
      if (!success) {
        return { success: false, errorReason: "settlement_failed", transaction: "", network: NETWORK };
      }
      return {
        success: true,
        transaction: `0x${settles.toString(16).padStart(4, "0").repeat(16)}`,
        network: NETWORK,
        payer: PAYER,
      };
    }),
  };
  return {
    client,
    verifyCalls: () => client.verify.mock.calls.length,
    settleCalls: () => client.settle.mock.calls.length,
  };
}

type App = ReturnType<typeof createApp>;

/** The client half of the handshake: read the challenge, then sign exactly its terms. */
async function signedHeaderFor(app: App, path: string, filler = "11"): Promise<string> {
  const challenge = await app.request(path, { method: "POST" });
  const decoded = JSON.parse(
    Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
  ) as { accepts: unknown[] };
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: decoded.accepts[0],
      payload: { authorization: { from: PAYER }, signature: `0x${filler.repeat(65)}` },
    }),
  ).toString("base64");
}

function pay(app: App, header: string) {
  return app.request(PATH, { method: "POST", headers: { "payment-signature": header } });
}

function receiptTx(res: Response): string | null {
  const raw = res.headers.get("payment-response");
  if (!raw) return null;
  const parsed = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as { transaction?: string };
  return parsed.transaction ?? null;
}

/**
 * The middleware is registered for `*`, so the verdict routes are covered by the same code. One
 * assertion on `/v1/evaluate_mcp_payment` proves the registration reaches the paid alias family and
 * is not accidentally scoped to intel402.
 */
const EVAL_PATH = "/v1/evaluate_mcp_payment";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const EVAL_BODY = {
  payment_required: {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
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
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: NETWORK }],
    allowed_networks: [NETWORK],
    max_timeout_seconds: 300,
    unknown_payee: "review",
  },
};

describe("paid-path replay check (#978)", () => {
  it("two identical signatures settle exactly once, and the repeat is byte-identical and marked", async () => {
    const facilitator = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const header = await signedHeaderFor(app, PATH);

    const first = await pay(app, header);
    expect(first.status).toBe(200);
    const firstBytes = new Uint8Array(await first.clone().arrayBuffer());
    const firstTx = receiptTx(first);
    expect(firstTx).toBeTruthy();
    expect(facilitator.verifyCalls()).toBe(1);
    expect(facilitator.settleCalls()).toBe(1);
    expect(first.headers.get(REPLAY_HEADER)).toBeNull();

    const second = await pay(app, header);
    expect(second.status).toBe(first.status);

    // The facilitator was not asked a second time. This is the charge assertion.
    expect(facilitator.verifyCalls()).toBe(1);
    expect(facilitator.settleCalls()).toBe(1);

    // Same body bytes and same settlement reference.
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(firstBytes);
    expect(receiptTx(second)).toBe(firstTx);

    // Marked as a replay, by a response header so the body can stay byte-identical.
    expect(second.headers.get(REPLAY_HEADER)).toBe("1");
  });

  it("two different signatures settle twice — a different payment is not a replay", async () => {
    const facilitator = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const firstHeader = await signedHeaderFor(app, PATH, "11");
    // Same resource, same accepted terms, different signature bytes: a new payment.
    const secondHeader = await signedHeaderFor(app, PATH, "22");
    expect(secondHeader).not.toBe(firstHeader);

    const first = await pay(app, firstHeader);
    expect(first.status).toBe(200);
    expect(first.headers.get(REPLAY_HEADER)).toBeNull();

    const second = await pay(app, secondHeader);
    expect(second.status).toBe(200);
    expect(second.headers.get(REPLAY_HEADER)).toBeNull();

    expect(facilitator.verifyCalls()).toBe(2);
    expect(facilitator.settleCalls()).toBe(2);
    // The second request's answer is its own settlement, not the first one's.
    expect(receiptTx(second)).not.toBe(receiptTx(first));
  });

  it("a failed settlement is not cached: the retry re-runs", async () => {
    // First verify rejects, then the same signature is retried and settles.
    let verifies = 0;
    const facilitator = mockFacilitator({ verify: () => (verifies += 1) > 1 });
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const header = await signedHeaderFor(app, PATH);

    const failed = await pay(app, header);
    expect(failed.status).not.toBe(200);
    expect(failed.headers.get(REPLAY_HEADER)).toBeNull();
    expect(facilitator.settleCalls()).toBe(0);

    const retried = await pay(app, header);
    expect(retried.status).toBe(200);
    expect(retried.headers.get(REPLAY_HEADER)).toBeNull();
    expect(facilitator.verifyCalls()).toBe(2);
    expect(facilitator.settleCalls()).toBe(1);
  });

  it("a failed settle is not cached as success: the retry settles again", async () => {
    const facilitator = mockFacilitator({ settle: (n) => n > 1 });
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const header = await signedHeaderFor(app, PATH);

    const failed = await pay(app, header);
    expect(failed.status).not.toBe(200);
    expect(failed.headers.get(REPLAY_HEADER)).toBeNull();

    const retried = await pay(app, header);
    expect(retried.status).toBe(200);
    expect(retried.headers.get(REPLAY_HEADER)).toBeNull();
    // The first attempt tried to settle and failed; the retry is a second, successful settlement.
    expect(facilitator.settleCalls()).toBe(2);
  });

  it("logs only a SHA-256 prefix, never the raw PAYMENT-SIGNATURE", async () => {
    const facilitator = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const header = await signedHeaderFor(app, PATH);
    const expectedPrefix = createHash("sha256").update(header).digest("hex").slice(0, 12);
    expect(expectedPrefix).toBe((await sha256Hex(header)).slice(0, 12));

    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    try {
      await pay(app, header);
      await pay(app, header);
    } finally {
      spy.mockRestore();
    }

    const replayLine = logged.find((line) => line.includes("paid_replay_served"));
    expect(replayLine).toBeTruthy();
    expect(replayLine).toContain(expectedPrefix);
    // The ideal check: no line anywhere in the request contains the raw header.
    for (const line of logged) expect(line).not.toContain(header);
  });

  it("fails closed when the replay store cannot be read: 503 and no settlement", async () => {
    const facilitator = mockFacilitator();
    const brokenStore: PaymentReplayStore = {
      get() {
        throw new Error("store down");
      },
      set() {},
      delete() {},
    };
    const app = createApp(baseEnv, {
      facilitatorClient: facilitator.client,
      paymentReplayStore: brokenStore,
    });
    const header = await signedHeaderFor(app, PATH);

    const res = await pay(app, header);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("replay_store_unavailable");
    // Falling through would have been the second charge this row prevents.
    expect(facilitator.verifyCalls()).toBe(0);
    expect(facilitator.settleCalls()).toBe(0);
  });

  it("fails closed after an unwritable store instead of falling through to another charge", async () => {
    const facilitator = mockFacilitator();
    const store = createMemoryReplayStore();
    const unwritable: PaymentReplayStore = {
      get: (key) => store.get(key),
      set() {
        throw new Error("write down");
      },
      delete: (key) => store.delete(key),
    };
    const app = createApp(baseEnv, {
      facilitatorClient: facilitator.client,
      paymentReplayStore: unwritable,
    });
    const header = await signedHeaderFor(app, PATH);

    // The first charge stands and the buyer still gets the answer.
    const first = await pay(app, header);
    expect(first.status).toBe(200);
    expect(facilitator.settleCalls()).toBe(1);

    // A retry would otherwise pay again, so it is refused rather than silently re-settled.
    const second = await pay(app, header);
    expect(second.status).toBe(503);
    expect(((await second.json()) as { error: string }).error).toBe("replay_store_unavailable");
    expect(facilitator.settleCalls()).toBe(1);
  });

  it("deduplicates two concurrent identical requests to one settlement", async () => {
    const facilitator = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const header = await signedHeaderFor(app, PATH);

    const [first, second] = await Promise.all([pay(app, header), pay(app, header)]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 200]);
    expect(facilitator.settleCalls()).toBe(1);
    const marked = [first.headers.get(REPLAY_HEADER), second.headers.get(REPLAY_HEADER)].filter(
      (value) => value === "1",
    );
    expect(marked).toHaveLength(1);
  });

  it("refuses the same signature on a different request instead of serving the wrong body", async () => {
    const facilitator = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const header = await signedHeaderFor(app, PATH);

    const first = await pay(app, header);
    expect(first.status).toBe(200);

    // Same signature bytes, a different paid resource: replaying the seller body onto a category
    // request would be a wrong answer, and settling it again would be a second charge.
    const wrong = await app.request("/v1/intel402/category?c=not-the-category", {
      method: "POST",
      headers: { "payment-signature": header },
    });
    expect(wrong.status).toBe(409);
    expect(((await wrong.json()) as { error: string }).error).toBe("payment_signature_already_used");
    expect(facilitator.settleCalls()).toBe(1);
  });

  it("covers the evaluate verdict route too: one settlement across two identical calls", async () => {
    const facilitator = mockFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });

    const challenge = await app.request(EVAL_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(EVAL_BODY),
    });
    const decoded = JSON.parse(
      Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
    ) as { accepts: unknown[] };
    const header = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: decoded.accepts[0],
        payload: { authorization: { from: PAYER }, signature: `0x${"33".repeat(65)}` },
      }),
    ).toString("base64");

    const call = () =>
      app.request(EVAL_PATH, {
        method: "POST",
        headers: { "content-type": "application/json", "payment-signature": header },
        body: JSON.stringify(EVAL_BODY),
      });

    const first = await call();
    expect(first.status).toBe(200);
    const firstBytes = new Uint8Array(await first.clone().arrayBuffer());

    const second = await call();
    expect(second.status).toBe(200);
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(firstBytes);
    expect(second.headers.get(REPLAY_HEADER)).toBe("1");
    expect(facilitator.settleCalls()).toBe(1);
  });

  /**
   * The security page states a 24h window (#979), so the store has to prove it rather than leave the
   * number in a constant a reader can only trust. The boundary is exact: `now - storedAt == TTL` is
   * still inside the window; one millisecond later is outside it and the next request settles again.
   */
  it("the replay window is 24h: an expired outcome is not served", () => {
    expect(DEFAULT_REPLAY_TTL_MS).toBe(24 * 60 * 60 * 1000);
    let now = 1_000_000;
    const store = createMemoryReplayStore(DEFAULT_REPLAY_TTL_MS, () => now);
    const record: PaymentReplayRecord = {
      status: 200,
      headers: [["content-type", "application/json"]],
      body: new TextEncoder().encode('{"ok":true}'),
      storedAt: now,
      resource: `POST ${PATH}`,
    };
    store.set("sha256-of-signature", record);

    now += DEFAULT_REPLAY_TTL_MS;
    expect(store.get("sha256-of-signature")).toBe(record);

    now += 1;
    expect(store.get("sha256-of-signature")).toBeUndefined();
  });

  /**
   * The scope sentence on the security page is a limit, not a footnote: the store is a `Map` inside
   * one app instance. A second instance (the shape of another isolate, or the same isolate after a
   * restart) has no record of the first one's settlement and therefore settles the same signature
   * again. That is the documented behaviour; a durable shared store is the follow-up.
   */
  it("per-isolate memory: a second instance settles again because the record is not shared", async () => {
    const facilitator = mockFacilitator();
    const firstApp = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const secondApp = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const header = await signedHeaderFor(firstApp, PATH);

    const first = await pay(firstApp, header);
    expect(first.status).toBe(200);
    expect(facilitator.settleCalls()).toBe(1);

    const second = await pay(secondApp, header);
    expect(second.status).toBe(200);
    expect(second.headers.get(REPLAY_HEADER)).toBeNull();
    // Not covered across instances: the second app did not see the first app's record.
    expect(facilitator.settleCalls()).toBe(2);
  });
});

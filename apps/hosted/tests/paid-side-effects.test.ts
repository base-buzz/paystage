import { describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import type { BundleStore } from "../src/bundle-store.js";
import { SIDE_EFFECTFUL_PAID_ROUTES, buildRoutesConfig } from "../src/x402.js";

/**
 * **#1525 — side-effectful paid routes settle before the resource runs.**
 *
 * x402 v2's default authorization flow is verify -> resource -> settle. On that flow a repeated
 * signature can reach another isolate (which does not share #978's in-memory replay store) and
 * execute the handler before the second settlement is refused. These routes opt into x402's
 * `upfront` flow instead, so settlement happens first and a used signature never runs the
 * resource. Validation that the handler would answer with 400/404 runs before settlement, so a
 * rejected request is never charged.
 */
const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const PAYER = "0x00000000000000000000000000000000000000A1";
const NETWORK = "eip155:84532";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const EVAL_PATH = "/v1/evaluate_mcp_payment";
const PAID_ALIAS = "/v1/paid/evaluate_mcp_payment";
const SELLER_PATH = "/v1/intel402/seller?host=api.arkm.com";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: NETWORK,
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
  PAID_QUOTA_ENABLED: "false",
};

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

type App = ReturnType<typeof createApp>;

/**
 * A facilitator whose settle succeeds once and rejects every later attempt as an already-used
 * nonce — the on-chain outcome a replayed EIP-3009 authorization has across isolates.
 */
function replayRejectingFacilitator() {
  let settles = 0;
  const client = {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: NETWORK }],
    }),
    verify: vi.fn().mockResolvedValue({ isValid: true, payer: PAYER }),
    settle: vi.fn().mockImplementation(async () => {
      settles += 1;
      if (settles === 1) {
        return {
          success: true,
          transaction: `0x${"ab".repeat(32)}`,
          network: NETWORK,
          payer: PAYER,
        };
      }
      return {
        success: false,
        errorReason: "already_used",
        transaction: "",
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

async function signedHeaderFor(
  app: App,
  path: string,
  options: { body?: unknown; filler?: string } = {},
): Promise<{ header: string; accepts: Array<{ extra?: Record<string, unknown> }> }> {
  const filler = options.filler ?? "11";
  const hasBody = options.body !== undefined;
  const challenge = await app.request(path, {
    method: "POST",
    ...(hasBody ? { headers: { "content-type": "application/json" }, body: JSON.stringify(options.body) } : {}),
  });
  expect(challenge.status).toBe(402);
  const decoded = JSON.parse(
    Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
  ) as { accepts: Array<{ extra?: Record<string, unknown> }> };
  const header = Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: decoded.accepts[0],
      payload: { authorization: { from: PAYER }, signature: `0x${filler.repeat(65)}` },
    }),
  ).toString("base64");
  return { header, accepts: decoded.accepts };
}

function countBundlePuts() {
  const puts: unknown[] = [];
  const store: BundleStore = {
    async put(bundle) {
      puts.push(bundle);
    },
    async get() {
      return null;
    },
  };
  return { store, puts };
}

async function pay(
  app: App,
  path: string,
  header: string,
  body?: unknown,
): Promise<Response> {
  return app.request(path, {
    method: "POST",
    headers: {
      "payment-signature": header,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("side-effectful paid routes settle before the resource (#1525)", () => {
  it("marks every side-effectful route upfront, and advertises it in the challenge", async () => {
    const routes = buildRoutesConfig({
      payTo: FAKE_PAYTO,
      price: "$0.002",
      network: NETWORK,
      facilitatorUrl: "https://x402.org/facilitator",
    }) as Record<string, { accepts: Array<{ extra?: Record<string, unknown> }> }>;

    for (const route of SIDE_EFFECTFUL_PAID_ROUTES) {
      expect(routes[route]?.accepts[0]?.extra?.paymentFlow, route).toBe("upfront");
    }
    for (const route of [
      "POST /v1/intel402/category",
      "POST /v1/intel402/cost",
      "POST /v1/evaluate_outstanding_auths",
      "GET /v1/nz/entity",
      "GET /v1/gleif/entity",
    ]) {
      expect(routes[route]?.accepts[0]?.extra?.paymentFlow, route).toBeUndefined();
    }

    const facilitator = replayRejectingFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const { accepts } = await signedHeaderFor(app, EVAL_PATH, { body: EVAL_BODY });
    expect(accepts[0]?.extra?.paymentFlow).toBe("upfront");
    // The verifier statement is still carried beside the flow on every accepts[] entry.
    expect(accepts[0]?.extra?.verifier).toBeTruthy();
  });

  it("cross-isolate replay cannot write a second evidence bundle when settlement is refused first", async () => {
    const facilitator = replayRejectingFacilitator();
    const bundles = countBundlePuts();
    const firstApp = createApp(baseEnv, {
      facilitatorClient: facilitator.client,
      bundleStore: bundles.store,
    });
    const secondApp = createApp(baseEnv, {
      facilitatorClient: facilitator.client,
      bundleStore: bundles.store,
    });
    const { header } = await signedHeaderFor(firstApp, EVAL_PATH, { body: EVAL_BODY });

    const first = await pay(firstApp, EVAL_PATH, header, EVAL_BODY);
    expect(first.status).toBe(200);
    expect(facilitator.verifyCalls()).toBe(0);
    expect(facilitator.settleCalls()).toBe(1);
    expect(bundles.puts).toHaveLength(1);

    // A different isolate has no #978 memory record. Upfront settlement is attempted first and
    // rejected as already_used, so the handler never runs and no second bundle is written.
    const replay = await pay(secondApp, EVAL_PATH, header, EVAL_BODY);
    expect(replay.status).toBe(402);
    expect(facilitator.settleCalls()).toBe(2);
    expect(bundles.puts).toHaveLength(1);
  });

  it("rejects a malformed signed evaluate request before any settlement, on the canonical path and alias", async () => {
    const facilitator = replayRejectingFacilitator();
    const bundles = countBundlePuts();
    const app = createApp(baseEnv, {
      facilitatorClient: facilitator.client,
      bundleStore: bundles.store,
    });

    for (const path of [EVAL_PATH, PAID_ALIAS]) {
      const { header } = await signedHeaderFor(app, path, { body: EVAL_BODY });
      const malformed = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", "payment-signature": header },
        body: "{",
      });
      expect(malformed.status, path).toBe(400);
      expect(((await malformed.json()) as { error?: string }).error, path).toBe("invalid_json");

      const empty = await pay(app, path, header, {});
      expect(empty.status, path).toBe(400);
      expect(((await empty.json()) as { error?: string }).error, path).toBe("missing_payment_required");
    }
    expect(facilitator.settleCalls()).toBe(0);
    expect(facilitator.verifyCalls()).toBe(0);
    expect(bundles.puts).toHaveLength(0);
  });

  it("forwards the cached body on the paid alias after prepayment validation", async () => {
    const facilitator = replayRejectingFacilitator();
    const bundles = countBundlePuts();
    const app = createApp(baseEnv, {
      facilitatorClient: facilitator.client,
      bundleStore: bundles.store,
    });
    const { header } = await signedHeaderFor(app, PAID_ALIAS, { body: EVAL_BODY });

    const res = await pay(app, PAID_ALIAS, header, EVAL_BODY);
    expect(res.status).toBe(200);
    expect(facilitator.settleCalls()).toBe(1);
    const body = (await res.json()) as { receipt?: unknown; reason_codes?: unknown };
    expect(body.receipt).toBeDefined();
    expect(Array.isArray(body.reason_codes)).toBe(true);
  });

  it("does not settle or repeat the seller demand write when a signed replay is refused", async () => {
    const events: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      if (typeof init?.body === "string") events.push(init.body);
      return new Response(null, { status: 201 });
    });
    try {
      const facilitator = replayRejectingFacilitator();
      const env = {
        ...baseEnv,
        SUPABASE_URL: "https://supabase.example",
        SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
      };
      const firstApp = createApp(env, { facilitatorClient: facilitator.client });
      const secondApp = createApp(env, { facilitatorClient: facilitator.client });
      const pending: Promise<unknown>[] = [];
      const ctx = {
        waitUntil: (promise: Promise<unknown>) => pending.push(promise),
        passThroughOnException: () => undefined,
        props: {},
      } as unknown as ExecutionContext;
      const call = (app: App, header: string) =>
        app.request(
          SELLER_PATH,
          { method: "POST", headers: { "payment-signature": header } },
          env,
          ctx,
        );
      const { header } = await signedHeaderFor(firstApp, SELLER_PATH);

      const first = await call(firstApp, header);
      expect(first.status).toBe(200);
      expect(facilitator.settleCalls()).toBe(1);
      await Promise.allSettled(pending);
      const demandRows = () => events.filter((body) => body.includes('"demand_host":"api.arkm.com"'));
      expect(demandRows()).toHaveLength(1);

      const replay = await call(secondApp, header);
      expect(replay.status).toBe(402);
      expect(facilitator.settleCalls()).toBe(2);
      await Promise.allSettled(pending);
      expect(demandRows()).toHaveLength(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("refuses an invalid seller host with 404 before any settlement", async () => {
    const facilitator = replayRejectingFacilitator();
    const app = createApp(baseEnv, { facilitatorClient: facilitator.client });
    const badPath = "/v1/intel402/seller?host=not-in-the-snapshot.example";
    const { header } = await signedHeaderFor(app, badPath);

    const res = await pay(app, badPath, header);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { field?: string }).field).toBe("host");
    expect(facilitator.settleCalls()).toBe(0);
    expect(facilitator.verifyCalls()).toBe(0);
  });
});

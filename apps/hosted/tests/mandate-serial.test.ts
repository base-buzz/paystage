import { describe, expect, it, vi, afterEach } from "vitest";
import type { Policy } from "@paystage/policy";
import { generateSerial, issue } from "@paystage/mandate";
import { createApp } from "../src/app.js";
import { createMemoryMandateStore } from "../src/mandate-store.js";

/**
 * #1046 end-to-end: the decision event the hosted app writes carries the mandate serial the evaluate
 * call supplied — and `null` when the call supplied none.
 *
 * The unit tests pin `settlementEvent` and `recordEvent`; this one drives the real route and the real
 * request-logger middleware, because the seam that failed before was between them (the route knew the
 * serial, the event row did not). Both the canonical path and the paid alias are checked.
 */

const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const NOW = new Date();

function policy(): Policy {
  return {
    version: 1,
    max_amount: { value: "10.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [PAY_TO],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:84532" }],
    allowed_networks: ["eip155:84532"],
    max_timeout_seconds: 300,
    unknown_payee: "deny",
  };
}

const paymentRequired = {
  x402Version: 2,
  accepts: [
    {
      scheme: "exact",
      network: "eip155:84532",
      amount: "1000000",
      asset: USDC,
      payTo: PAY_TO,
      maxTimeoutSeconds: 60,
    },
  ],
};

const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
  // So `recordEvent` actually builds a request; the fetch below captures it instead of sending it.
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
};

async function signedMandate() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const mandate = await issue(
    {
      principal: "Northwind Ltd",
      agent: "agent-wallet-1",
      scope: { per_payment: "2.00", window_amount: "20.00", window_seconds: 86_400 },
      serial: generateSerial(),
      issued_at: new Date(NOW.getTime() - 60_000),
      expires_at: new Date(NOW.getTime() + 86_400_000),
    },
    { privateKey: pair.privateKey, kid: "test-mandate-serial-key", now: NOW },
  );
  return mandate;
}

function bodyWith(mandate: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      payment_required: paymentRequired,
      policy: policy(),
      ...(mandate === undefined ? {} : { mandate: { mandate } }),
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function captureEvents() {
  const rows: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/rest/v1/events")) {
      rows.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(null, { status: 201 });
    }
    // Any other upstream (risk, reputation) is unavailable; the decision may become `review`, which
    // does not matter here: the row is written and the serial is what is under test.
    return new Response(JSON.stringify({ error: "stub" }), { status: 500 });
  });
  return rows;
}

describe("#1046 — the decision event carries the mandate serial", () => {
  it("writes the serial on a canonical evaluate call, and null when no mandate was sent", async () => {
    const rows = captureEvents();
    const app = createApp(baseEnv, { protect: false, mandateSource: createMemoryMandateStore() });
    const mandate = await signedMandate();

    const withMandate = await app.request("/v1/evaluate_mcp_payment", bodyWith(mandate));
    expect(withMandate.status).toBe(200);
    await vi.waitFor(() => expect(rows.some((row) => row.tool === "evaluate_mcp_payment")).toBe(true));
    expect(rows.find((row) => row.tool === "evaluate_mcp_payment")?.mandate_serial).toBe(
      mandate.serial,
    );

    rows.length = 0;
    const noMandate = await app.request("/v1/evaluate_mcp_payment", bodyWith(undefined));
    expect(noMandate.status).toBe(200);
    await vi.waitFor(() => expect(rows.some((row) => row.tool === "evaluate_mcp_payment")).toBe(true));
    const bare = rows.find((row) => row.tool === "evaluate_mcp_payment");
    expect(bare?.mandate_serial).toBeNull();
    expect(bare?.mandate_serial).not.toBe("");
  });

  it("writes the serial on the paid alias too", async () => {
    const rows = captureEvents();
    const app = createApp(baseEnv, { protect: false, mandateSource: createMemoryMandateStore() });
    const mandate = await signedMandate();

    const res = await app.request("/v1/paid/evaluate_mcp_payment", bodyWith(mandate));
    expect(res.status).toBe(200);
    await vi.waitFor(() =>
      expect(rows.some((row) => row.tool === "evaluate_mcp_payment")).toBe(true),
    );
    expect(rows.find((row) => row.tool === "evaluate_mcp_payment")?.mandate_serial).toBe(
      mandate.serial,
    );
  });

  it("writes the same serial on the settlement row", async () => {
    const rows = captureEvents();
    const payer = "0x00000000000000000000000000000000000000A1";
    const facilitator = {
      getSupported: vi.fn().mockResolvedValue({
        kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
      }),
      verify: vi.fn().mockResolvedValue({ isValid: true, payer }),
      settle: vi.fn().mockResolvedValue({
        success: true,
        transaction: `0x${"ab".repeat(32)}`,
        network: "eip155:84532",
        payer,
      }),
    };
    const app = createApp(baseEnv, {
      facilitatorClient: facilitator as never,
      mandateSource: createMemoryMandateStore(),
    });
    const mandate = await signedMandate();
    const body = bodyWith(mandate);

    // The challenge carries the accepted terms the payment header must copy verbatim.
    const challenge = await app.request("/v1/evaluate_mcp_payment", body, baseEnv);
    const accepts = JSON.parse(
      Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
    ).accepts[0];
    const payment = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: accepts,
        payload: { authorization: { from: payer }, signature: `0x${"11".repeat(65)}` },
      }),
    ).toString("base64");

    rows.length = 0;
    const res = await app.request(
      "/v1/evaluate_mcp_payment",
      {
        method: "POST",
        headers: { "content-type": "application/json", "payment-signature": payment },
        body: body.body,
      },
      baseEnv,
    );
    expect(res.status).toBe(200);

    await vi.waitFor(() =>
      expect(rows.some((row) => row.decision === "settled")).toBe(true),
    );
    expect(rows.find((row) => row.decision === "settled")?.mandate_serial).toBe(mandate.serial);
  });
});

/**
 * End-to-end proxy tests against a local fixture MCP server that answers 402 on `initialize`.
 *
 * The fixture is a real HTTP server driven by the real `StreamableHTTPClientTransport`. The signer is
 * the only mocked part: a fake x402 scheme records every `createPaymentPayload`, so "refused with no
 * signature" is asserted where a signature would be produced, not merely that a promise rejected.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { VelocityAction } from "@paystage/velocity";
import { x402Client } from "@x402/fetch";
import {
  PolicyRefusalError,
  parsePolicy,
  type McpPayPolicy,
} from "../src/policy.js";
import {
  connectRemote,
  createPayingFetch,
  createProxyServer,
  formatPaymentLine,
  type PaymentNotice,
} from "../src/proxy.js";
import { runCli, scrubKey } from "../src/cli.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";
const OTHER_PAY_TO = "0x1111111111111111111111111111111111111111";
const NETWORK = "eip155:8453";

const ECHO_SCHEMA = {
  type: "object",
  properties: { text: { type: "string", description: "text to echo" } },
  required: ["text"],
  additionalProperties: false,
} as const;

function policy(overrides: Partial<Record<string, unknown>> = {}): McpPayPolicy {
  return parsePolicy({
    max_amount: { value: "0.01", decimals: 6 },
    network: NETWORK,
    asset: USDC,
    unknown_payee: "deny",
    allowed_pay_to: [PAY_TO],
    velocity: { windows: [{ window_seconds: 3600, max_count: 5 }] },
    ...overrides,
  });
}

function paymentRequired(amount: string, payTo: string) {
  return {
    x402Version: 2,
    error: "payment required",
    resource: {
      url: "http://127.0.0.1/mcp",
      description: "fixture paid MCP server",
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
        amount,
        asset: USDC,
        payTo,
        maxTimeoutSeconds: 60,
        extra: {},
      },
    ],
  };
}

function base64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64");
}

interface FixtureOptions {
  amount?: string;
  payTo?: string;
  /** Omit `PAYMENT-RESPONSE` to exercise `settled=unknown`. */
  omitSettleHeader?: boolean;
  settleAmount?: string;
}

interface Fixture {
  url: string;
  close(): Promise<void>;
  initializeCount: number;
  paidInitializeCount: number;
  toolCalls: number;
}

/** A local Streamable HTTP MCP server. `initialize` is the only paid method. */
async function startFixture(options: FixtureOptions = {}): Promise<Fixture> {
  const amount = options.amount ?? "1000";
  const payTo = options.payTo ?? PAY_TO;
  const state = { initializeCount: 0, paidInitializeCount: 0, toolCalls: 0 };

  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    if (request.method === "GET") {
      response.writeHead(405, { "content-type": "text/plain" });
      response.end("no server-initiated stream");
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { "content-type": "text/plain" });
      response.end("POST only");
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      id?: number | string;
      method?: string;
      params?: Record<string, unknown>;
    };

    const signature = request.headers["payment-signature"] ?? request.headers["x-payment"];
    const isInitialize = body.method === "initialize";

    if (isInitialize) {
      state.initializeCount += 1;
      if (signature === undefined) {
        response.writeHead(402, {
          "content-type": "application/json",
          "PAYMENT-REQUIRED": base64(paymentRequired(amount, payTo)),
        });
        response.end(JSON.stringify({ error: "payment required" }));
        return;
      }
      state.paidInitializeCount += 1;
    }

    if (body.id === undefined) {
      // notifications/initialized
      response.writeHead(202);
      response.end();
      return;
    }

    if (isInitialize) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (!options.omitSettleHeader) {
        headers["PAYMENT-RESPONSE"] = base64({
          success: true,
          transaction: "0xfixture",
          network: NETWORK,
          amount: options.settleAmount ?? amount,
        });
      }
      response.writeHead(200, headers);
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            protocolVersion:
              (body.params?.protocolVersion as string | undefined) ?? "2025-11-25",
            capabilities: { tools: {} },
            serverInfo: { name: "fixture-paid-mcp", version: "1.0.0" },
          },
        }),
      );
      return;
    }

    if (body.method === "tools/list") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            tools: [
              {
                name: "echo",
                description: "Echo the text back",
                inputSchema: ECHO_SCHEMA,
              },
            ],
          },
        }),
      );
      return;
    }

    if (body.method === "tools/call") {
      state.toolCalls += 1;
      const args = (body.params?.arguments ?? {}) as { text?: string };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { content: [{ type: "text", text: String(args.text ?? "") }] },
        }),
      );
      return;
    }

    response.writeHead(404, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        error: { code: -32601, message: `unknown method ${String(body.method)}` },
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fixture did not bind");
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    get initializeCount() {
      return state.initializeCount;
    },
    get paidInitializeCount() {
      return state.paidInitializeCount;
    },
    get toolCalls() {
      return state.toolCalls;
    },
  };
}

/** Records every signature attempt. This is the "no signature was produced" witness. */
function fakeScheme(signCalls: unknown[] = []) {
  return {
    scheme: "exact",
    async createPaymentPayload(x402Version: number, requirements: Record<string, unknown>) {
      signCalls.push({ x402Version, requirements });
      return {
        x402Version,
        payload: {
          signature: "0xsig",
          authorization: {
            from: "0xpayer",
            to: requirements.payTo,
            value: requirements.amount,
          },
        },
      };
    },
  };
}

function paidClient(signCalls: unknown[] = []) {
  // The PayStage policy is the spend control in these tests; x402's asset allowlist would reject the
  // fixture's non-default-asset needs before our hook is reached.
  return new x402Client()
    .setSpendControls(false)
    .register(NETWORK, fakeScheme(signCalls) as never);
}

function initializeBody() {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1.0.0" },
    },
  });
}

const running: Fixture[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((fixture) => fixture.close()));
});

async function fixture(options: FixtureOptions = {}): Promise<Fixture> {
  const started = await startFixture(options);
  running.push(started);
  return started;
}

describe("mcp-pay proxy: allowed payment", () => {
  it("pays once under max_amount, lists the mirrored tool and round-trips a call", async () => {
    const server = await fixture();
    const signCalls: unknown[] = [];
    const notices: PaymentNotice[] = [];
    const payingFetch = createPayingFetch({
      policy: policy(),
      client: paidClient(signCalls),
      onPayment: (notice) => notices.push(notice),
    });

    const connected = await connectRemote({ url: server.url, fetch: payingFetch });
    expect(server.paidInitializeCount).toBe(1);
    expect(signCalls).toHaveLength(1);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      amountAtomic: 1000n,
      maxAmountAtomic: 10_000n,
      payee: PAY_TO,
      network: NETWORK,
      verdict: "allow",
      settledAtomic: 1000n,
      transaction: "0xfixture",
    });

    const line = formatPaymentLine(notices[0]);
    expect(line).toContain("amount=0.001000");
    expect(line).toContain(`payee=${PAY_TO}`);
    expect(line).toContain(`network=${NETWORK}`);
    expect(line).toContain("verdict=allow");
    expect(line).toContain("settled: 0.001000");
    expect(line).toContain("ceiling=0.001000");
    // No 32-byte key shape reaches the payment line.
    expect(line).not.toMatch(/0x[0-9a-fA-F]{64}/);

    // The host-side server mirrors the remote tool shape and round-trips one call.
    const proxy = createProxyServer({ remote: connected.client, tools: connected.tools });
    const host = new Client({ name: "host", version: "1.0.0" });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await proxy.connect(serverTransport);
    await host.connect(clientTransport);

    const capabilities = host.getServerCapabilities();
    expect(capabilities.tools?.listChanged).toBe(false);
    expect(capabilities.resources).toBeUndefined();
    expect(capabilities.prompts).toBeUndefined();

    const listed = await host.listTools();
    const echo = listed.tools.find((tool) => tool.name === "echo");
    expect(echo).toBeDefined();
    expect(echo?.description).toBe("Echo the text back");
    expect(echo?.inputSchema).toMatchObject(ECHO_SCHEMA);

    const called = await host.callTool({ name: "echo", arguments: { text: "hello" } });
    expect(called.content).toEqual([{ type: "text", text: "hello" }]);
    expect(server.toolCalls).toBe(1);

    await host.close();
    await proxy.close();
  });

  it("prints settled=unknown when PAYMENT-RESPONSE is absent, never the ceiling", async () => {
    const server = await fixture({ omitSettleHeader: true });
    const notices: PaymentNotice[] = [];
    const payingFetch = createPayingFetch({
      policy: policy(),
      client: paidClient(),
      onPayment: (notice) => notices.push(notice),
    });

    await connectRemote({ url: server.url, fetch: payingFetch });
    expect(notices).toHaveLength(1);
    expect(notices[0].settledAtomic).toBeUndefined();
    const line = formatPaymentLine(notices[0]);
    expect(line).toContain("settled: unknown");
    expect(line).toContain("ceiling=0.001000");
    // The signed ceiling is present exactly once, in its own slot.
    expect(line.match(/0\.001000/g)).toHaveLength(2); // amount and ceiling
  });

  it("decodes a settled amount that differs from the signed ceiling", async () => {
    const server = await fixture({ settleAmount: "600" });
    const notices: PaymentNotice[] = [];
    const payingFetch = createPayingFetch({
      policy: policy(),
      client: paidClient(),
      onPayment: (notice) => notices.push(notice),
    });
    await connectRemote({ url: server.url, fetch: payingFetch });
    expect(notices[0].amountAtomic).toBe(1000n);
    expect(notices[0].settledAtomic).toBe(600n);
    const line = formatPaymentLine(notices[0]);
    expect(line).toContain("settled: 0.000600");
    expect(line).toContain("ceiling=0.001000");
  });
});

describe("mcp-pay proxy: refusals name the rule and never sign", () => {
  async function refusal(options: {
    fixture?: FixtureOptions;
    policy: McpPayPolicy;
    seedHistory?: { timestamp_ms: number; amount_atomic: bigint; payee: string }[];
  }): Promise<{ error: PolicyRefusalError; signCalls: unknown[]; notices: PaymentNotice[] }> {
    const server = await fixture(options.fixture);
    const signCalls: unknown[] = [];
    const notices: PaymentNotice[] = [];
    const payingFetch = createPayingFetch({
      policy: options.policy,
      client: paidClient(signCalls),
      history: options.seedHistory,
      onPayment: (notice) => notices.push(notice),
    });
    try {
      await payingFetch(server.url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: initializeBody(),
      });
    } catch (error) {
      expect(error).toBeInstanceOf(PolicyRefusalError);
      expect(signCalls).toHaveLength(0);
      expect(notices).toHaveLength(0);
      return { error: error as PolicyRefusalError, signCalls, notices };
    }
    throw new Error("expected the payment to be refused");
  }

  it("refuses a challenge over max_amount", async () => {
    const { error } = await refusal({
      fixture: { amount: "2000" }, // 0.002
      policy: policy({ max_amount: { value: "0.001", decimals: 6 } }),
    });
    expect(error.rule).toBe("max_amount");
    expect(error.message).toContain("rule=max_amount");
  });

  it("refuses an unknown payee under unknown_payee: deny", async () => {
    const { error } = await refusal({
      fixture: { payTo: OTHER_PAY_TO },
      policy: policy({ allowed_pay_to: [PAY_TO], unknown_payee: "deny" }),
    });
    expect(error.rule).toBe("unknown_payee");
    expect(error.message).toContain("rule=unknown_payee");
    expect(error.message).toContain(OTHER_PAY_TO);
    // The refusal carries the exact JSON line a first-run user must add.
    expect(error.message).toContain("add this line to allowed_pay_to");
    expect(error.message).toContain(`"${OTHER_PAY_TO}"`);
  });

  it("allows the same unknown payee when the policy permits it", async () => {
    const server = await fixture({ payTo: OTHER_PAY_TO });
    const signCalls: unknown[] = [];
    const payingFetch = createPayingFetch({
      policy: policy({ allowed_pay_to: [], unknown_payee: "allow" }),
      client: paidClient(signCalls),
    });
    await connectRemote({ url: server.url, fetch: payingFetch });
    expect(signCalls).toHaveLength(1);
  });

  it("refuses the (N+1)th payment against the velocity window", async () => {
    const now = Date.now();
    const { error } = await refusal({
      policy: policy({ velocity: { windows: [{ window_seconds: 3600, max_count: 1 }] } }),
      seedHistory: [{ timestamp_ms: now - 5_000, amount_atomic: 1000n, payee: PAY_TO }],
    });
    expect(error.rule).toBe("velocity");
    expect(error.message).toContain("rule=velocity");
    expect(error.message).toContain("exceeds max_count 1");
  });

  it("counts an allowed attempt that failed to sign, so the next one is refused", async () => {
    // The proxy appends to history inside the creation hook, before the signature exists. A signer
    // that throws therefore still consumes the window; this is the fail-closed direction, and a
    // future refactor that moves the append after signing would break this test.
    const server = await fixture();
    const history: VelocityAction[] = [];
    const windows = [{ window_seconds: 3600, max_count: 1 }];
    const failingClient = new x402Client().setSpendControls(false).register(NETWORK, {
      scheme: "exact",
      async createPaymentPayload() {
        throw new Error("signer offline");
      },
    } as never);
    const first = createPayingFetch({
      policy: policy({ velocity: { windows } }),
      client: failingClient,
      history,
    });
    await first(server.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: initializeBody(),
    }).catch(() => undefined);
    expect(history.length).toBeGreaterThanOrEqual(1);

    const signCalls: unknown[] = [];
    const second = createPayingFetch({
      policy: policy({ velocity: { windows } }),
      client: paidClient(signCalls),
      history,
    });
    await expect(
      second(server.url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: initializeBody(),
      }),
    ).rejects.toBeInstanceOf(PolicyRefusalError);
    expect(signCalls).toHaveLength(0);
  });
});

describe("policy loading and the key", () => {
  it("refuses an invalid policy with a named field", async () => {
    expect(() => parsePolicy({ unknown_payee: "deny", allowed_pay_to: [] })).toThrow(
      /invalid_policy: policy\.max_amount is required/,
    );
    expect(() =>
      parsePolicy({
        max_amount: { value: "0.01", decimals: 6 },
        network: NETWORK,
        asset: USDC,
        unknown_payee: "maybe",
      }),
    ).toThrow(/invalid_policy: policy\.unknown_payee/);
    expect(() =>
      parsePolicy({
        max_amount: { value: "0.01", decimals: 6 },
        network: NETWORK,
        asset: USDC,
        velocity: { windows: [{ window_seconds: 0 }] },
      }),
    ).toThrow(/invalid_policy: velocity\.windows\[0\]\.window_seconds/);
  });

  it("never writes the private key to stderr or stdout", async () => {
    const key = `0x${"11".repeat(32)}`;
    const dir = await mkdtemp(join(tmpdir(), "mcp-pay-"));
    const policyPath = join(dir, "policy.json");
    await writeFile(
      policyPath,
      JSON.stringify({
        max_amount: { value: "0.01", decimals: 6 },
        network: NETWORK,
        asset: USDC,
        unknown_payee: "deny",
        allowed_pay_to: [PAY_TO],
      }),
    );
    let out = "";
    let err = "";
    const code = await runCli({
      argv: ["http://127.0.0.1:9/mcp", "--policy", policyPath],
      env: { ...process.env, PAYSTAGE_PRIVATE_KEY: key },
      stdout: { write: (text: string) => (out += text) },
      stderr: { write: (text: string) => (err += text) },
      connect: async () => {
        throw new Error(`fixture stopped before connect; key was ${key}`);
      },
    });
    expect(code).toBe(1);
    expect(out).not.toContain(key);
    expect(err).not.toContain(key);
    expect(err).toContain("[redacted]");
    // The scrubber itself is the guard, not just this path.
    expect(scrubKey(`leak ${key}`, key)).toBe("leak [redacted]");
  });

  it("refuses a missing key by name, not by printing anything key-shaped", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mcp-pay-"));
    const policyPath = join(dir, "policy.json");
    await writeFile(
      policyPath,
      JSON.stringify({
        max_amount: { value: "0.01", decimals: 6 },
        network: NETWORK,
        asset: USDC,
      }),
    );
    let err = "";
    const code = await runCli({
      argv: ["http://127.0.0.1:9/mcp", "--policy", policyPath],
      env: { ...process.env, PAYSTAGE_PRIVATE_KEY: "" },
      stderr: { write: (text: string) => (err += text) },
      stdout: { write: () => undefined },
    });
    expect(code).toBe(2);
    expect(err).toContain("PAYSTAGE_PRIVATE_KEY is required");
  });
});

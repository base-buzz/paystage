/**
 * The shipped default policy and the first-run payee confirmation (#1024).
 *
 * These tests hold the two things a first run must never get wrong:
 *
 *  - `policy.example.json` is a real default: $0.10 USDC on Base, an empty allow-list, `deny`, and
 *    three velocity windows that each refuse one more than their N.
 *  - `inspect` reads the unpaid 402 with no key and writes nothing; `confirm` prints the payee and
 *    only then adds it to `allowed_pay_to`.
 *
 * The velocity fixture drives the real `evaluatePolicy`, so a window that stopped being enforced
 * fails here even if the JSON still looks right.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { VelocityAction } from "@paystage/velocity";
import {
  evaluatePolicy,
  parsePolicy,
  type ChallengeFacts,
  type McpPayPolicy,
} from "../src/policy.js";
import { confirmPayee, formatInspection, readChallenge } from "../src/inspect.js";
import { runCli } from "../src/cli.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = dirname(HERE);
const EXAMPLE_PATH = join(PACKAGE_ROOT, "policy.example.json");
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";
const OTHER_PAY_TO = "0x1111111111111111111111111111111111111111";
const NETWORK = "eip155:8453";
const SOLANA = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

function challenge(overrides: Partial<ChallengeFacts> = {}): ChallengeFacts {
  return {
    amountAtomic: 1000n,
    payee: PAY_TO,
    network: NETWORK,
    asset: USDC,
    scheme: "exact",
    ...overrides,
  };
}

async function examplePolicy(): Promise<McpPayPolicy> {
  return parsePolicy(JSON.parse(await readFile(EXAMPLE_PATH, "utf8")));
}

/** The shipped policy with the fixture payee confirmed, so velocity is the rule under test. */
async function examplePolicyWithPayee(): Promise<McpPayPolicy> {
  const raw = JSON.parse(await readFile(EXAMPLE_PATH, "utf8")) as Record<string, unknown>;
  raw.allowed_pay_to = [PAY_TO];
  return parsePolicy(raw);
}

function action(timestamp_ms: number, amount_atomic: bigint): VelocityAction {
  return { timestamp_ms, amount_atomic, payee: PAY_TO };
}

function paymentRequired(options: {
  payTo?: string;
  amount?: string;
  network?: string;
  asset?: string;
} = {}) {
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
        network: options.network ?? NETWORK,
        amount: options.amount ?? "1000",
        asset: options.asset ?? USDC,
        payTo: options.payTo ?? PAY_TO,
        maxTimeoutSeconds: 60,
        extra: {},
      },
    ],
  };
}

interface FixtureOptions {
  /** Put the challenge in the PAYMENT-REQUIRED header (the v2 wire form). */
  header?: boolean;
  /** Put the challenge in the response body (some proxies re-serialise it). */
  body?: boolean;
  status?: number;
  payTo?: string;
  amount?: string;
  network?: string;
  asset?: string;
  /** A second offer, to prove selection when a challenge is multi-chain. */
  extraAccept?: { network: string; payTo: string };
  /** Answer a GET with a valid 402 as well, to prove it is not used after a non-405 POST. */
  getChallenge?: boolean;
}

interface Fixture {
  url: string;
  close(): Promise<void>;
  /** True if any request carried a payment signature. Always false for a read-only inspect. */
  paymentHeaderSeen: boolean;
  requests: number;
}

const running: Fixture[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((fixture) => fixture.close()));
});

async function startFixture(options: FixtureOptions = {}): Promise<Fixture> {
  const state = { paymentHeaderSeen: false, requests: 0 };
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    state.requests += 1;
    if (
      request.headers["payment-signature"] !== undefined ||
      request.headers["x-payment"] !== undefined
    ) {
      state.paymentHeaderSeen = true;
    }

    // The inspect path POSTs the unpaid initialize. A plain GET is not the MCP handshake; answering
    // 405 proves the read came through the POST path rather than a lucky GET.
    if (request.method !== "POST") {
      if (options.getChallenge === true && request.method === "GET") {
        response.writeHead(402, { "content-type": "application/json" });
        response.end(JSON.stringify(paymentRequired(options)));
        return;
      }
      response.writeHead(405, { "content-type": "text/plain" });
      response.end("POST only");
      return;
    }

    const document = paymentRequired(options);
    if (options.extraAccept !== undefined) {
      document.accepts.push({
        scheme: "exact",
        network: options.extraAccept.network,
        amount: "2000",
        asset: USDC,
        payTo: options.extraAccept.payTo,
        maxTimeoutSeconds: 60,
        extra: {},
      });
    }
    const text = JSON.stringify(document);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.header !== false) {
      headers["PAYMENT-REQUIRED"] = Buffer.from(text).toString("base64");
    }
    response.writeHead(options.status ?? 402, headers);
    response.end(options.body === false ? "{}" : text);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fixture did not bind");
  const fixture: Fixture = {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    get paymentHeaderSeen() {
      return state.paymentHeaderSeen;
    },
    get requests() {
      return state.requests;
    },
  };
  running.push(fixture);
  return fixture;
}

async function tempPolicy(source: unknown): Promise<{ dir: string; path: string }> {
  const dir = await mkdtemp(join(tmpdir(), "mcp-pay-policy-"));
  const path = join(dir, "policy.json");
  await writeFile(path, `${JSON.stringify(source, null, 2)}\n`, "utf8");
  return { dir, path };
}

function capture() {
  let out = "";
  let err = "";
  return {
    stdout: { write: (text: string) => (out += text) },
    stderr: { write: (text: string) => (err += text) },
    get out() {
      return out;
    },
    get err() {
      return err;
    },
  };
}

describe("shipped default policy", () => {
  it("is $0.10 USDC on Base with an empty allow-list, deny, and the three windows", async () => {
    const raw = JSON.parse(await readFile(EXAMPLE_PATH, "utf8")) as Record<string, unknown>;
    const policy = parsePolicy(raw);

    expect(policy.max_amount).toEqual({ value: "0.10", decimals: 6 });
    expect(policy.network).toBe("eip155:8453");
    expect(policy.asset?.toLowerCase()).toBe(USDC.toLowerCase());
    expect(policy.allowed_pay_to).toEqual([]);
    expect(policy.unknown_payee).toBe("deny");
    expect(policy.velocity).toEqual([
      {
        window_seconds: 60,
        max_count: 10,
        max_amount: { value: "1.00", decimals: 6 },
      },
      {
        window_seconds: 3600,
        max_count: 120,
        max_amount: { value: "5.00", decimals: 6 },
      },
      {
        window_seconds: 86400,
        max_count: 500,
        max_amount: { value: "10.00", decimals: 6 },
      },
    ]);
  });

  it("refuses a cap that does not name its network and asset", () => {
    // The decimals in max_amount are only meaningful for a named asset on a named network.
    expect(() =>
      parsePolicy({
        max_amount: { value: "0.10", decimals: 6 },
        allowed_pay_to: [PAY_TO],
        unknown_payee: "deny",
      }),
    ).toThrow(/policy\.network is required/);
    expect(() =>
      parsePolicy({
        max_amount: { value: "0.10", decimals: 6 },
        network: NETWORK,
        allowed_pay_to: [PAY_TO],
        unknown_payee: "deny",
      }),
    ).toThrow(/policy\.asset is required/);
  });

  it("ships policy.example.json in the npm file list", async () => {
    const pkg = JSON.parse(await readFile(join(PACKAGE_ROOT, "package.json"), "utf8")) as {
      files?: string[];
    };
    expect(pkg.files).toContain("policy.example.json");
  });

  it("refuses the 11th payment in the 60 s window", async () => {
    const policy = await examplePolicyWithPayee();
    const now = 1_900_000_000_000;
    const history = Array.from({ length: 10 }, () => action(now - 30_000, 100_000n));
    const result = evaluatePolicy({
      policy,
      challenge: challenge({ amountAtomic: 100_000n }),
      history,
      now_ms: now,
    });
    expect(result.decision).toBe("deny");
    expect(result.rule).toBe("velocity");
    // Both the count (10 paid + this one) and the $1.00 amount are over in the same window.
    expect(result.reason).toContain("window 60s: count 11 exceeds max_count 10");
    expect(result.reason).toContain("window 60s: amount 1100000 exceeds max_amount 1000000");
  });

  it("refuses the 121st payment in the one-hour window", async () => {
    const policy = await examplePolicyWithPayee();
    const now = 1_900_000_000_000;
    // One atomic unit each: the count binds, not the $5.00 amount, and the 60 s window is empty.
    const history = Array.from({ length: 120 }, () => action(now - 600_000, 1n));
    const result = evaluatePolicy({
      policy,
      challenge: challenge({ amountAtomic: 1n }),
      history,
      now_ms: now,
    });
    expect(result.decision).toBe("deny");
    expect(result.rule).toBe("velocity");
    expect(result.reason).toContain("window 3600s: count 121 exceeds max_count 120");
    expect(result.reason).not.toContain("window 60s");
  });

  it("refuses the $5.00 + 1 payment in the one-hour window before the count is reached", async () => {
    const policy = await examplePolicyWithPayee();
    const now = 1_900_000_000_000;
    const history = Array.from({ length: 50 }, () => action(now - 600_000, 100_000n));
    const result = evaluatePolicy({
      policy,
      challenge: challenge({ amountAtomic: 100_000n }),
      history,
      now_ms: now,
    });
    expect(result.decision).toBe("deny");
    expect(result.rule).toBe("velocity");
    expect(result.reason).toContain("window 3600s: amount 5100000 exceeds max_amount 5000000");
    expect(result.reason).not.toContain("exceeds max_count 120");
  });

  it("refuses the 501st payment in the one-day window", async () => {
    const policy = await examplePolicyWithPayee();
    const now = 1_900_000_000_000;
    // Two hours old: inside the day, outside the hour.
    const history = Array.from({ length: 500 }, () => action(now - 7_200_000, 1n));
    const result = evaluatePolicy({
      policy,
      challenge: challenge({ amountAtomic: 1n }),
      history,
      now_ms: now,
    });
    expect(result.decision).toBe("deny");
    expect(result.rule).toBe("velocity");
    expect(result.reason).toContain("window 86400s: count 501 exceeds max_count 500");
    expect(result.reason).not.toContain("window 3600s");
  });

  it("refuses the $10.00 + 1 payment in the one-day window before the count is reached", async () => {
    const policy = await examplePolicyWithPayee();
    const now = 1_900_000_000_000;
    const history = Array.from({ length: 100 }, () => action(now - 7_200_000, 100_000n));
    const result = evaluatePolicy({
      policy,
      challenge: challenge({ amountAtomic: 100_000n }),
      history,
      now_ms: now,
    });
    expect(result.decision).toBe("deny");
    expect(result.rule).toBe("velocity");
    expect(result.reason).toContain("window 86400s: amount 10100000 exceeds max_amount 10000000");
    expect(result.reason).not.toContain("exceeds max_count 500");
  });

  it("refuses an empty allow-list with the exact line to add", async () => {
    const policy = await examplePolicy();
    const result = evaluatePolicy({ policy, challenge: challenge(), now_ms: 1_900_000_000_000 });
    expect(result.decision).toBe("deny");
    expect(result.rule).toBe("unknown_payee");
    expect(result.reason).toContain("add this line to allowed_pay_to in the policy file");
    expect(result.reason).toContain(`"${PAY_TO}"`);
  });

  it("refuses a network or asset the example does not allow", async () => {
    const policy = await examplePolicy();
    const wrongNetwork = evaluatePolicy({
      policy,
      challenge: challenge({ network: SOLANA }),
      now_ms: 1_900_000_000_000,
    });
    expect(wrongNetwork.rule).toBe("network");
    const wrongAsset = evaluatePolicy({
      policy,
      challenge: challenge({ asset: OTHER_PAY_TO }),
      now_ms: 1_900_000_000_000,
    });
    expect(wrongAsset.rule).toBe("asset");
  });
});

describe("inspect: read the unpaid 402 without writing", () => {
  it("prints payee, atomic amount, scheme and network with no key and no write", async () => {
    const fixture = await startFixture();
    const { dir, path } = await tempPolicy(JSON.parse(await readFile(EXAMPLE_PATH, "utf8")));
    const before = await readFile(path, "utf8");
    const io = capture();

    const code = await runCli({
      argv: ["inspect", fixture.url, "--policy", path],
      env: {}, // deliberately no PAYSTAGE_PRIVATE_KEY
      stdout: io.stdout,
      stderr: io.stderr,
    });

    expect(code).toBe(0);
    expect(io.err).toBe("");
    expect(io.out).toContain(`payee: ${PAY_TO}`);
    expect(io.out).toContain("amount: 1000 atomic");
    expect(io.out).toContain("scheme: exact");
    expect(io.out).toContain(`network: ${NETWORK}`);
    expect(io.out).toContain("source: header (POST 402)");
    expect(fixture.paymentHeaderSeen).toBe(false);
    expect(await readFile(path, "utf8")).toBe(before);
    expect((await readdir(dir)).sort()).toEqual(["policy.json"]);
  });

  it("reads a challenge that is only in the response body", async () => {
    const fixture = await startFixture({ header: false, body: true });
    const result = await readChallenge(fixture.url);
    expect(result.source).toBe("body");
    expect(result.challenge.payee).toBe(PAY_TO);
    expect(result.challenge.amountAtomic).toBe(1000n);
  });

  it("prefers Base when a multi-chain challenge does not pin a network", async () => {
    const fixture = await startFixture({
      extraAccept: { network: SOLANA, payTo: OTHER_PAY_TO },
    });
    const result = await readChallenge(fixture.url);
    expect(result.challenge.network).toBe(NETWORK);
    expect(result.offerNetworks).toEqual([NETWORK, SOLANA]);
    expect(formatInspection(result)).toContain(`selected ${NETWORK} of ${NETWORK}, ${SOLANA}`);
  });

  it("does not substitute a GET 402 for a POST that is not 404/405", async () => {
    const fixture = await startFixture({ status: 500, getChallenge: true });
    const io = capture();
    const code = await runCli({
      argv: ["inspect", fixture.url],
      env: {},
      stdout: io.stdout,
      stderr: io.stderr,
    });
    expect(code).toBe(1);
    expect(io.err).toContain("POST 500");
    expect(io.err).not.toContain("GET 402");
  });

  it("refuses a response that is not a 402 rather than inventing terms", async () => {
    const fixture = await startFixture({ status: 500 });
    const io = capture();
    const code = await runCli({
      argv: ["inspect", fixture.url],
      env: {},
      stdout: io.stdout,
      stderr: io.stderr,
    });
    expect(code).toBe(1);
    expect(io.out).toBe("");
    expect(io.err).toContain("no 402 challenge was read");
  });
});

describe("confirm: print the payee first, then write it", () => {
  it("prints before writing, adds exactly that payee, and is idempotent", async () => {
    const fixture = await startFixture();
    const { path } = await tempPolicy(JSON.parse(await readFile(EXAMPLE_PATH, "utf8")));

    let fileAtPrintTime = "";
    let printed = "";
    const first = await confirmPayee({
      url: fixture.url,
      policyPath: path,
      onInspect: async (inspection) => {
        // Reading the file here is the proof that the write has not happened yet.
        fileAtPrintTime = await readFile(path, "utf8");
        printed = formatInspection(inspection);
      },
    });

    expect(first.added).toBe(true);
    expect(printed).toContain(`payee: ${PAY_TO}`);
    expect(fileAtPrintTime).not.toContain(PAY_TO);
    expect(JSON.parse(fileAtPrintTime).allowed_pay_to).toEqual([]);

    const after = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    expect(after.allowed_pay_to).toEqual([PAY_TO]);
    // Nothing else moved: the cap and the windows are the shipped ones.
    expect(after.max_amount).toEqual({ value: "0.10", decimals: 6 });
    expect(Array.isArray(after.velocity) === false).toBe(true);
    expect((after.velocity as { windows: unknown[] }).windows).toHaveLength(3);

    const second = await confirmPayee({ url: fixture.url, policyPath: path });
    expect(second.added).toBe(false);
    expect(JSON.parse(await readFile(path, "utf8")).allowed_pay_to).toEqual([PAY_TO]);
  });

  it("runCli confirm prints the terms and the confirmation, and needs no key", async () => {
    const fixture = await startFixture();
    const { path } = await tempPolicy(JSON.parse(await readFile(EXAMPLE_PATH, "utf8")));
    const io = capture();
    const code = await runCli({
      argv: ["confirm", fixture.url, "--policy", path],
      env: {},
      stdout: io.stdout,
      stderr: io.stderr,
    });
    expect(code).toBe(0);
    expect(io.err).toBe("");
    expect(io.out).toContain(`payee: ${PAY_TO}`);
    expect(io.out).toContain("confirmed: added");
    expect(JSON.parse(await readFile(path, "utf8")).allowed_pay_to).toEqual([PAY_TO]);
  });

  it("does not add a payee when the policy's network is not offered", async () => {
    const fixture = await startFixture({ network: SOLANA, payTo: OTHER_PAY_TO });
    const { path } = await tempPolicy(JSON.parse(await readFile(EXAMPLE_PATH, "utf8")));
    const before = await readFile(path, "utf8");
    const io = capture();
    const code = await runCli({
      argv: ["confirm", fixture.url, "--policy", path],
      env: {},
      stdout: io.stdout,
      stderr: io.stderr,
    });
    expect(code).toBe(1);
    expect(io.out).toBe("");
    expect(io.err).toContain("offers no payment on eip155:8453");
    expect(await readFile(path, "utf8")).toBe(before);
  });

  it("does not write when no challenge is readable", async () => {
    const fixture = await startFixture({ status: 500 });
    const { path } = await tempPolicy(JSON.parse(await readFile(EXAMPLE_PATH, "utf8")));
    const before = await readFile(path, "utf8");
    const io = capture();
    const code = await runCli({
      argv: ["confirm", fixture.url, "--policy", path],
      env: {},
      stdout: io.stdout,
      stderr: io.stderr,
    });
    expect(code).toBe(1);
    expect(await readFile(path, "utf8")).toBe(before);
    expect(io.out).toBe("");
    expect(io.err).toContain("no 402 challenge was read");
  });

  it("refuses a malformed policy before printing anything", async () => {
    const fixture = await startFixture();
    const { path } = await tempPolicy({
      max_amount: { value: "0.10", decimals: 6 },
      network: NETWORK,
      asset: USDC,
      allowed_pay_to: [],
      unknown_payee: "deny",
      velocity: { windows: [] },
      not_a_field: true,
    });
    const before = await readFile(path, "utf8");
    const io = capture();
    const code = await runCli({
      argv: ["confirm", fixture.url, "--policy", path],
      env: {},
      stdout: io.stdout,
      stderr: io.stderr,
    });
    expect(code).toBe(2);
    expect(io.out).toBe("");
    expect(io.err).toContain("not_a_field");
    expect(await readFile(path, "utf8")).toBe(before);
  });
});

describe("the proxy refusal carries the first-run fix", () => {
  it("names the rule, the exact JSON line, and the confirm command", async () => {
    const fixture = await startFixture();
    const { path } = await tempPolicy(JSON.parse(await readFile(EXAMPLE_PATH, "utf8")));
    const io = capture();
    const code = await runCli({
      argv: [fixture.url, "--policy", path],
      // A throwaway 32-byte key: the policy refuses before this key signs anything.
      env: { PAYSTAGE_PRIVATE_KEY: `0x${"11".repeat(32)}` },
      stdout: io.stdout,
      stderr: io.stderr,
    });

    expect(code).toBe(1);
    expect(io.err).toContain("rule=unknown_payee");
    expect(io.err).toContain("add this line to allowed_pay_to in the policy file");
    expect(io.err).toContain(`"${PAY_TO}"`);
    expect(io.err).toContain(`paystage-mcp-pay confirm ${fixture.url} --policy ${path}`);
    // Refused before a signature: the fixture never saw a payment header.
    expect(fixture.paymentHeaderSeen).toBe(false);
  });
});

describe("README", () => {
  it("says the cap is a ceiling and not a price, and why there is no zero-config default", async () => {
    const readme = await readFile(join(PACKAGE_ROOT, "README.md"), "utf8");
    const lower = readme.toLowerCase();
    expect(lower).toContain("cap is a ceiling");
    expect(lower).toContain("not a price");
    expect(lower).toContain("no zero-config default");
    expect(readme).toContain("allowed_pay_to");
  });
});

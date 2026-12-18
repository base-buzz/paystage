#!/usr/bin/env node
/**
 * **One-command local smoke of the paid x402 path (#985).**
 *
 *   node scripts/smoke-paid.mjs
 *
 * Builds the real Hono app in-process with a **counting mock facilitator**, runs the
 * 402 → sign → upfront settle → receipt → replay cycle through `app.request()`, and prints
 * **exactly one line per stage**. Any failure prints the failing stage and exits 1; a clean
 * run prints `smoke: 6/6 stages ok` and exits 0.
 *
 * The route under test is the side-effectful `POST /v1/intel402/seller`, which uses x402 v2's
 * `upfront` flow (#1525): settlement happens before the handler, so `verify` is never called.
 *
 * Local only, by construction:
 *  - the facilitator is a plain object in this file (`verify`/`settle` counters), never the network;
 *  - the payer key is generated in memory for this run and never printed, stored or logged;
 *  - `globalThis.fetch` is replaced with a thrower for the duration, so a stray outbound call
 *    fails the smoke instead of reaching a real facilitator;
 *  - no env var, key file or wallet is read. The payee is the repo's test address.
 *
 * The signature is a real EIP-712 `TransferWithAuthorization` (the exact-EVM x402 shape), signed by
 * a throwaway `viem` account. The mock facilitator accepts it without checking cryptography — that
 * is the point of a mocked facilitator — but the signing path is the production shape, not a stub.
 *
 * Prerequisites (once): `npm ci` at the repo root and `npm ci` in `apps/hosted` (the hosted app keeps
 * its own lockfile). No `npm run build` is needed: the script bundles `apps/hosted/src/app.ts` with
 * the hosted `esbuild`, aliasing the workspace packages to their sources, so it cannot test a stale
 * `dist/`.
 *
 * Test seam: `--break=settle` makes the mock facilitator fail deliberately, proving the non-zero
 * exit and the named failing stage; `--break=verify` proves the upfront route never calls verify.
 * `scripts/smoke-paid.test.mjs` uses both.
 */
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";


const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOSTED = path.join(ROOT, "apps", "hosted");
// Resolve the signer and bundler from the hosted install, so `node scripts/smoke-paid.mjs`
// needs only `cd apps/hosted && npm ci` — not a second install at the repo root.
const requireFromHosted = createRequire(path.join(HOSTED, "package.json"));
const PATH_UNDER_TEST = "/v1/intel402/seller?host=api.arkm.com";
const PAYER_FALLBACK = "0x00000000000000000000000000000000000000A1";
const TX = `0x${"ab".repeat(32)}`;

const STAGES = [
  { n: 1, name: "challenge" },
  { n: 2, name: "sign" },
  { n: 3, name: "upfront" },
  { n: 4, name: "settle" },
  { n: 5, name: "receipt" },
  { n: 6, name: "replay" },
];

class StageFailure extends Error {
  constructor(stage, cause) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.stage = stage;
  }
}

function oneLine(value) {
  return String(value).replace(/\s+/g, " ").trim();
}

function shortAddress(address) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function shortTx(tx) {
  return `${tx.slice(0, 10)}…${tx.slice(-6)}`;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * Bundle the app to a file inside `apps/hosted/node_modules/.cache` so bare imports resolve from
 * the hosted install, and alias the workspace packages to source so a stale `dist/` cannot make
 * this smoke test old code.
 */
async function loadHostedApp() {
  const esbuild = requireFromHosted("esbuild");
  const cacheDir = path.join(HOSTED, "node_modules", ".cache", "paystage-smoke");
  mkdirSync(cacheDir, { recursive: true });
  const outfile = path.join(cacheDir, `app-${process.pid}-${Date.now()}.mjs`);

  const workspaceSource = {
    name: "paystage-workspace-source",
    setup(build) {
      build.onResolve({ filter: /^@paystage\// }, (args) => {
        const segments = args.path.split("/");
        const pkg = segments[1];
        const sub = segments.slice(2).join("/");
        const file = path.join(ROOT, "packages", pkg, "src", sub ? `${sub}.ts` : "index.ts");
        return existsSync(file) ? { path: file } : null;
      });
    },
  };

  try {
    await esbuild.build({
      entryPoints: [path.join(HOSTED, "src", "app.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node20",
      packages: "external",
      outfile,
      logLevel: "silent",
      plugins: [workspaceSource],
    });
    const mod = await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
    assert(typeof mod.createApp === "function", "bundled app did not export createApp");
    return mod.createApp;
  } finally {
    rmSync(outfile, { force: true });
  }
}

/**
 * The counting facilitator. `breakAt` is the test seam: a deliberate failure the test uses to
 * prove the smoke exits non-zero and names the stage, never a switch a normal run sets.
 */
function createMockFacilitator(breakAt) {
  let verifyCalls = 0;
  let settleCalls = 0;

  const client = {
    getSupported: async () => ({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: async () => {
      verifyCalls += 1;
      if (breakAt === "verify") throw new Error("deliberate test breakage: mock verify threw");
      return { isValid: true, payer: PAYER_FALLBACK };
    },
    settle: async () => {
      settleCalls += 1;
      if (breakAt === "settle") throw new Error("deliberate test breakage: mock settle threw");
      return {
        success: true,
        transaction: TX,
        network: "eip155:84532",
        payer: PAYER_FALLBACK,
      };
    },
  };

  return {
    client,
    verifyCalls: () => verifyCalls,
    settleCalls: () => settleCalls,
  };
}

function baseEnv() {
  return {
    PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
    PAYSTAGE_PRICE: "$0.002",
    PAYSTAGE_NETWORK: "eip155:84532",
    // Configured but never contacted: the injected mock is what the app uses.
    FACILITATOR_URL: "https://x402.org/facilitator",
    FREE_TIER_ENABLED: "false",
    PAID_QUOTA_ENABLED: "false",
  };
}

function decodeBase64Json(value, label) {
  assert(typeof value === "string" && value.length > 0, `${label} is absent`);
  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  } catch (error) {
    throw new Error(`${label} is not base64 JSON: ${oneLine(error)}`);
  }
}

async function runSmoke({ createApp, write, breakAt = "" }) {
  assert(["", "verify", "settle"].includes(breakAt), `unknown --break value: ${breakAt}`);
  const facilitator = createMockFacilitator(breakAt);
  const app = createApp(baseEnv(), { facilitatorClient: facilitator.client });
  const state = {};

  const stages = {
    async challenge() {
      const res = await app.request(PATH_UNDER_TEST, { method: "POST" });
      assert(res.status === 402, `expected 402, got ${res.status}`);
      const raw = res.headers.get("payment-required");
      assert(raw, "402 response has no PAYMENT-REQUIRED header");
      const challenge = decodeBase64Json(raw, "PAYMENT-REQUIRED");
      assert(Array.isArray(challenge.accepts) && challenge.accepts.length > 0, "challenge has no accepts[]");
      assert(
        challenge.accepts[0]?.extra?.paymentFlow === "upfront",
        `challenge does not advertise extra.paymentFlow=upfront (got ${String(challenge.accepts[0]?.extra?.paymentFlow)})`,
      );
      state.challenge = challenge;
      return `402 · PAYMENT-REQUIRED present (${raw.length} bytes) · extra.paymentFlow=upfront`;
    },

    async sign() {
      // Loaded here, not at module load, so a missing hosted install is a named stage failure
      // instead of a stack trace before the report starts.
      const { getAddress } = requireFromHosted("viem");
      const { generatePrivateKey, privateKeyToAccount } = requireFromHosted("viem/accounts");
      const accepted = state.challenge.accepts[0];
      assert(accepted?.extra?.name && accepted?.extra?.version, "challenge lacks the EIP-712 domain name/version");
      assert(accepted?.asset && accepted?.payTo && accepted?.amount, "challenge lacks asset/payTo/amount");

      // Throwaway key, in memory for this process only. Never printed.
      const account = privateKeyToAccount(generatePrivateKey());
      const now = Math.floor(Date.now() / 1000);
      const authorization = {
        from: account.address,
        to: getAddress(accepted.payTo),
        value: accepted.amount,
        validAfter: "0",
        validBefore: String(now + Number(accepted.maxTimeoutSeconds ?? 300)),
        nonce: `0x${randomBytes(32).toString("hex")}`,
      };
      const signature = await account.signTypedData({
        domain: {
          name: accepted.extra.name,
          version: accepted.extra.version,
          chainId: Number(String(accepted.network).split(":")[1]),
          verifyingContract: getAddress(accepted.asset),
        },
        types: {
          TransferWithAuthorization: [
            { name: "from", type: "address" },
            { name: "to", type: "address" },
            { name: "value", type: "uint256" },
            { name: "validAfter", type: "uint256" },
            { name: "validBefore", type: "uint256" },
            { name: "nonce", type: "bytes32" },
          ],
        },
        primaryType: "TransferWithAuthorization",
        message: {
          from: getAddress(authorization.from),
          to: getAddress(authorization.to),
          value: BigInt(authorization.value),
          validAfter: BigInt(authorization.validAfter),
          validBefore: BigInt(authorization.validBefore),
          nonce: authorization.nonce,
        },
      });

      state.paymentHeader = Buffer.from(
        JSON.stringify({
          x402Version: 2,
          accepted,
          payload: { authorization, signature },
        }),
      ).toString("base64");
      state.account = account.address;
      return `ephemeral EIP-712 key ${shortAddress(account.address)} signed TransferWithAuthorization`;
    },

    async upfront() {
      const res = await app.request(PATH_UNDER_TEST, {
        method: "POST",
        headers: { "payment-signature": state.paymentHeader },
      });
      state.paid = res;
      // x402 v2's upfront flow settles before the resource runs, so verify is skipped entirely.
      assert(facilitator.verifyCalls() === 0, `verify called ${facilitator.verifyCalls()} times on the upfront flow, expected 0`);
      assert(
        facilitator.settleCalls() === 1,
        `settle called ${facilitator.settleCalls()} times before the handler, expected 1`,
      );
      // A non-200 after the upfront settlement attempt belongs to the settle stage, so the failure
      // names the stage that actually broke rather than blaming prevalidation.
      return `mocked facilitator verify=0 · settle attempted before handler · HTTP ${res.status}`;
    },

    async settle() {
      assert(facilitator.settleCalls() === 1, `settle called ${facilitator.settleCalls()} times, expected 1`);
      assert(state.paid.status === 200, `paid request answered ${state.paid.status} after upfront settlement, expected 200`);
      const raw = state.paid.headers.get("payment-response");
      assert(raw, "paid response has no PAYMENT-RESPONSE header");
      const receipt = decodeBase64Json(raw, "PAYMENT-RESPONSE");
      assert(receipt.success !== false, "PAYMENT-RESPONSE reports success=false");
      assert(typeof receipt.transaction === "string" && receipt.transaction.length > 0, "PAYMENT-RESPONSE has no transaction");
      state.receiptRaw = raw;
      state.tx = receipt.transaction;
      return `mocked facilitator settle=1 · fake tx ${shortTx(receipt.transaction)}`;
    },

    async receipt() {
      const receipt = decodeBase64Json(state.receiptRaw, "PAYMENT-RESPONSE");
      assert(receipt.transaction === state.tx, "PAYMENT-RESPONSE transaction changed between settle and receipt");
      const body = await state.paid.clone().json();
      assert(body?.receipt?.tx === state.tx, "response body receipt.tx does not match PAYMENT-RESPONSE");
      state.firstBody = new Uint8Array(await state.paid.clone().arrayBuffer());
      return `PAYMENT-RESPONSE parseable · tx matches the body receipt`;
    },

    async replay() {
      const res = await app.request(PATH_UNDER_TEST, {
        method: "POST",
        headers: { "payment-signature": state.paymentHeader },
      });
      assert(res.status === 200, `replay answered ${res.status}, expected 200`);
      assert(res.headers.get("x-paystage-replay") === "1", "replay was not served by the #978 middleware");
      assert(facilitator.settleCalls() === 1, `replay settled again: settle=${facilitator.settleCalls()}`);
      assert(facilitator.verifyCalls() === 0, `replay verified again: verify=${facilitator.verifyCalls()}`);
      const body = new Uint8Array(await res.arrayBuffer());
      assert(Buffer.compare(Buffer.from(body), Buffer.from(state.firstBody)) === 0, "replay body differs from the first response");
      return `#978 middleware present · identical body · verify=0 · settle=1`;
    },
  };

  const fail = (stage, error) => {
    const line = `${stage.n} ${stage.name} · FAILED · ${oneLine(error)}`;
    write(line);
    throw new StageFailure(stage, error);
  };

  for (const stage of STAGES) {
    try {
      const detail = await stages[stage.name]();
      write(`${stage.n} ${stage.name} · ${detail}`);
    } catch (error) {
      if (error instanceof StageFailure) throw error;
      fail(stage, error);
    }
  }

  write(`smoke: ${STAGES.length}/${STAGES.length} stages ok`);
  return 0;
}

async function main() {
  const write = (line) => process.stdout.write(`${line}\n`);
  const originalFetch = globalThis.fetch;
  const originalConsole = { log: console.log, warn: console.warn, error: console.error };
  const args = process.argv.slice(2);
  const breakArg = args.find((arg) => arg.startsWith("--break="));
  const breakAt = breakArg ? breakArg.slice("--break=".length) : "";
  const verbose = args.includes("--verbose");
  const captured = [];

  // No outbound call may leave this process. A stray fetch fails the stage rather than reaching a
  // real facilitator; nothing in this smoke needs the network.
  globalThis.fetch = () => {
    throw new Error("network call attempted by the local paid smoke");
  };
  if (!verbose) {
    const capture = (level) => (...args) => captured.push(`[${level}] ${args.map(String).join(" ")}`);
    console.log = capture("log");
    console.warn = capture("warn");
    console.error = capture("error");
  }

  try {
    const createApp = await loadHostedApp();
    const code = await runSmoke({ createApp, write, breakAt });
    return code;
  } catch (error) {
    if (error instanceof StageFailure) {
      write(`smoke: failed at stage ${error.stage.n}/${STAGES.length} (${error.stage.name})`);
      return 1;
    }
    const missingDeps =
      error?.code === "MODULE_NOT_FOUND" || /Cannot find (?:module|package)/.test(oneLine(error));
    write(
      missingDeps
        ? `smoke: failed before stage 1 · dependencies missing — run \`npm ci\` at the repo root and \`cd apps/hosted && npm ci\` · ${oneLine(error)}`
        : `smoke: failed before stage 1 · ${oneLine(error)}`,
    );
    return 1;
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalConsole.log;
    console.warn = originalConsole.warn;
    console.error = originalConsole.error;
    if (verbose && captured.length > 0) process.stdout.write(`${captured.join("\n")}\n`);
  }
}

main().then((code) => {
  process.exitCode = code;
});

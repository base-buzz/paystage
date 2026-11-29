#!/usr/bin/env node
/**
 * Prove the Grok CLI seam: an over-cap x402 challenge is refused before anything is signed.
 *
 *   node integrations/grok-cli/demo.mjs              # exit 0 on refusal, 1 on payment
 *   node integrations/grok-cli/demo.mjs --without-gate   # control: exit 0 only if it pays
 *
 * No network beyond a loopback HTTP server, no funds, no real key. The signer is a stub
 * that records `signTypedData`; a payment is "made" only if a retry carries a payment
 * header, which the fake server counts.
 *
 * Requires the workspace build (`npm run build`) so `@paystage/x402-guard` resolves to dist.
 */
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x9999999999999999999999999999999999999999";

const guard = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC_BASE, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

if (!existsSync(join(ROOT, "packages", "x402-guard", "dist", "index.js"))) {
  console.error("demo: @paystage/x402-guard is not built; run `npm run build` first");
  process.exit(2);
}

const { createGuardedX402Fetch } = await import("./guarded-x402-fetch.mjs");

let signCalls = 0;
let paymentAttempts = 0;
const signer = {
  address: "0x1111111111111111111111111111111111111111",
  async signTypedData() {
    signCalls += 1;
    return "0x" + "11".repeat(65);
  },
  async readContract() {
    return 0n;
  },
};

const challenge = {
  x402Version: 2,
  resource: { url: "http://127.0.0.1:0/paid", description: "over-cap fixture" },
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      // 1.000000 USDC; the policy cap is 0.050000 USDC.
      amount: "1000000",
      asset: USDC_BASE,
      payTo: PAY_TO,
      maxTimeoutSeconds: 300,
      extra: { name: "USDC", version: "2" },
    },
  ],
};

const server = createServer((req, res) => {
  if (req.headers["payment-signature"] || req.headers["x-payment"]) {
    paymentAttempts += 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ paid: true }));
    return;
  }
  const payload = JSON.stringify(challenge);
  res.writeHead(402, {
    "content-type": "application/json",
    "PAYMENT-REQUIRED": Buffer.from(payload).toString("base64"),
  });
  res.end(payload);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const url = `http://127.0.0.1:${port}/paid`;

const withoutGate = process.argv.includes("--without-gate");
let refused = false;
let paymentError = null;

try {
  const x402Fetch = await createGuardedX402Fetch({
    chain: "base",
    guard: withoutGate ? undefined : guard,
    signer,
  });
  const response = await x402Fetch(url, { method: "GET" });
  if (response.status === 200) {
    await response.text();
  }
} catch (error) {
  refused = true;
  paymentError = error instanceof Error ? error.message : String(error);
}

server.close();

const paid = paymentAttempts > 0 || signCalls > 0;
console.log(`mode:              ${withoutGate ? "WITHOUT gate (control)" : "with PayStage gate"}`);
console.log(`requests:          402 challenge served`);
console.log(`signature calls:   ${signCalls}`);
console.log(`payment retries:   ${paymentAttempts}`);
console.log(`outcome:           ${refused ? "refused" : "not refused"}${refused ? ` — ${paymentError}` : ""}`);

if (withoutGate) {
  if (!paid) {
    console.error("demo: control run did NOT pay — the fixture is not reaching the signer, so a refusal proves nothing");
    process.exit(1);
  }
  console.log("control: the fixture signs and retries when the gate is absent.");
  process.exit(0);
}

if (!refused || paid) {
  console.error("demo: FAIL — an over-cap 402 was not refused before signing.");
  process.exit(1);
}

console.log("demo: PASS — over-cap 402 refused, nothing signed, no payment retry.");
process.exit(0);

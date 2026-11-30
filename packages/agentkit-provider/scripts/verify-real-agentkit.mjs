#!/usr/bin/env node
/**
 * Compatibility check against the real `@coinbase/agentkit`, not the test fixture.
 *
 * AgentKit is a peer dependency and deliberately not installed in this workspace, so this script
 * skips (exit 0 with a message) when it cannot import it. Run it wherever AgentKit is installed:
 *
 *   npm install @coinbase/agentkit@0.10.4 --no-save --ignore-scripts
 *   node packages/agentkit-provider/scripts/verify-real-agentkit.mjs
 *
 * What it proves, and nothing more: the subclass has the real class in its prototype chain, the
 * action list is exactly the stock provider's, and the client the real `createX402Client` builds
 * leaves with the gate installed. The signing assertions live in the vitest suite.
 */

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let agentkit;
try {
  agentkit = require("@coinbase/agentkit");
} catch {
  console.log("SKIP real-agentkit: @coinbase/agentkit is not installed here");
  process.exit(0);
}

const { GuardedX402ActionProvider, guardedX402ActionProvider } = await import("../dist/index.js");

const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_assets: [
    { symbol: "USDC", decimals: 6, address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", network: "eip155:8453" },
  ],
  allowed_networks: ["eip155:8453"],
  allowed_pay_to: ["0xc64a71e150cd21ebc4b12695850bed6b067743bc"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures.push(label);
};

// `./package.json` is not exported by the package, so read it from the resolved entry's tree.
const { readFileSync } = await import("node:fs");
const { dirname, join } = await import("node:path");
let manifest;
for (let dir = dirname(require.resolve("@coinbase/agentkit")); dir !== dirname(dir); dir = dirname(dir)) {
  try {
    const candidate = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (candidate.name === "@coinbase/agentkit") {
      manifest = candidate;
      break;
    }
  } catch {
    // keep walking
  }
}
console.log(`agentkit ${manifest?.version ?? "unknown"}`);

const provider = guardedX402ActionProvider({ policy });
check(provider instanceof agentkit.X402ActionProvider, "provider is an instance of the real X402ActionProvider");
check(provider instanceof GuardedX402ActionProvider, "provider is a GuardedX402ActionProvider");

const stockNames = agentkit.x402ActionProvider().getActions({}).map((a) => a.name).sort();
const guardedNames = provider.getActions({}).map((a) => a.name).sort();
check(
  JSON.stringify(stockNames) === JSON.stringify(guardedNames),
  `action names identical to stock (${stockNames.join(", ")})`,
);

// The real `createX402Client` with a wallet it does not recognise returns a plain client; the point
// is that our override still hands back that same client with the hook installed.
const client = await provider.createX402Client({});
check(typeof client.onBeforePaymentCreation === "function", "returned client can register hooks");
check(
  (client.beforePaymentCreationHooks ?? []).length === 1,
  "exactly one beforePaymentCreation hook is installed",
);

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nreal-agentkit compatibility: pass");

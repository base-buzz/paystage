#!/usr/bin/env node
// Real Base Sepolia payment attempt against a mandate whose stored record is revoked (#545).
//
// Run: /work/ops/bin/with-secret supabase node apps/hosted/scripts/revoked-mandate-refusal.mjs <serial>
// Key: PAYSTAGE_E2E_KEY (hex, testnet only) or PAYSTAGE_E2E_KEY_FILE, same convention as e2e-paid.mjs.
//
// The wallet pays the live Sepolia API's x402 fee; the evaluation it asks for is then refused because
// the hosted mandate record marks the serial revoked. The point is the refusal, so the script insists
// on HTTP 200 + decision do_not_pay + reason_codes containing accept.mandate.revoked, and prints the
// settlement tx hash so the run can be checked on chain.

import { readFileSync } from "node:fs";
import { wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";
import { provenanceHeaders } from "../../../packages/loadgen/src/provenance.mjs";

const BASE_URL = process.env.PAYSTAGE_E2E_BASE_URL || "https://sepolia.api.paystage.xyz";
const NETWORK = "eip155:84532";
const SEPOLIA_USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const serial = process.argv[2];
// Label recorded on the event. `test` is a legacy stored value the deployed sepolia worker still
// accepts; the console maps it to our-probe on read. Override with PAYSTAGE_SOURCE.
const SOURCE = process.env.PAYSTAGE_SOURCE || "dev-loadgen";
if (!serial) {
  console.error("usage: revoked-mandate-refusal.mjs <mandate serial>");
  process.exit(2);
}

function loadKey() {
  if (process.env.PAYSTAGE_E2E_KEY) return process.env.PAYSTAGE_E2E_KEY;
  const file = process.env.PAYSTAGE_E2E_KEY_FILE || "/home/box/.secrets/paystage-sepolia-throwaway.key";
  return readFileSync(file, "utf8").trim();
}

const raw = loadKey();
if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) {
  console.error("key is not a valid 32-byte hex private key");
  process.exit(2);
}
const account = privateKeyToAccount(raw.startsWith("0x") ? raw : `0x${raw}`);
console.log("payer address:", account.address);

const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
  console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing; run under /work/ops/bin/with-secret supabase");
  process.exit(2);
}

const rowRes = await fetch(
  `${supabaseUrl.replace(/\/$/, "")}/rest/v1/mandates?serial=eq.${encodeURIComponent(serial)}&select=serial,state,envelope&limit=1`,
  { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
);
const [row] = await rowRes.json();
if (!row) {
  console.error(`no mandate row for ${serial}`);
  process.exit(1);
}
console.log("mandate serial:", row.serial, "state:", row.state);
if (row.state !== "revoked") {
  console.error("FAIL: the stored mandate is not revoked; this run would not prove the row");
  process.exit(1);
}

const body = {
  payment_required: {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
        amount: "2000",
        asset: SEPOLIA_USDC,
        payTo: PAY_TO,
        maxTimeoutSeconds: 300,
        extra: { name: "USDC", version: "2" },
      },
    ],
  },
  policy: {
    version: 1,
    max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [PAY_TO],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: SEPOLIA_USDC, network: NETWORK }],
    allowed_networks: [NETWORK],
    max_timeout_seconds: 300,
    unknown_payee: "review",
  },
  mandate: { mandate: row.envelope },
};

const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: NETWORK, client: new ExactEvmScheme(account) }],
});

const at = new Date().toISOString();
const res = await fetchWithPayment(`${BASE_URL.replace(/\/+$/, "")}/v1/evaluate_mcp_payment`, {
  method: "POST",
  headers: {
    ...(await provenanceHeaders("own-ci")),
    "content-type": "application/json",
    "x-paystage-source": SOURCE,
    // The free tier would answer 200 before any payment could be signed; this run is about the paid path.
    "x-paystage-force-payment": "1",
  },
  body: JSON.stringify(body),
});

const headerName = ["PAYMENT-RESPONSE", "payment-response", "X-PAYMENT-RESPONSE", "x-payment-response"].find((n) =>
  res.headers.get(n),
);
const headerValue = headerName ? res.headers.get(headerName) : null;
let payment = null;
if (headerValue) {
  try {
    payment = decodePaymentResponseHeader(headerValue);
  } catch (error) {
    payment = { decodeError: error instanceof Error ? error.message : String(error) };
  }
}

const text = await res.text();
let parsed;
try {
  parsed = JSON.parse(text);
} catch {
  parsed = text;
}
const txHash = payment && (payment.transaction || payment.txHash || payment.tx_hash || payment.transactionHash);
const result = {
  at,
  http: res.status,
  decision: parsed && parsed.decision,
  reason_codes: parsed && parsed.reason_codes,
  reasons: parsed && parsed.reasons,
  failing_rules:
    parsed && Array.isArray(parsed.steps)
      ? parsed.steps.filter((step) => step.outcome === "fail").map((step) => step.rule)
      : undefined,
  payment,
  txHash,
};
console.log(JSON.stringify(result, null, 2));

if (res.status !== 200) {
  console.error(`FAIL: expected HTTP 200, got ${res.status}`);
  process.exit(1);
}
if (result.decision !== "do_not_pay") {
  console.error(`FAIL: expected decision do_not_pay, got ${result.decision}`);
  process.exit(1);
}
if (!Array.isArray(result.reason_codes) || !result.reason_codes.includes("accept.mandate.revoked")) {
  console.error("FAIL: reason_codes does not name accept.mandate.revoked");
  process.exit(1);
}
if (!txHash) {
  console.error("FAIL: no settlement tx hash in PAYMENT-RESPONSE");
  process.exit(1);
}
console.log("OK: payment attempted on Sepolia, evaluation refused with the revocation named");

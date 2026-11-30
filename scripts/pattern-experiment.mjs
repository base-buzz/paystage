#!/usr/bin/env node
/**
 * Backlog #408 — the Sepolia pattern experiment, paid path.
 *
 * Measures the **sponsored exact-scheme settlement** pattern: a payer that holds
 * USDC but no ETH signs an EIP-3009 authorisation, our self-facilitator broadcasts
 * it and pays the gas. This is the only on-chain payment path available to the
 * provisioned LOADGEN keys (0 ETH, and funding wallets is out of scope), so it is
 * measured here rather than assumed.
 *
 *   /work/ops/bin/with-secret LOADGEN_KEY_1 node scripts/pattern-experiment.mjs \
 *     --payments 60 --concurrency 3 --out /tmp/p408/sponsored.json
 *
 * Testnet only: the seller URL and network are hard-coded to Base Sepolia.
 * The key is read from the environment and never printed. Each call is a real
 * 0.002 USDC payment; 60 calls spend 0.12 testnet USDC.
 */
import { writeFileSync } from "node:fs";
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";

const NETWORK = "eip155:84532";
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const SELLER = "https://sepolia.api.paystage.xyz/v1/paid/evaluate_mcp_payment";
const RPC = "https://sepolia.base.org";

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
};
const TOTAL = Number(opt("payments", "20"));
const CONCURRENCY = Math.max(1, Number(opt("concurrency", "1")));
const OUT = opt("out", "");

const REQUEST_BODY = {
  payment_required: {
    x402Version: 2,
    accepts: [{
      scheme: "exact",
      network: NETWORK,
      amount: "2000",
      asset: USDC,
      payTo: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
      maxTimeoutSeconds: 300,
      extra: { name: "USDC", version: "2" },
    }],
  },
  policy: {
    version: 1,
    max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: NETWORK }],
    allowed_networks: [NETWORK],
    max_timeout_seconds: 300,
    unknown_payee: "review",
  },
};

const key = process.env.LOADGEN_KEY_1;
if (!key) {
  console.error("pattern-experiment: no LOADGEN_KEY_1 (inject it with /work/ops/bin/with-secret)");
  process.exit(2);
}
if (!/^(0x)?[0-9a-fA-F]{64}$/.test(key.trim())) {
  console.error("pattern-experiment: LOADGEN_KEY_1 is not a 32-byte hex key (value not printed)");
  process.exit(2);
}
const account = privateKeyToAccount(key.trim().startsWith("0x") ? key.trim() : `0x${key.trim()}`);

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

const client = x402Client.fromConfig({ schemes: [{ network: NETWORK, client: new ExactEvmScheme(account) }] });
const paidFetch = wrapFetchWithPayment(fetch, client);
const headers = { "content-type": "application/json", "x-paystage-source": "own-loadgen" };

const attempts = [];
let next = 0;

async function one(index) {
  const started = Date.now();
  const row = { index, startedAt: new Date().toISOString(), ok: false, status: null, tx: null, latencyMs: null, error: null };
  try {
    const res = await paidFetch(SELLER, { method: "POST", headers, body: JSON.stringify(REQUEST_BODY) });
    row.status = res.status;
    const raw = await res.text().catch(() => "");
    if (res.status !== 200) {
      row.body = raw.slice(0, 400);
      const ch = res.headers.get("payment-required") ?? res.headers.get("PAYMENT-REQUIRED");
      if (ch) {
        try {
          const decoded = JSON.parse(Buffer.from(ch, "base64").toString("utf8"));
          row.challengeError = decoded?.error ?? null;
        } catch { /* ignore */ }
      }
    }
    const header = res.headers.get("payment-response") ?? res.headers.get("PAYMENT-RESPONSE");
    if (header) {
      const decoded = decodePaymentResponseHeader(header);
      const tx = decoded?.transaction ?? decoded?.txHash;
      if (typeof tx === "string") row.tx = tx;
    }
    row.ok = res.status === 200 && typeof row.tx === "string";
    if (!row.ok) row.error = `status ${res.status}`;
  } catch (error) {
    row.error = String(error?.message ?? error).slice(0, 300);
  }
  row.latencyMs = Date.now() - started;
  attempts.push(row);
}

async function worker() {
  while (next < TOTAL) {
    const i = next++;
    await one(i);
  }
}
console.log(`sponsored exact settlement: ${TOTAL} payment(s), concurrency ${CONCURRENCY}, payer ${account.address}`);
const startedAt = Date.now();
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
const wallMs = Date.now() - startedAt;

// Receipts: gas used, effective price, calldata bytes, block.
for (const row of attempts) {
  if (!row.tx) continue;
  try {
    const [tx, receipt] = await Promise.all([
      rpc("eth_getTransactionByHash", [row.tx]),
      rpc("eth_getTransactionReceipt", [row.tx]),
    ]);
    if (tx && receipt) {
      row.block = Number(receipt.blockNumber);
      row.gasUsed = Number(receipt.gasUsed);
      row.gasPrice = Number(receipt.effectiveGasPrice);
      row.inputBytes = (tx.input.length - 2) / 2;
      row.minedStatus = receipt.status;
    }
  } catch (error) {
    row.receiptError = String(error?.message ?? error).slice(0, 200);
  }
}

const ok = attempts.filter((a) => a.ok);
const gas = ok.filter((a) => a.gasUsed);
const summary = {
  generatedAt: new Date().toISOString(),
  seller: SELLER,
  network: NETWORK,
  payer: account.address,
  payments: TOTAL,
  concurrency: CONCURRENCY,
  settled: ok.length,
  failed: attempts.length - ok.length,
  wallMs,
  latencyMs: ok.map((a) => a.latencyMs).sort((a, b) => a - b),
  gasUsed: gas.map((a) => a.gasUsed).sort((a, b) => a - b),
  gasPrice: [...new Set(gas.map((a) => a.gasPrice))],
  inputBytes: [...new Set(gas.map((a) => a.inputBytes))],
  blocks: [...new Set(ok.map((a) => a.block).filter(Boolean))],
  attempts,
};
console.log(JSON.stringify({
  settled: summary.settled, failed: summary.failed, wallMs,
  gasUsedMin: summary.gasUsed[0], gasUsedMax: summary.gasUsed.at(-1),
  gasUsedMedian: summary.gasUsed[Math.floor(summary.gasUsed.length / 2)],
  gasPrice: summary.gasPrice, blocks: summary.blocks.length,
}, null, 2));
if (OUT) {
  writeFileSync(OUT, JSON.stringify(summary, null, 1) + "\n");
  console.log(`wrote ${OUT}`);
}

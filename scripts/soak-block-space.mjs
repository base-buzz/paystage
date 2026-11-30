#!/usr/bin/env node
/**
 * Backlog #408 — block space and cost of the soak's real Sepolia payments.
 *
 * Reads the 100-wallet soak journal (read-only), pulls every transaction and receipt
 * from a public Base Sepolia RPC, and reports what a payment costs in gas, calldata,
 * block space and USD. It changes nothing on chain and holds no key.
 *
 *   node scripts/soak-block-space.mjs
 *   node scripts/soak-block-space.mjs --journal /work/clients/journal.jsonl --out /tmp/space.json
 *
 * The journal is the soak's, not this script's: only `transfer(address,uint256)` rows
 * with a transaction hash are counted. Prices are fetched, dated and printed beside the
 * fee (rule 28), never typed in from memory.
 */
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const JOURNAL = opt("journal", "/work/clients/journal.jsonl");
const RPC = opt("rpc", "https://sepolia.base.org");
const OUT = opt("out", "");
const LIMIT = Number(opt("limit", "0"));
const STEP = args.includes("--all") ? 1 : Number(opt("step", "10"));
const BLOCK_GAS = 120_000_000; // Base block gas limit, read back from eth_getBlockByNumber
const BLOCK_SECONDS = 2;

const entries = readFileSync(JOURNAL, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.tx);
const byTx = new Map(entries.map((e) => [e.tx, e]));
const allHashes = [...byTx.keys()];
let hashes = allHashes.filter((_, i) => i % STEP === 0);
if (LIMIT > 0) hashes = hashes.slice(0, LIMIT);
console.log(`journal: ${byTx.size} payment(s) with a transaction hash; reading ${hashes.length} (every ${STEP}th; --all reads every one)`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function batch(chunk) {
  const body = chunk.flatMap((h, i) => ([
    { jsonrpc: "2.0", id: `r${i}`, method: "eth_getTransactionReceipt", params: [h] },
    { jsonrpc: "2.0", id: `t${i}`, method: "eth_getTransactionByHash", params: [h] },
  ]));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    let res;
    try {
      res = await fetch(RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      await sleep(1000 * (attempt + 1));
      continue;
    }
    if (res.status === 429 || !res.ok) { await sleep(1500 * (attempt + 1)); continue; }
    const arr = await res.json().catch(() => null);
    // The public RPC counts every call in a batch against its 25/second limit and
    // answers the rest with per-item errors; retry the whole chunk when that happens.
    if (!Array.isArray(arr) || arr.some((x) => x.error)) { await sleep(1500 * (attempt + 1)); continue; }
    const byId = new Map(arr.map((x) => [x.id, x]));
    return chunk.map((h, i) => ({ h, r: byId.get(`r${i}`)?.result, t: byId.get(`t${i}`)?.result }));
  }
  throw new Error("batch failed after 8 attempts");
}

const rows = [];
const CHUNK = 10;
for (let i = 0; i < hashes.length; i += CHUNK) {
  const chunk = hashes.slice(i, i + CHUNK);
  const out = await batch(chunk);
  for (const { h, r, t } of out) {
    if (!r || !t) continue;
    const e = byTx.get(h);
    rows.push({
      tx: h, at: e.at, wallet: e.wallet, payee: e.payee, amount: Number(e.amount),
      block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), gasPrice: Number(r.effectiveGasPrice),
      inputBytes: (t.input.length - 2) / 2, to: t.to,
    });
  }
  await sleep(1100);
}
rows.sort((a, b) => a.at.localeCompare(b.at));

const quantile = (values, p) => {
  const a = [...values].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor((a.length - 1) * p))];
};
const gas = rows.map((r) => r.gasUsed);
const prices = rows.map((r) => r.gasPrice);
const days = (Date.parse(rows.at(-1).at) - Date.parse(rows[0].at)) / 86_400_000;
const sampled = rows.length;
const meanGas = gas.reduce((a, b) => a + b, 0) / sampled;
const meanFeeWei = rows.reduce((s, r) => s + r.gasUsed * r.gasPrice, 0) / sampled;
const totalGas = Math.round(meanGas * byTx.size);
const totalFeeWei = meanFeeWei * byTx.size;
const blocks = new Map();
for (const r of rows) {
  const b = blocks.get(r.block) ?? { n: 0, gas: 0 };
  b.n += 1;
  b.gas += r.gasUsed;
  blocks.set(r.block, b);
}
const blockList = [...blocks.values()];

let ethPrice = Number(opt("eth-price", "0"));
let priceSource = "not fetched";
if (!(ethPrice > 0)) {
  try {
    const res = await fetch("https://api.coinbase.com/v2/prices/ETH-USD/spot", { signal: AbortSignal.timeout(15_000) });
    const json = await res.json();
    ethPrice = Number(json?.data?.amount);
    priceSource = `Coinbase ETH-USD spot ${json?.data?.amount} USD, read ${new Date().toISOString()}`;
  } catch {
    ethPrice = 0;
    priceSource = "unavailable — fees below are ETH only";
  }
}
const usd = (eth) => (ethPrice > 0 ? `$${(eth * ethPrice).toFixed(6)}` : "n/a");

const report = {
  journal: JOURNAL,
  payments: rows.length,
  journalPayments: byTx.size,
  scaled: Math.abs(byTx.size / sampled - 1) > 1e-9,
  wallets: new Set(rows.map((r) => r.wallet)).size,
  window: { from: rows[0].at, to: rows.at(-1).at, days: Number(days.toFixed(2)) },
  gasUsed: { min: Math.min(...gas), median: quantile(gas, 0.5), mean: Math.round(meanGas), max: Math.max(...gas) },
  gasPriceWei: { min: Math.min(...prices), median: quantile(prices, 0.5), max: Math.max(...prices) },
  inputBytes: [...new Set(rows.map((r) => r.inputBytes))],
  blocks: { touched: blockList.length, maxPayments: Math.max(...blockList.map((b) => b.n)), maxGas: Math.max(...blockList.map((b) => b.gas)) },
  totalGas,
  blocksOf120M: Number((totalGas / BLOCK_GAS).toFixed(2)),
  secondsOfChain: Number(((totalGas / BLOCK_GAS) * BLOCK_SECONDS).toFixed(1)),
  fee: {
    perPaymentEth: meanFeeWei / 1e18,
    perPaymentUsd: ethPrice > 0 ? (meanFeeWei / 1e18) * ethPrice : null,
    totalEth: totalFeeWei / 1e18,
    totalUsd: ethPrice > 0 ? (totalFeeWei / 1e18) * ethPrice : null,
    at10kUsd: ethPrice > 0 ? ((meanFeeWei / 1e18) * 10_000) * ethPrice : null,
  },
  ethPrice: { usd: ethPrice || null, source: priceSource },
  paymentsPerDay: days >= 0.5 ? Number((byTx.size / days).toFixed(0)) : null,
  daysFor10k: days >= 0.5 ? Number((10_000 / (byTx.size / days)).toFixed(2)) : null,
  amounts: {
    medianUsdc: quantile(rows.map((r) => r.amount), 0.5),
    meanUsdc: Number((rows.reduce((s, r) => s + r.amount, 0) / rows.length).toFixed(6)),
  },
  sampleTx: rows[0].tx,
};

console.log("");
console.log(`window:      ${report.window.from} → ${report.window.to}  (${report.window.days} days)`);
console.log(`payments:    ${report.payments} sampled of ${report.journalPayments} in the journal, ${report.wallets} wallets  (${report.paymentsPerDay === null ? "window too short for a day rate" : `~${report.paymentsPerDay}/day at the journal rate`})`);
console.log(`gas:         min ${report.gasUsed.min} · median ${report.gasUsed.median} · mean ${report.gasUsed.mean} · max ${report.gasUsed.max}`);
console.log(`gas price:   min ${(report.gasPriceWei.min / 1e9).toFixed(4)} · median ${(report.gasPriceWei.median / 1e9).toFixed(4)} · max ${(report.gasPriceWei.max / 1e9).toFixed(4)} gwei`);
console.log(`calldata:    ${report.inputBytes.join(", ")} byte(s)`);
console.log(`block space: ${report.totalGas} gas = ${report.blocksOf120M} block(s) of ${BLOCK_GAS} = ${report.secondsOfChain}s of chain time`);
console.log(`packing:     ${report.blocks.touched} block(s) touched · max ${report.blocks.maxPayments} payment(s) in one · max ${report.blocks.maxGas} gas of ours in one`);
console.log(`fee:         ${report.fee.perPaymentEth.toExponential(4)} ETH per payment (${usd(report.fee.perPaymentEth)})`);
console.log(`             ${report.fee.totalEth.toFixed(9)} ETH total (${usd(report.fee.totalEth)}); 10,000 ≈ ${report.fee.at10kUsd === null ? "n/a" : "$" + report.fee.at10kUsd.toFixed(2)}`);
console.log(`eth price:   ${priceSource}`);
console.log(`amounts:     median ${report.amounts.medianUsdc} · mean ${report.amounts.meanUsdc} USDC (0.5 faucet drip = ${Math.floor(0.5 / report.amounts.medianUsdc)} payments)`);

if (OUT) {
  writeFileSync(OUT, JSON.stringify(report, null, 1) + "\n");
  console.log(`wrote ${OUT}`);
}

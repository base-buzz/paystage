#!/usr/bin/env node
/**
 * #782 — measure the multi-chain sellers on chain, beside the weekly capture.
 *
 * #691 publishes a per-chain split for the top 50 sellers but leaves 21 of them `not measured`
 * ($317,533.12, 61.5% of top-50 income) because they advertise several chains or share a payout
 * address. This script counts those sellers' advertised payout addresses directly:
 *
 *   1. **size the range first.** A 7-day `eth_getLogs` is sized against the endpoint's own
 *      "exceed maximum block range" answer. When it does not fit the free-scan budget the window
 *      shrinks to 24 hours and the artefact prints both the request and the window actually scanned.
 *   2. **scan in chunks, per chain.** `Transfer` logs filtered to `topics[2] = payTo` and the
 *      stablecoin assets the 402 advertises, on public RPC endpoints only. No key, no wallet, no write.
 *   3. **null stays null.** An address that is not in the committed source, a non-EVM chain, a chain
 *      with no public endpoint, or an endpoint that refuses stays `null` with its reason — never a
 *      zero and never another chain's number.
 *
 *   node scripts/gen-chain-split-measured.mjs            # scan + write the measured artefact
 *   node scripts/gen-chain-split-measured.mjs --check    # re-derive the committed artefact, no network
 *   node scripts/gen-chain-split-measured.mjs --days 1   # override the requested window (still sized)
 *
 * The measured block is joined to the weekly series by `scripts/gen-market-chain-split.mjs`; the
 * JSONL of record stays append-only and is not rewritten.
 *
 * Exit 0 in step · 10 the committed artefact does not re-derive · 2 an input is unreadable · 3 the scan
 * could not be sized at all (no chain was measurable).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  MEASURED_SCHEMA,
  chainCell,
  coverageOf,
  measuredProblems,
  sellerStatus,
} from "./lib/market-chain-split-measured.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SERIES_JSON = join(ROOT, "apps/console/src/lib/market-chain-split.generated.json");
const ADDRESSES_JSON = join(ROOT, "apps/console/src/lib/market-chain-split-addresses.json");
const OUT_JSON = join(ROOT, "apps/console/src/lib/market-chain-split-measured.generated.json");

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const daysFlag = args.indexOf("--days");
const requestedDays = daysFlag >= 0 ? Number(args[daysFlag + 1]) : 7;
if (!Number.isFinite(requestedDays) || requestedDays <= 0) {
  console.error("gen-chain-split-measured: --days must be a positive number");
  process.exit(2);
}

/** Chains with a public RPC and a USDC-style stablecoin. `null` means "no public endpoint configured". */
const CHAINS = {
  "eip155:8453": { name: "Base", rpc: "https://base-rpc.publicnode.com", blockSeconds: 2 },
  "eip155:42161": { name: "Arbitrum One", rpc: "https://arb1.arbitrum.io/rpc", blockSeconds: 0.25 },
  "eip155:137": { name: "Polygon PoS", rpc: "https://polygon-bor-rpc.publicnode.com", blockSeconds: 2 },
  "eip155:10": { name: "Optimism", rpc: "https://mainnet.optimism.io", blockSeconds: 2 },
  "eip155:196": { name: "X Layer", rpc: "https://rpc.xlayer.tech", blockSeconds: 2 },
  "eip155:4663": { name: "Robinhood Chain", rpc: "https://rpc.robinhood.com", blockSeconds: 2 },
  "eip155:56": { name: "BNB Smart Chain", rpc: "https://bsc-dataseed.binance.org", blockSeconds: 3 },
};
const NON_EVM_REASON = {
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "not measured — non-EVM chain, no eth_getLogs endpoint",
  "lnbtc:000000000019d6689c085ae165831e93": "not measured — no public counter for Lightning payments to a node",
  "stellar:pubnet": "not measured — non-EVM chain, no eth_getLogs endpoint",
  "xrpl:0": "not measured — non-EVM chain, no eth_getLogs endpoint",
};

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** How many blocks one chain may cover in this run before the window is shrunk to 24 hours. */
const FREE_SCAN_BUDGET_BLOCKS = 150_000;
/** A day is scanned in chunks; past this many calls the window itself shrinks. */
const MAX_CHUNKS_PER_CHAIN = 60;
const MAX_CHUNK_ATTEMPTS = 3;
const HEADERS = { "content-type": "application/json" };
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label) => {
  if (!existsSync(path)) fail(2, `${label} is missing at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return fail(2, `${label} is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
};

async function rpc(url, method, params, labels = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_CHUNK_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (body.error) {
        const error = new Error(body.error.message ?? JSON.stringify(body.error));
        error.code = body.error.code;
        throw error;
      }
      return body.result;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_CHUNK_ATTEMPTS) await sleep(attempt * 1_200);
    }
  }
  const error = new Error(`${method} refused by ${labels.chain ?? "RPC"}: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  error.cause = lastError;
  throw error;
}

const hex = (value) => `0x${value.toString(16)}`;

/** Block time from two blocks 1,000 apart; the fallback is only used when the endpoint cannot answer. */
async function measureBlockSeconds(chain, config) {
  try {
    const latest = Number.parseInt(await rpc(config.rpc, "eth_blockNumber", [], { chain }), 16);
    const [a, b] = await Promise.all([
      rpc(config.rpc, "eth_getBlockByNumber", [hex(latest - 1_000), false], { chain }),
      rpc(config.rpc, "eth_getBlockByNumber", [hex(latest), false], { chain }),
    ]);
    const seconds = (Number.parseInt(b.timestamp, 16) - Number.parseInt(a.timestamp, 16)) / 1_000;
    if (Number.isFinite(seconds) && seconds > 0) return { latest, blockSeconds: seconds };
    return { latest, blockSeconds: config.blockSeconds };
  } catch {
    const latest = Number.parseInt(await rpc(config.rpc, "eth_blockNumber", [], { chain }), 16);
    return { latest, blockSeconds: config.blockSeconds };
  }
}

/**
 * Size the range before scanning. The endpoint's own error names its maximum block range; a 7-day span
 * that exceeds it (or the run's free-scan budget) is shrunk to 24 hours, and the artefact prints both.
 */
async function sizeChain(chain) {
  const config = CHAINS[chain];
  if (!config || !config.rpc) return null;
  const { latest, blockSeconds } = await measureBlockSeconds(chain, config);
  const blocksRequested = Math.ceil((requestedDays * 86_400) / blockSeconds);
  let maxRangeBlocks = null;
  let probe = "not probed";
  try {
    await rpc(
      config.rpc,
      "eth_getLogs",
      [
        {
          fromBlock: hex(Math.max(1, latest - blocksRequested)),
          toBlock: hex(latest),
          address: ["0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
          topics: [TRANSFER_TOPIC, null, `0x${"0".repeat(64)}`],
        },
      ],
      { chain },
    );
    maxRangeBlocks = blocksRequested;
    probe = "accepted a full requested range";
  } catch (error) {
    const match = /maximum block range:\s*(\d+)/i.exec(error instanceof Error ? error.message : "");
    if (match) {
      maxRangeBlocks = Number(match[1]);
      probe = `endpoint said maximum block range ${maxRangeBlocks}`;
    } else {
      return {
        chain,
        chainName: config.name,
        rpc: config.rpc,
        blockSeconds,
        blocksRequested,
        maxRangeBlocks: null,
        chosenBlocks: null,
        chosenWindowSeconds: null,
        chunks: 0,
        reason: `not measured — RPC refused ${config.name}`,
      };
    }
  }
  const weekBlocks = Math.ceil((requestedDays * 86_400) / blockSeconds);
  const dayBlocks = Math.ceil(86_400 / blockSeconds);
  const weekChunks = Math.ceil(weekBlocks / maxRangeBlocks);
  const dayChunks = Math.ceil(dayBlocks / maxRangeBlocks);
  const fitsWeek = weekChunks <= MAX_CHUNKS_PER_CHAIN && weekBlocks <= FREE_SCAN_BUDGET_BLOCKS;
  const fitsDay = dayChunks <= MAX_CHUNKS_PER_CHAIN;
  const chosenWindowSeconds = fitsWeek ? requestedDays * 86_400 : fitsDay ? 86_400 : Math.max(3_600, Math.floor(MAX_CHUNKS_PER_CHAIN * maxRangeBlocks * blockSeconds));
  const chosenBlocks = Math.max(1, Math.min(latest - 1, Math.ceil(chosenWindowSeconds / blockSeconds)));
  return {
    chain,
    chainName: config.name,
    rpc: config.rpc,
    blockSeconds,
    blocksRequested: weekBlocks,
    maxRangeBlocks,
    probe,
    requestedWindow: `${requestedDays} day${requestedDays === 1 ? "" : "s"}`,
    chosenWindowSeconds,
    chosenBlocks,
    chunks: Math.ceil(chosenBlocks / maxRangeBlocks),
    reason: fitsWeek
      ? null
      : `a ${requestedDays}-day scan needs ${weekBlocks.toLocaleString("en-US")} blocks and ${weekChunks.toLocaleString("en-US")} chunk(s) at the endpoint cap of ${maxRangeBlocks.toLocaleString("en-US")}; the scan window is ${Math.round(chosenWindowSeconds / 3_600)} h in ${Math.ceil(chosenBlocks / maxRangeBlocks)} chunk(s)`,
  };
}

/** Scan one (chain, address, assets) over the sized window, chunked. Any failed chunk makes the chain null. */
async function scanAddress({ chain, address, assets, sizing, latestBlock }) {
  const config = CHAINS[chain];
  const toBlock = latestBlock;
  const fromBlock = Math.max(1, toBlock - sizing.chosenBlocks + 1);
  const topicAddress = `0x${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
  const valuesAtomic = [];
  let failedChunks = 0;
  for (let start = fromBlock; start <= toBlock; start += sizing.maxRangeBlocks) {
    const end = Math.min(toBlock, start + sizing.maxRangeBlocks - 1);
    try {
      const logs = await rpc(
        config.rpc,
        "eth_getLogs",
        [{ fromBlock: hex(start), toBlock: hex(end), address: assets, topics: [TRANSFER_TOPIC, null, topicAddress] }],
        { chain },
      );
      for (const log of logs) {
        if (typeof log?.data !== "string" || !/^0x[0-9a-fA-F]+$/.test(log.data)) continue;
        valuesAtomic.push(BigInt(log.data).toString());
      }
    } catch {
      failedChunks += 1;
    }
    await sleep(120);
  }
  if (failedChunks > 0) {
    return {
      status: "not measured",
      reason: `not measured — RPC refused ${config.name} (${failedChunks} chunk${failedChunks === 1 ? "" : "s"} failed)`,
      failedChunks,
    };
  }
  return { status: "measured", valuesAtomic, failedChunks: 0 };
}

function sellerRow(seller, addressEntry, sizingByChain, latestByChain) {
  const advertised = Array.isArray(seller.networks) ? seller.networks : [];
  const perChain = [];
  for (const chain of advertised) {
    const config = CHAINS[chain];
    const addressForChain = addressEntry?.chains.find((entry) => entry.chain === chain) ?? null;
    if (!config || !config.rpc) {
      perChain.push(chainCell({ chain, chainName: config?.name ?? chain, reason: NON_EVM_REASON[chain] ?? `not measured — no public RPC endpoint configured for ${config?.name ?? chain}` }));
      continue;
    }
    if (!addressForChain) {
      perChain.push(chainCell({ chain, chainName: config.name, reason: "not measured — no payout address in committed source" }));
      continue;
    }
    const sizing = sizingByChain.get(chain);
    if (!sizing || !sizing.chosenBlocks) {
      perChain.push(chainCell({ chain, chainName: config.name, address: addressForChain.address, asset: addressForChain.asset, reason: sizing?.reason ?? `not measured — RPC refused ${config.name}` }));
      continue;
    }
    perChain.push({ pending: true, chain, chainName: config.name, address: addressForChain.address, asset: addressForChain.asset, sizing, latest: latestByChain.get(chain) });
  }
  return { advertised, perChain };
}

if (CHECK) {
  const block = readJson(OUT_JSON, "the committed measured artefact");
  const problems = measuredProblems(block);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`gen-chain-split-measured: ${problem}`);
    process.exit(10);
  }
  console.log(
    `gen-chain-split-measured: ${block.coverage.measuredSellers + block.coverage.notMeasuredSellers} sellers re-derived, ${block.coverage.measuredSellers} measured, ${block.coverage.notMeasuredSellers} still null — window ${block.window.label}`,
  );
  process.exit(0);
}

const series = readJson(SERIES_JSON, "the committed weekly series");
const latestWeek = series.latest;
if (!latestWeek || !Array.isArray(latestWeek.sellers)) fail(2, "the weekly series has no latest week");
const addresses = readJson(ADDRESSES_JSON, "the committed payout-address map");
const addressByHost = new Map(addresses.sellers.map((entry) => [entry.host, entry]));

const candidates = latestWeek.sellers.filter((seller) => seller.status !== "counted");
if (candidates.length === 0) fail(2, "the latest week has no not-measured seller to scan");

/** Only size chains that at least one candidate seller advertises and for which an address exists. */
const neededChains = new Set();
for (const seller of candidates) {
  const entry = addressByHost.get(seller.host);
  for (const chain of seller.networks ?? []) {
    if (CHAINS[chain]?.rpc && entry?.chains.some((row) => row.chain === chain)) neededChains.add(chain);
  }
}

console.log("gen-chain-split-measured: sizing ranges before scanning");
const sizingByChain = new Map();
const latestByChain = new Map();
for (const chain of neededChains) {
  try {
    const sizing = await sizeChain(chain);
    if (!sizing) continue;
    sizingByChain.set(chain, sizing);
    if (sizing.chosenBlocks) {
      const { latest } = await measureBlockSeconds(chain, CHAINS[chain]);
      latestByChain.set(chain, latest);
    }
    console.log(
      `  ${sizing.chainName}: requested ${sizing.requestedWindow ?? `${requestedDays} days`} (${sizing.blocksRequested?.toLocaleString("en-US")} blocks); ` +
        (sizing.chosenBlocks
          ? `window ${Math.round(sizing.chosenWindowSeconds / 3_600)} h, ${sizing.chosenBlocks.toLocaleString("en-US")} blocks, ${sizing.chunks} chunk(s)`
          : sizing.reason),
    );
  } catch (error) {
    console.log(`  ${CHAINS[chain]?.name ?? chain}: RPC refused — ${error instanceof Error ? error.message : String(error)}`);
  }
}

const rows = [];
for (const seller of candidates) {
  const addressEntry = addressByHost.get(seller.host);
  const prepared = sellerRow(seller, addressEntry, sizingByChain, latestByChain);
  const perChain = [];
  for (const cell of prepared.perChain) {
    if (!cell.pending) {
      perChain.push(cell);
      continue;
    }
    const assets = [...new Set(addressEntry.chains.filter((entry) => entry.chain === cell.chain).map((entry) => entry.asset))];
    let result;
    try {
      result = await scanAddress({ chain: cell.chain, address: cell.address, assets, sizing: cell.sizing, latestBlock: cell.latest });
    } catch (error) {
      result = { status: "not measured", reason: `not measured — RPC refused ${cell.chainName}` };
    }
    perChain.push(
      result.status === "measured"
        ? chainCell({ chain: cell.chain, chainName: cell.chainName, address: cell.address, asset: assets.join(","), valuesAtomic: result.valuesAtomic })
        : chainCell({ chain: cell.chain, chainName: cell.chainName, address: cell.address, asset: assets.join(","), reason: result.reason }),
    );
    console.log(`  ${seller.host} ${cell.chainName}: ${result.status === "measured" ? `${result.valuesAtomic.length} transfers` : result.reason}`);
  }
  rows.push({
    host: seller.host,
    aliasHosts: seller.aliasHosts ?? [seller.host],
    income7dUsd: seller.income7dUsd,
    status: sellerStatus(perChain),
    perChain,
  });
}

const windowSeconds = Math.min(...[...sizingByChain.values()].filter((entry) => entry.chosenWindowSeconds).map((entry) => entry.chosenWindowSeconds));
if (!Number.isFinite(windowSeconds)) fail(3, "gen-chain-split-measured: no chain could be sized; nothing was measurable");

const now = new Date();
const block = {
  schema: MEASURED_SCHEMA,
  generatedAt: now.toISOString(),
  capture: { at: latestWeek.capture.used.at, sha256: latestWeek.capture.used.sha256, file: latestWeek.capture.used.file },
  method: {
    source: "public RPC eth_getLogs, Transfer topic filtered to topics[2] = advertised payTo, stablecoin assets from the 402 accepts[]",
    value: "sum of the Transfer log amounts, 6-decimal USDC-style stablecoins; address inflow, not x402 revenue",
    addressSource: "apps/console/src/lib/market-chain-split-addresses.json (402 probes dated 2026-12-01 and 2026-12-02)",
    chains: Object.fromEntries([...neededChains].map((chain) => [chain, { name: CHAINS[chain].name, rpc: CHAINS[chain].rpc }])),
  },
  requestedWindow: { label: `${requestedDays} day${requestedDays === 1 ? "" : "s"}`, seconds: requestedDays * 86_400 },
  window: {
    label: windowSeconds === 86_400 ? "24 hours" : `${Math.round(windowSeconds / 3_600)} hours`,
    seconds: windowSeconds,
    fromIso: new Date(now.getTime() - windowSeconds * 1_000).toISOString(),
    toIso: now.toISOString(),
    note: "A 7-day eth_getLogs exceeds the free endpoints' block-range cap, so the window was shrunk before scanning. The sample size is the transfer count on each row; it is not a week.",
  },
  sizing: [...sizingByChain.values()],
  sample: {
    measuredSellers: rows.filter((row) => row.status === "measured").length,
    chains: coverageOf(rows).measuredChains.length,
    transfers24h: rows.reduce((sum, row) => sum + row.perChain.reduce((inner, cell) => inner + (cell.transfers24h ?? 0), 0), 0),
    byChain: Object.fromEntries(
      coverageOf(rows).measuredChains.map((chain) => [
        chain,
        rows.reduce((sum, row) => sum + (row.perChain.find((cell) => cell.chain === chain)?.transfers24h ?? 0), 0),
      ]),
    ),
  },
  coverage: coverageOf(rows),
  sellers: rows,
  notMeasured: rows.filter((row) => row.status !== "measured").map((row) => ({
    host: row.host,
    reason: [...new Set(row.perChain.map((cell) => cell.reason).filter(Boolean))].join("; "),
  })),
};
block.window.fromIso = new Date(now.getTime() - windowSeconds * 1_000).toISOString();

const problems = measuredProblems(block);
if (problems.length > 0) {
  for (const problem of problems) console.error(`gen-chain-split-measured: ${problem}`);
  process.exit(10);
}
writeFileSync(OUT_JSON, `${JSON.stringify(block, null, 2)}\n`);
console.log(
  `gen-chain-split-measured: ${block.coverage.measuredSellers} of ${block.coverage.candidateSellers} sellers measured (${block.coverage.notMeasuredSellers} still null), ` +
    `window ${block.window.label}, ${block.coverage.measuredChains.length} chain(s) with a number`,
);

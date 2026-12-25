#!/usr/bin/env node
/**
 * #720 — measure per-payer concentration for the top apps, on chain.
 *
 * R73 measured ax1's payout address over six hours: 285 distinct wallets, a 9.1% top payer and a
 * 47.4% top-ten share. That is the health figure for the count market, and it cannot come from the
 * observatory capture: the capture carries a payer *count* per seller, never the distribution. This
 * script counts the `Transfer` logs to each top app's committed payout address and records **how many
 * transfers each payer made**, so the shares re-derive from the committed bytes instead of from a
 * typed percentage.
 *
 * The rules:
 *
 *   1. **The sample is labelled.** The window (default 6 hours), the chains scanned, the chains not
 *      scanned and the apps with no committed payout address are all written into the artefact. A
 *      chain or app the scan could not measure is `not measured` with its reason — never a zero.
 *   2. **A payout address is the unit.** Two hostnames that share one address are one payee; the
 *      artefact keeps both hosts on the address and the page counts the address once. The seller-row
 *      sum is also recorded, so the double-counted figure and the difference are stated, not hidden.
 *   3. **No typed number.** `payers` is the evidence: a payer address mapped to its transfer count and
 *      atomic value. Distinct payers, the top payer share and the top-ten share are divisions of that
 *      map, in `scripts/lib/market-payer-concentration.mjs`, and re-derived by `--check`.
 *
 *   node scripts/gen-market-payer-concentration.mjs             # scan + write the artefact
 *   node scripts/gen-market-payer-concentration.mjs --check     # re-derive the artefact, no network
 *   node scripts/gen-market-payer-concentration.mjs --hours 1   # override the sample window
 *   node scripts/gen-market-payer-concentration.mjs --top 10    # override the ranked app count
 *
 * Exit 0 in step · 10 the committed artefact does not re-derive · 2 an input is unreadable ·
 * 3 no chain could be sized (nothing was measurable).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PAYER_SCHEMA,
  concentrationOf,
  payerProblems,
  payerWindows,
} from "./lib/market-payer-concentration.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SERIES_JSON = join(ROOT, "apps/console/src/lib/market-chain-split.generated.json");
const ADDRESSES_JSON = join(ROOT, "apps/console/src/lib/market-chain-split-addresses.json");
const OUT_JSON = join(ROOT, "apps/console/src/lib/market-payer-concentration.generated.json");

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const hoursFlag = args.indexOf("--hours");
const requestedHours = hoursFlag >= 0 ? Number(args[hoursFlag + 1]) : 6;
const topFlag = args.indexOf("--top");
const topN = topFlag >= 0 ? Number(args[topFlag + 1]) : 10;
if (!Number.isFinite(requestedHours) || requestedHours <= 0) {
  console.error("gen-market-payer-concentration: --hours must be a positive number");
  process.exit(2);
}
if (!Number.isInteger(topN) || topN <= 0) {
  console.error("gen-market-payer-concentration: --top must be a positive integer");
  process.exit(2);
}

/**
 * Chains with a public RPC and a stablecoin payout asset. `null` means "no public endpoint configured".
 *
 * A `kind: "solana"` chain is read over `getSignaturesForAddress` + `getTransaction` rather than
 * `eth_getLogs`: Solana has no Transfer-log topic, so the payer comes from the parsed SPL token
 * transfer instruction whose destination token account is owned by the payee.
 */
const CHAINS = {
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": { kind: "solana", name: "Solana", rpc: "https://api.mainnet-beta.solana.com" },
  "eip155:8453": { name: "Base", rpc: "https://base-rpc.publicnode.com", blockSeconds: 0.2 },
  "eip155:42161": { name: "Arbitrum One", rpc: "https://arb1.arbitrum.io/rpc", blockSeconds: 0.25 },
  "eip155:137": { name: "Polygon PoS", rpc: "https://polygon-bor-rpc.publicnode.com", blockSeconds: 1.5 },
  "eip155:10": { name: "Optimism", rpc: "https://mainnet.optimism.io", blockSeconds: 2 },
  "eip155:196": { name: "X Layer", rpc: "https://rpc.xlayer.tech", blockSeconds: 2 },
  "eip155:4663": { name: "Robinhood Chain", rpc: "https://rpc.robinhood.com", blockSeconds: 2 },
};
const NON_EVM_REASON = {
  "lnbtc:000000000019d6689c085ae165831e93": "not measured — no public counter for Lightning payments to a node",
  "stellar:pubnet": "not measured — non-EVM chain, no eth_getLogs endpoint",
  "xrpl:0": "not measured — non-EVM chain, no eth_getLogs endpoint",
};

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const MAX_CHUNKS_PER_CHAIN = 80;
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
        signal: AbortSignal.timeout(30_000),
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

/** Block time from two blocks 1,000 apart, so a six-hour window is computed in blocks, not assumed. */
async function measureBlockSeconds(chain, config) {
  const latest = Number.parseInt(await rpc(config.rpc, "eth_blockNumber", [], { chain }), 16);
  try {
    const [a, b] = await Promise.all([
      rpc(config.rpc, "eth_getBlockByNumber", [hex(latest - 1_000), false], { chain }),
      rpc(config.rpc, "eth_getBlockByNumber", [hex(latest), false], { chain }),
    ]);
    const seconds = (Number.parseInt(b.timestamp, 16) - Number.parseInt(a.timestamp, 16)) / 1_000;
    if (Number.isFinite(seconds) && seconds > 0) return { latest, blockSeconds: seconds };
  } catch {
    // The configured fallback is only used when the endpoint cannot answer the two-block probe.
  }
  return { latest, blockSeconds: config.blockSeconds };
}

/** Size one chain: probe its own range cap, then choose the fewest chunks that cover the window. */
async function sizeChain(chain) {
  const config = CHAINS[chain];
  if (!config || !config.rpc) return null;
  const { latest, blockSeconds } = await measureBlockSeconds(chain, config);
  const blocksRequested = Math.ceil((requestedHours * 3_600) / blockSeconds);
  let maxRangeBlocks = blocksRequested;
  let probe = "accepted the full requested range";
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
  } catch (error) {
    const match = /maximum block range:\s*(\d+)/i.exec(error instanceof Error ? error.message : "");
    if (!match) {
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
    maxRangeBlocks = Number(match[1]);
    probe = `endpoint said maximum block range ${maxRangeBlocks}`;
  }
  // A 50k-block chunk of a busy payee can carry tens of thousands of logs and time out the public
  // endpoint. Cap the chunk so a heavy app is scanned in more, smaller calls rather than lost.
  maxRangeBlocks = Math.min(maxRangeBlocks, 10_000);
  const chunks = Math.ceil(blocksRequested / maxRangeBlocks);
  if (chunks > MAX_CHUNKS_PER_CHAIN) {
    return {
      chain,
      chainName: config.name,
      rpc: config.rpc,
      blockSeconds,
      blocksRequested,
      maxRangeBlocks,
      chosenBlocks: null,
      chosenWindowSeconds: null,
      chunks,
      reason: `not measured — ${chunks} chunks exceeds the ${MAX_CHUNKS_PER_CHAIN}-chunk limit`,
    };
  }
  return {
    chain,
    chainName: config.name,
    rpc: config.rpc,
    blockSeconds,
    blocksRequested,
    maxRangeBlocks,
    chosenBlocks: Math.min(latest - 1, blocksRequested),
    chosenWindowSeconds: requestedHours * 3_600,
    chunks,
    reason: null,
  };
}

/**
 * Scan one (chain, address, assets) over the sized window. Every payer is the `from` topic of a
 * `Transfer`; the raw transfer count and atomic value per payer are the evidence for the shares.
 */
async function scanPayers({ chain, chainName, address, assets, sizing, latestBlock }) {
  const config = CHAINS[chain];
  const toBlock = latestBlock;
  const fromBlock = Math.max(1, toBlock - sizing.chosenBlocks + 1);
  const topicAddress = `0x${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
  const payers = new Map();
  let transfers = 0;
  let valueAtomic = 0n;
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
        const from = Array.isArray(log?.topics) ? log.topics[1] : null;
        if (typeof from !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(from)) continue;
        const payer = `0x${from.slice(26).toLowerCase()}`;
        const atomic = typeof log.data === "string" && /^0x[0-9a-fA-F]+$/.test(log.data) ? BigInt(log.data) : 0n;
        const row = payers.get(payer) ?? { transfers: 0, valueAtomic: 0n };
        row.transfers += 1;
        row.valueAtomic += atomic;
        payers.set(payer, row);
        transfers += 1;
        valueAtomic += atomic;
      }
    } catch {
      failedChunks += 1;
    }
    await sleep(120);
  }
  if (failedChunks > 0) {
    return {
      status: "not measured",
      reason: `not measured — RPC refused ${chainName} (${failedChunks} chunk${failedChunks === 1 ? "" : "s"} failed)`,
      failedChunks,
    };
  }
  return {
    status: "measured",
    failedChunks: 0,
    perChain: {
      chain,
      chainName,
      address,
      asset: assets.join(","),
      status: "measured",
      transfers6h: transfers,
      valueAtomic: valueAtomic.toString(),
      valueUsd: Number(valueAtomic) / 10 ** 6,
      reason: null,
    },
    payers,
  };
}

/**
 * Scan one Solana payee over the same window as the EVM sample. The payer is the owner of the SPL
 * token account a transfer instruction debits, resolved from the transaction's pre-token balances;
 * a transfer whose source owner cannot be resolved is counted as `unattributed`, never dropped
 * silently and never assigned to a guessed wallet.
 */
async function scanSolanaPayers({ chain, chainName, address, assets, windowFromIso, windowToIso }) {
  const config = CHAINS[chain];
  const fromSeconds = Math.floor(Date.parse(windowFromIso) / 1_000);
  const toSeconds = Math.floor(Date.parse(windowToIso) / 1_000);
  if (!Number.isFinite(fromSeconds) || !Number.isFinite(toSeconds) || toSeconds <= fromSeconds) {
    return { status: "not measured", reason: `not measured — ${chainName} sample window is not a time range` };
  }
  const mints = new Set(assets.filter(Boolean));

  let before;
  const signatures = [];
  for (let page = 0; page < 50; page += 1) {
    const params = before ? [{ limit: 1000, before }] : [{ limit: 1000 }];
    const rows = await rpc(config.rpc, "getSignaturesForAddress", [address, ...params], { chain });
    if (!Array.isArray(rows) || rows.length === 0) break;
    let pastWindow = false;
    for (const row of rows) {
      if (typeof row.blockTime !== "number") continue;
      if (row.blockTime > toSeconds) continue;
      if (row.blockTime < fromSeconds) {
        pastWindow = true;
        break;
      }
      signatures.push(row);
    }
    before = rows[rows.length - 1].signature;
    if (pastWindow) break;
  }

  const payers = new Map();
  let transfers = 0;
  let valueAtomic = 0n;
  let unattributed = 0;
  let failed = 0;
  for (const signature of signatures) {
    if (signature.err) continue;
    let tx;
    try {
      tx = await rpc(config.rpc, "getTransaction", [signature.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }], { chain });
    } catch {
      failed += 1;
      continue;
    }
    if (!tx) continue;
    const pre = new Map((tx.meta?.preTokenBalances ?? []).filter((b) => b.mint && (mints.size === 0 || mints.has(b.mint))).map((b) => [b.accountIndex, b]));
    const keys = (tx.transaction?.message?.accountKeys ?? []).map((k) => k.pubkey);
    const ownerOf = (account) => {
      const index = keys.indexOf(account);
      return index >= 0 ? (pre.get(index)?.owner ?? null) : null;
    };
    const instructions = [
      ...(tx.transaction?.message?.instructions ?? []),
      ...((tx.meta?.innerInstructions ?? []).flatMap((group) => group.instructions)),
    ];
    for (const instruction of instructions) {
      if (instruction.program !== "spl-token" || instruction.parsed?.type !== "transfer") continue;
      const info = instruction.parsed.info ?? {};
      if (ownerOf(info.destination) !== address) continue;
      const payer = ownerOf(info.source) ?? info.authority ?? null;
      const amount = /^\d+$/.test(String(info.amount)) ? BigInt(info.amount) : 0n;
      transfers += 1;
      valueAtomic += amount;
      if (!payer) {
        unattributed += 1;
        continue;
      }
      const row = payers.get(payer) ?? { transfers: 0, valueAtomic: 0n };
      row.transfers += 1;
      row.valueAtomic += amount;
      payers.set(payer, row);
    }
  }
  if (failed > 0) {
    return { status: "not measured", reason: `not measured — RPC refused ${chainName} (${failed} transaction${failed === 1 ? "" : "s"} failed)` };
  }
  return {
    status: "measured",
    unattributed,
    perChain: {
      chain,
      chainName,
      address,
      asset: [...mints].join(","),
      status: "measured",
      transfers6h: transfers,
      valueAtomic: valueAtomic.toString(),
      valueUsd: Number(valueAtomic) / 10 ** 6,
      reason: null,
    },
    payers,
  };
}

/** Merge a payer map from one chain into an app's map, keyed by address across chains. */
function mergePayers(target, source) {
  for (const [address, row] of source) {
    const existing = target.get(address) ?? { transfers: 0, valueAtomic: 0n };
    existing.transfers += row.transfers;
    existing.valueAtomic += row.valueAtomic;
    target.set(address, existing);
  }
}

if (CHECK) {
  const block = readJson(OUT_JSON, "the committed payer-concentration artefact");
  const problems = payerProblems(block);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`gen-market-payer-concentration: ${problem}`);
    process.exit(10);
  }
  const measured = block.apps.filter((app) => app.status === "measured");
  console.log(
    `gen-market-payer-concentration: ${measured.length} of ${block.apps.length} apps re-derived, ` +
      `${block.sample.distinctPayers.toLocaleString("en-US")} distinct payers over ${block.window.label} — ` +
      `${block.sample.measuredChains.length} chains measured, ${block.sample.notMeasuredChains.length} not measured`,
  );
  process.exit(0);
}

const series = readJson(SERIES_JSON, "the committed weekly series");
const latestWeek = series.latest;
if (!latestWeek || !Array.isArray(latestWeek.sellers)) fail(2, "the weekly series has no latest week");
const addresses = readJson(ADDRESSES_JSON, "the committed payout-address map");
const addressByHost = new Map(addresses.sellers.map((entry) => [entry.host, entry]));

const candidates = latestWeek.sellers
  .slice()
  .sort((a, b) => b.income7dUsd - a.income7dUsd)
  .slice(0, topN);

/** Only size chains that at least one candidate advertises and for which a committed address exists. */
const neededChains = new Set();
for (const seller of candidates) {
  const entry = addressByHost.get(seller.host);
  for (const chain of seller.networks ?? []) {
    if (CHAINS[chain]?.rpc && entry?.chains.some((row) => row.chain === chain && row.address)) neededChains.add(chain);
  }
}

console.log(`gen-market-payer-concentration: sizing ${neededChains.size} chain(s) for the top ${candidates.length} apps`);
const sizingByChain = new Map();
const latestByChain = new Map();
for (const chain of neededChains) {
  // A Solana chain has no block range to size: it is scanned by signature time over the same window.
  if (CHAINS[chain]?.kind === "solana") continue;
  try {
    const sizing = await sizeChain(chain);
    if (!sizing) continue;
    sizingByChain.set(chain, sizing);
    if (sizing.chosenBlocks) {
      const { latest } = await measureBlockSeconds(chain, CHAINS[chain]);
      latestByChain.set(chain, latest);
    }
    console.log(`  ${sizing.chainName}: ${sizing.chosenBlocks ? `${Math.round(sizing.chosenWindowSeconds / 3_600)} h, ${sizing.chosenBlocks.toLocaleString("en-US")} blocks, ${sizing.chunks} chunk(s)` : sizing.reason}`);
  } catch (error) {
    console.log(`  ${CHAINS[chain]?.name ?? chain}: RPC refused — ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * The window, fixed before the app loop so every chain (and Solana, which has no block sizing) is
 * scanned over the same range. It is the shortest chain window the EVM sizing actually covered, so
 * the label cannot overstate it; with no sized EVM chain there is nothing to measure.
 */
const evmWindowSeconds = Math.min(
  ...[...sizingByChain.values()].filter((entry) => entry.chosenWindowSeconds).map((entry) => entry.chosenWindowSeconds),
);
const windowNow = new Date();
const windowBlock = Number.isFinite(evmWindowSeconds) ? payerWindows(evmWindowSeconds, windowNow) : null;

/** Scan each unique (chain, address, assets) once; two hosts on one address reuse the same evidence. */
const scanCache = new Map();
const apps = [];
for (const seller of candidates) {
  const entry = addressByHost.get(seller.host);
  const perChain = [];
  const payers = new Map();
  if (!entry) {
    apps.push({
      rank: apps.length + 1,
      host: seller.host,
      name: seller.name ?? null,
      aliasHosts: seller.aliasHosts ?? [seller.host],
      income7dUsd: seller.income7dUsd,
      payoutAddress: null,
      status: "not measured",
      reason: "not measured — no payout address in committed source",
      perChain: [],
      payers6h: null,
      ...concentrationOf(null),
    });
    continue;
  }
  for (const chain of seller.networks ?? []) {
    const config = CHAINS[chain];
    const addressForChain = entry.chains.find((row) => row.chain === chain) ?? null;
    if (!config || !config.rpc) {
      perChain.push({
        chain,
        chainName: config?.name ?? chain,
        address: addressForChain?.address ?? null,
        asset: addressForChain?.asset ?? null,
        status: "not measured",
        transfers6h: null,
        valueAtomic: null,
        valueUsd: null,
        reason: NON_EVM_REASON[chain] ?? `not measured — no public RPC endpoint configured for ${config?.name ?? chain}`,
      });
      continue;
    }
    if (!addressForChain) {
      perChain.push({
        chain,
        chainName: config.name,
        address: null,
        asset: null,
        status: "not measured",
        transfers6h: null,
        valueAtomic: null,
        valueUsd: null,
        reason: "not measured — no payout address in committed source",
      });
      continue;
    }
    if (config.kind === "solana") {
      const assets = [...new Set(entry.chains.filter((row) => row.chain === chain).map((row) => row.asset))];
      const key = `${chain}|${addressForChain.address}|${assets.join(",")}`;
      let result = scanCache.get(key);
      if (!result) {
        if (!windowBlock) {
          result = { status: "not measured", reason: `not measured — no window: no EVM chain could be sized` };
        } else {
          try {
            result = await scanSolanaPayers({
              chain,
              chainName: config.name,
              address: addressForChain.address,
              assets,
              windowFromIso: windowBlock.fromIso,
              windowToIso: windowBlock.toIso,
            });
          } catch (error) {
            result = { status: "not measured", reason: `not measured — RPC refused ${config.name} (${error instanceof Error ? error.message : String(error)})` };
          }
        }
        scanCache.set(key, result);
      }
      if (result.status === "measured") {
        perChain.push(result.perChain);
        mergePayers(payers, result.payers);
      } else {
        perChain.push({
          chain,
          chainName: config.name,
          address: addressForChain.address,
          asset: assets.join(","),
          status: "not measured",
          transfers6h: null,
          valueAtomic: null,
          valueUsd: null,
          reason: result.reason,
        });
      }
      console.log(`  ${seller.host} ${config.name}: ${result.status === "measured" ? `${result.perChain.transfers6h} transfers, ${result.payers.size} payers${result.unattributed ? `, ${result.unattributed} unattributed` : ""}` : result.reason}`);
      continue;
    }
    const sizing = sizingByChain.get(chain);
    if (!sizing || !sizing.chosenBlocks) {
      perChain.push({
        chain,
        chainName: config.name,
        address: addressForChain.address,
        asset: addressForChain.asset,
        status: "not measured",
        transfers6h: null,
        valueAtomic: null,
        valueUsd: null,
        reason: sizing?.reason ?? `not measured — RPC refused ${config.name}`,
      });
      continue;
    }
    const assets = [...new Set(entry.chains.filter((row) => row.chain === chain).map((row) => row.asset))];
    const key = `${chain}|${addressForChain.address.toLowerCase()}|${assets.join(",")}`;
    let result = scanCache.get(key);
    if (!result) {
      result = await scanPayers({
        chain,
        chainName: config.name,
        address: addressForChain.address,
        assets,
        sizing,
        latestBlock: latestByChain.get(chain),
      });
      scanCache.set(key, result);
    }
    if (result.status === "measured") {
      perChain.push(result.perChain);
      mergePayers(payers, result.payers);
    } else {
      perChain.push({
        chain,
        chainName: config.name,
        address: addressForChain.address,
        asset: assets.join(","),
        status: "not measured",
        transfers6h: null,
        valueAtomic: null,
        valueUsd: null,
        reason: result.reason,
      });
    }
    console.log(`  ${seller.host} ${config.name}: ${result.status === "measured" ? `${result.perChain.transfers6h} transfers, ${result.payers.size} payers` : result.reason}`);
  }
  const measuredCells = perChain.filter((cell) => cell.status === "measured");
  const payerRecord = {};
  for (const [address, row] of [...payers.entries()].sort((a, b) => b[1].transfers - a[1].transfers || a[0].localeCompare(b[0]))) {
    payerRecord[address] = { transfers6h: row.transfers, valueAtomic: row.valueAtomic.toString() };
  }
  apps.push({
    rank: apps.length + 1,
    host: seller.host,
    name: seller.name ?? null,
    aliasHosts: seller.aliasHosts ?? [seller.host],
    income7dUsd: seller.income7dUsd,
    payoutAddress: entry.chains.find((row) => row.address)?.address ?? null,
    status: measuredCells.length > 0 ? "measured" : "not measured",
    reason: measuredCells.length > 0 ? null : perChain.map((cell) => cell.reason).filter(Boolean).join("; ") || "not measured — no chain was scanned",
    perChain,
    payers6h: measuredCells.length > 0 ? payerRecord : null,
    ...(measuredCells.length > 0 ? concentrationOf(payerRecord) : concentrationOf(null)),
  });
}

if (!windowBlock) fail(3, "gen-market-payer-concentration: no chain could be sized; nothing was measurable");
const windowSeconds = windowBlock.seconds;

const measuredApps = apps.filter((app) => app.status === "measured");
const measuredChains = [...new Set(measuredApps.flatMap((app) => app.perChain.filter((cell) => cell.status === "measured").map((cell) => cell.chain)))].sort();
// A chain measured for one app and refused for another is measured, not "not measured": the refusal
// is already carried per app and per chain cell, and listing it in both lists makes the page say a
// measured chain is unmeasured. Keep only chains no app measured.
const notMeasuredChains = [
  ...new Set(apps.flatMap((app) => app.perChain.filter((cell) => cell.status !== "measured").map((cell) => cell.chain))),
].filter((chain) => !measuredChains.includes(chain)).sort();
const distinctPayers = new Set(measuredApps.flatMap((app) => Object.keys(app.payers6h ?? {}))).size;
const now = windowNow;
const block = {
  schema: PAYER_SCHEMA,
  generatedAt: now.toISOString(),
  capture: latestWeek.capture.used,
  window: windowBlock,
  /** The typed window beside the label (#1059): the panels read this number, never parse the label. */
  window_seconds: windowSeconds,
  method: {
    source:
      "public RPC: on EVM, eth_getLogs Transfer topic filtered to topics[2] = the app's committed payout address, topics[1] is the payer; " +
      "on Solana, getSignaturesForAddress over the window, then the parsed SPL token transfer instruction whose destination account is owned by the payee, its source owner is the payer",
    unit: "transfers per payer address; a payer is a wallet, not a buyer",
    addressSource: "apps/console/src/lib/market-chain-split-addresses.json (402 probes dated 2026-12-01 and 2026-12-02)",
    chains: Object.fromEntries([...neededChains].map((chain) => [chain, { name: CHAINS[chain].name, rpc: CHAINS[chain].rpc }])),
  },
  requestedWindow: { label: `${requestedHours} hour${requestedHours === 1 ? "" : "s"}`, seconds: requestedHours * 3_600 },
  sizing: [
    ...sizingByChain.values(),
    ...(neededChains.has("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp")
      ? [
          {
            chain: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
            chainName: "Solana",
            rpc: CHAINS["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"].rpc,
            blockSeconds: null,
            blocksRequested: null,
            maxRangeBlocks: null,
            chosenBlocks: null,
            chosenWindowSeconds: windowSeconds,
            chunks: 0,
            reason: null,
          },
        ]
      : []),
  ],
  sample: {
    requestedApps: topN,
    measuredApps: measuredApps.length,
    notMeasuredApps: apps.length - measuredApps.length,
    distinctPayers,
    transfers6h: measuredApps.reduce((sum, app) => sum + (app.transfers6h ?? 0), 0),
    measuredChains,
    notMeasuredChains,
  },
  apps,
};

const problems = payerProblems(block);
if (problems.length > 0) {
  for (const problem of problems) console.error(`gen-market-payer-concentration: ${problem}`);
  process.exit(10);
}
writeFileSync(OUT_JSON, `${JSON.stringify(block, null, 2)}\n`);
console.log(
  `gen-market-payer-concentration: ${block.sample.measuredApps} of ${block.apps.length} apps measured, ` +
    `${block.sample.distinctPayers.toLocaleString("en-US")} distinct payers, ${block.sample.transfers6h.toLocaleString("en-US")} transfers — window ${block.window.label}`,
);

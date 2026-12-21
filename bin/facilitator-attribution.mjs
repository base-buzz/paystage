#!/usr/bin/env node
/**
 * Fetch seven days of USDC `Transfer` logs on Base to the committed seller payTo set, join each
 * transfer to its transaction sender (`tx.from`, the EIP-3009 submitter), attribute the sender
 * against the sourced facilitator map, and write the split plus the self-settled and unattributed
 * remainders (#673, #1698).
 *
 *   node bin/facilitator-attribution.mjs
 *   node bin/facilitator-attribution.mjs --days 7 --out apps/console/src/lib/facilitator-attribution.generated.json
 *   node bin/facilitator-attribution.mjs --from-block 65276723 --to-block 65579122
 *
 * Read-only: `eth_getLogs`, batched `eth_getTransactionByHash` and `eth_getBlockByNumber`. No
 * signer, no wallet, no money, no key.
 * The free public endpoint is the only transport; a paid indexer is a money decision this lane does
 * not take. If the endpoint refuses a chunk, the chunk is retried, then halved, and whatever still
 * fails is written as an **uncovered range with its reason** — the run never fills a gap in.
 *
 * The seller set is `apps/console/src/lib/payto-watchlist.generated.json`. The row's
 * `data/payees/intel402-approved.json` does not exist in this repository at any commit; the JSON
 * output says so instead of substituting a file that does.
 *
 * Exit 0 written · 1 the produced file fails its own schema · 2 RPC/input unreadable ·
 * 10 no transfer in the window · 64 usage.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ATTRIBUTION_SCHEMA,
  COVERAGE_LIMITS,
  TRANSFER_TOPIC,
  USDC_ADDRESS,
  WINDOW_DAYS,
  attributionProblems,
  attributionStatement,
  decodeAttributionLogs,
  summariseAttribution,
  withTransactionSenders,
} from "../apps/console/src/lib/facilitator-attribution.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const KNOWN = new Set(["--days", "--from-block", "--to-block", "--out", "--map", "--watchlist", "--json", "--help", "-h"]);
const HELP =
  "usage: facilitator-attribution.mjs [options]\n" +
  "  --days N        window length in days (default 7)\n" +
  "  --from-block N  explicit first block (overrides --days)\n" +
  "  --to-block N    explicit last block (default: current head)\n" +
  "  --out FILE      output JSON (default apps/console/src/lib/facilitator-attribution.generated.json)\n" +
  "  --map FILE      facilitator map (default data/exclusions/facilitator-addresses.json)\n" +
  "  --watchlist F   seller payTo set (default apps/console/src/lib/payto-watchlist.generated.json)\n" +
  "  --json          print the produced file to stdout as well\n" +
  "exit: 0 written · 1 schema failure · 2 RPC/input unreadable · 10 no transfer · 64 usage";

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--") && !KNOWN.has(argv[i])) {
    console.error(`facilitator-attribution: unknown option ${argv[i]}`);
    process.exit(64);
  }
}

const OUT = value("--out") ?? join(ROOT, "apps/console/src/lib/facilitator-attribution.generated.json");
const MAP_PATH = value("--map") ?? join(ROOT, "data/exclusions/facilitator-addresses.json");
const WATCHLIST_PATH = value("--watchlist") ?? join(ROOT, "apps/console/src/lib/payto-watchlist.generated.json");
const DAYS = Number(value("--days") ?? WINDOW_DAYS);
if (!Number.isSafeInteger(DAYS) || DAYS <= 0) {
  console.error("facilitator-attribution: --days must be a positive integer");
  process.exit(64);
}
const WINDOW_SECONDS = DAYS * 86_400;

/**
 * Public Base endpoints, in order. `base-rpc.publicnode.com` is the only one observed to accept a
 * wide `eth_getLogs` range on 2026-12-03 (50,000 blocks); the others are fallbacks for smaller
 * chunks. No key, no paid provider.
 */
const ENDPOINTS = [
  "https://base-rpc.publicnode.com",
  "https://mainnet.base.org",
  "https://base.drpc.org",
  "https://1rpc.io/base",
];
/** The cap publicnode reported: `exceed maximum block range: 50000`. */
const MAX_CHUNK_BLOCKS = 50_000;
/** Below this a failed chunk is recorded as uncovered instead of split again. */
const MIN_CHUNK_BLOCKS = 500;
const CHUNK_CONCURRENCY = 4;
const TX_BATCH_SIZE = 500;
const TX_BATCH_CONCURRENCY = 4;
const CALL_TIMEOUT_MS = 45_000;

class RpcError extends Error {}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`facilitator-attribution: cannot read ${label} at ${path} (${error instanceof Error ? error.message : String(error)})`);
    process.exit(2);
  }
}

const map = readJson(MAP_PATH, "the facilitator map");
const watchlist = readJson(WATCHLIST_PATH, "the seller payTo set");
if (!Array.isArray(map.entries) || map.entries.length === 0) {
  console.error("facilitator-attribution: the facilitator map has no entries");
  process.exit(2);
}
if (!Array.isArray(watchlist.addresses) || watchlist.addresses.length === 0) {
  console.error("facilitator-attribution: the seller payTo set has no addresses");
  process.exit(2);
}

const payees = watchlist.addresses.map((entry) => String(entry.payTo).toLowerCase());
const payeeTopics = payees.map((address) => `0x${"0".repeat(24)}${address.slice(2)}`);

async function post(endpoint, method, params) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "paystage-facilitator-attribution/1" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
  } catch (error) {
    throw new RpcError(`${endpoint}: ${method}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text();
  if (!response.ok) throw new RpcError(`${endpoint}: ${method}: HTTP ${response.status}${text ? ` ${text.slice(0, 200)}` : ""}`);
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new RpcError(`${endpoint}: ${method}: response is not JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (body.error) {
    throw new RpcError(
      `${endpoint}: ${method}: ${body.error.message ?? "JSON-RPC error"}${body.error.code ? ` (${body.error.code})` : ""}`,
    );
  }
  if (!("result" in body)) throw new RpcError(`${endpoint}: ${method}: response has no result`);
  return body.result;
}

/** One call rotated across the endpoints; returns which endpoint answered. */
async function call(method, params) {
  const errors = [];
  for (const endpoint of ENDPOINTS) {
    try {
      return { result: await post(endpoint, method, params), endpoint };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      if (method === "eth_getBlockByNumber") continue;
    }
  }
  throw new RpcError(errors.join(" | "));
}

function isRateLimit(error) {
  const text = String(error?.message ?? error).toLowerCase();
  return text.includes("429") || text.includes("too many") || text.includes("rate limit") || text.includes("rate-limit");
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function getLogsChunk(fromBlock, toBlock, topics) {
  const filter = {
    address: USDC_ADDRESS,
    fromBlock: `0x${fromBlock.toString(16)}`,
    toBlock: `0x${toBlock.toString(16)}`,
    topics,
  };
  const errors = [];
  for (const endpoint of ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await post(endpoint, "eth_getLogs", [filter]);
        if (!Array.isArray(result)) throw new RpcError(`${endpoint}: eth_getLogs returned no array`);
        return { logs: result, endpoint };
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
        if (isRateLimit(error) && attempt === 0) {
          await sleep(1_500);
          continue;
        }
        break;
      }
    }
  }
  throw new RpcError(errors.join(" | "));
}

/** One JSON-RPC batch call to one endpoint; no retry here — the caller rotates endpoints. */
async function postBatch(endpoint, requests) {
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "paystage-facilitator-attribution/1" },
      body: JSON.stringify(requests),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
  } catch (error) {
    throw new RpcError(`${endpoint}: batch: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text();
  if (!response.ok) throw new RpcError(`${endpoint}: batch: HTTP ${response.status}${text ? ` ${text.slice(0, 200)}` : ""}`);
  let body;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new RpcError(`${endpoint}: batch: response is not JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!Array.isArray(body)) {
    const error = body?.error?.message ?? "response is not a batch array";
    throw new RpcError(`${endpoint}: batch: ${error}`);
  }
  return body;
}

/**
 * Resolve `tx.from` for every unique transfer transaction hash with batched
 * `eth_getTransactionByHash`. A failed batch is retried across endpoints, then halved; a leaf that
 * still fails is recorded as unresolved and never guessed from the buyer.
 */
async function resolveTransactionSenders(hashes) {
  const senders = new Map();
  const unresolved = [];
  const stats = { batches: 0, failedBatches: 0 };
  const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

  async function fetchSlice(slice) {
    const errors = [];
    for (const endpoint of ENDPOINTS) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        stats.batches += 1;
        try {
          const requests = slice.map((hash, index) => ({
            jsonrpc: "2.0",
            id: index + 1,
            method: "eth_getTransactionByHash",
            params: [hash],
          }));
          const responses = await postBatch(endpoint, requests);
          const byId = new Map();
          for (const row of responses) {
            if (row && typeof row.id === "number") byId.set(row.id, row);
          }
          const missing = [];
          for (let index = 0; index < slice.length; index += 1) {
            const row = byId.get(index + 1);
            const from = row?.result?.from;
            if (typeof from === "string" && EVM_ADDRESS.test(from)) {
              senders.set(slice[index].toLowerCase(), from.toLowerCase());
            } else {
              missing.push(slice[index]);
            }
          }
          if (missing.length === 0) return;
          if (missing.length < slice.length) {
            await fetchSlice(missing);
            return;
          }
          errors.push(`${endpoint}: no transactions returned`);
          break;
        } catch (error) {
          stats.failedBatches += 1;
          errors.push(error instanceof Error ? error.message : String(error));
          if (isRateLimit(error) && attempt === 0) {
            await sleep(1_500);
            continue;
          }
          break;
        }
      }
    }
    if (slice.length > 20) {
      stats.failedBatches += 1;
      const mid = Math.floor(slice.length / 2);
      await fetchSlice(slice.slice(0, mid));
      await fetchSlice(slice.slice(mid));
      return;
    }
    process.stderr.write(`  tx sender lookup unresolved for ${slice.length} hash(es): ${errors.at(-1) ?? "no endpoint answered"}\n`);
    unresolved.push(...slice);
  }

  const slices = [];
  for (let index = 0; index < hashes.length; index += TX_BATCH_SIZE) {
    slices.push(hashes.slice(index, index + TX_BATCH_SIZE));
  }
  let cursor = 0;
  let done = 0;
  const total = hashes.length;
  const workers = Array.from({ length: Math.min(TX_BATCH_CONCURRENCY, slices.length) }, async () => {
    while (cursor < slices.length) {
      const slice = slices[cursor++];
      await fetchSlice(slice);
      done += slice.length;
      if (done % 20_000 < TX_BATCH_SIZE || done === total) {
        process.stderr.write(`  tx senders resolved: ${senders.size}/${total} (${unresolved.length} unresolved)\n`);
      }
    }
  });
  await Promise.all(workers);
  return { senders, unresolved, stats };
}

/**
 * Fetch a range, splitting a failed chunk down to `MIN_CHUNK_BLOCKS`. A leaf that still fails is
 * recorded with its reason; the caller turns any uncovered range into `partial: true`.
 */
async function fetchRange(fromBlock, toBlock, topics, logs, uncovered, stats) {
  const tasks = [];
  for (let start = fromBlock; start <= toBlock; start += MAX_CHUNK_BLOCKS) {
    tasks.push([start, Math.min(start + MAX_CHUNK_BLOCKS - 1, toBlock)]);
  }
  let cursor = 0;
  stats.total = (stats.total ?? 0) + tasks.length;
  const workers = Array.from({ length: Math.min(CHUNK_CONCURRENCY, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const [start, end] = tasks[cursor++];
      await fetchChunk(start, end, topics, logs, uncovered, stats);
    }
  });
  await Promise.all(workers);
}

async function fetchChunk(start, end, topics, logs, uncovered, stats) {
  stats.chunks += 1;
  try {
    const chunk = await getLogsChunk(start, end, topics);
    logs.push(...chunk.logs);
    if (!stats.endpoint) stats.endpoint = chunk.endpoint;
    stats.done = (stats.done ?? 0) + 1;
    process.stderr.write(`  chunk ${start}..${end}: ${chunk.logs.length} logs [${stats.done}/${stats.total}] via ${chunk.endpoint}\n`);
    return;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const span = end - start + 1;
    if (span > MIN_CHUNK_BLOCKS) {
      const mid = start + Math.floor(span / 2) - 1;
      stats.failedChunks += 1;
      await fetchChunk(start, mid, topics, logs, uncovered, stats);
      await fetchChunk(mid + 1, end, topics, logs, uncovered, stats);
      return;
    }
    stats.failedChunks += 1;
    stats.done = (stats.done ?? 0) + 1;
    process.stderr.write(`  chunk ${start}..${end}: FAILED — ${reason}\n`);
    uncovered.push({ fromBlock: start, toBlock: end, reason });
  }
}

let head;
try {
  const { result, endpoint } = await call("eth_getBlockByNumber", ["latest", false]);
  const number = Number(result?.number);
  const timestamp = Number(result?.timestamp);
  if (!Number.isSafeInteger(number) || number <= 0 || !Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new RpcError("latest block has no readable number/timestamp");
  }
  head = { block: number, timestamp, endpoint };
} catch (error) {
  console.error(`facilitator-attribution: the RPC did not answer for the latest block (${error instanceof Error ? error.message : String(error)})`);
  process.exit(2);
}

const explicitFrom = value("--from-block");
const explicitTo = value("--to-block");
/** Exact block timestamp in epoch seconds, or null when the endpoint would not answer. */
async function blockTimestamp(blockNumber) {
  try {
    const { result } = await call("eth_getBlockByNumber", [`0x${blockNumber.toString(16)}`, false]);
    const timestamp = Number(result?.timestamp);
    if (Number.isSafeInteger(timestamp) && timestamp > 0) return timestamp;
  } catch {
    /* null: the caller decides whether that is fatal */
  }
  return null;
}

/**
 * Greatest block whose timestamp is at or before `targetSeconds`, by binary search.
 *
 * A day is **not** a fixed number of blocks on Base. The 2 s/block assumption from #638 produced
 * a 302,400-block "7 days" that the chain timestamps showed to be ~17 hours on 2026-12-03 (blocks
 * were arriving every ~0.2 s). The window is therefore anchored to time, not to a remembered rate.
 */
async function blockAtTimestamp(targetSeconds) {
  let low = 1;
  let high = head.block;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const timestamp = await blockTimestamp(mid);
    if (timestamp !== null && timestamp <= targetSeconds) low = mid;
    else high = mid - 1;
  }
  return low;
}

const toBlock = explicitTo ? Number(explicitTo) : head.block;
if (!Number.isSafeInteger(toBlock) || toBlock <= 0 || toBlock > head.block) {
  console.error(`facilitator-attribution: invalid --to-block ${toBlock}`);
  process.exit(64);
}
const toTimestamp = (await blockTimestamp(toBlock)) ?? head.timestamp;
let fromBlock;
if (explicitFrom) {
  fromBlock = Number(explicitFrom);
} else {
  fromBlock = await blockAtTimestamp(toTimestamp - WINDOW_SECONDS);
}
if (!Number.isSafeInteger(fromBlock) || fromBlock <= 0 || toBlock < fromBlock) {
  console.error(`facilitator-attribution: invalid range ${fromBlock}..${toBlock}`);
  process.exit(64);
}
const fromTimestamp = (await blockTimestamp(fromBlock)) ?? head.timestamp - WINDOW_SECONDS;
const fromTime = new Date(fromTimestamp * 1000).toISOString();
const toTime = new Date(toTimestamp * 1000).toISOString();
const actualDays = (toTimestamp - fromTimestamp) / 86_400;
const blockSecondsObserved = actualDays > 0 ? (toTimestamp - fromTimestamp) / (toBlock - fromBlock) : null;

const logs = [];
const uncovered = [];
const stats = { chunks: 0, failedChunks: 0, endpoint: null };
await fetchRange(fromBlock, toBlock, [TRANSFER_TOPIC, null, payeeTopics], logs, uncovered, stats);

const decodedTransfers = decodeAttributionLogs(logs);
const uniqueTransactions = [...new Set(decodedTransfers.map((transfer) => transfer.tx))];
process.stderr.write(`  resolved logs: ${logs.length}, decoded transfers: ${decodedTransfers.length}, unique transactions: ${uniqueTransactions.length}\n`);
const { senders, unresolved: unresolvedTransactions, stats: txStats } = await resolveTransactionSenders(uniqueTransactions);
const transfers = withTransactionSenders(decodedTransfers, senders);
const summary = summariseAttribution(transfers, map);
const generatedAt = new Date().toISOString();
const readOn = generatedAt.slice(0, 10);

const operators = [...new Set(map.entries.map((entry) => entry.operator))];

const window = {
  fromBlock,
  toBlock,
  from: fromTime,
  to: toTime,
  requestedDays: DAYS,
  /** Fractional: the block at/before the 7-day mark and the head are not exactly 604,800 s apart. */
  days: Number(actualDays.toFixed(6)),
  blocks: toBlock - fromBlock + 1,
  /** The start was found by block timestamp, never by multiplying days by a remembered block time. */
  searchedByTimestamp: !explicitFrom,
};
const rpc = {
  endpoint: stats.endpoint,
  primaryEndpoint: ENDPOINTS[0],
  chunks: stats.chunks,
  failedChunks: stats.failedChunks,
  partial: uncovered.length > 0 || unresolvedTransactions.length > 0,
  uncovered,
  transactionSenders: {
    method: `eth_getTransactionByHash, JSON-RPC batches of up to ${TX_BATCH_SIZE}, ${TX_BATCH_CONCURRENCY} concurrent`,
    uniqueTransactions: uniqueTransactions.length,
    resolvedTransactions: senders.size,
    unresolvedTransactions: unresolvedTransactions.length,
    unresolvedSample: unresolvedTransactions.slice(0, 10),
    batches: txStats.batches,
    failedBatches: txStats.failedBatches,
  },
};

const publication = attributionStatement(summary, {
  fromBlock,
  toBlock,
  from: fromTime,
  to: toTime,
  sellerAddresses: watchlist.addresses.length,
  mapReadOn: map.readOn,
  partial: rpc.partial,
});

const output = {
  schema: ATTRIBUTION_SCHEMA,
  generatedAt,
  readOn,
  method: {
    attribution:
      "Every transfer's transaction sender (`tx.from`, the EIP-3009 submitter) is classified before any facilitator share is computed: `payee` when tx.from equals the USDC Transfer `to` (the payee relayed its own inflow; never facilitator-settled), `buyer` when tx.from equals the Transfer `from` (direct buyer send), `settler:<operator>` when tx.from is a sourced settler address whose recorded chain includes eip155:8453 in data/exclusions/facilitator-addresses.json, and `other` otherwise (unknown relayer or unresolved sender). The payTo identifies the seller and is not used to infer a facilitator.",
    fetch:
      `One eth_getLogs filter per block chunk over USDC on Base, topics = [Transfer, null, OR-list of the committed seller payTo addresses]. No per-address requests, no paid indexer, no key. Chunks are at most 50,000 blocks; a failed chunk is retried, halved, and then recorded as uncovered with its reason. Every unique transfer transaction hash is then joined to its transaction sender with batched eth_getTransactionByHash (up to ${TX_BATCH_SIZE} per JSON-RPC batch); a hash that cannot be resolved is recorded as unresolved and counted unattributed, never guessed from the buyer.`,
    sellerSet: {
      path: "apps/console/src/lib/payto-watchlist.generated.json",
      note:
        "The committed watched-payTo set is the seller set. The row names data/payees/intel402-approved.json, which does not exist in this repository at any commit; this run did not substitute a file for it.",
    },
    missingSellerFile: "data/payees/intel402-approved.json (absent at every commit; not substituted)",
    usd: "USDC has 6 decimals; each row carries an exact atomic-unit string beside the display value, so the split can be re-derived from the logs.",
  },
  chain: {
    network: "eip155:8453",
    asset: USDC_ADDRESS,
    symbol: "USDC",
    decimals: 6,
    /** Measured over this window, not assumed: Base's block time is not a constant. */
    blockSecondsObserved: blockSecondsObserved === null ? null : Number(blockSecondsObserved.toFixed(6)),
  },
  window,
  rpc,
  sellerSet: {
    path: "apps/console/src/lib/payto-watchlist.generated.json",
    generatedAt: watchlist.generatedAt ?? null,
    addresses: watchlist.addresses.length,
  },
  facilitatorMap: {
    path: "data/exclusions/facilitator-addresses.json",
    schema: map.schema,
    version: map.version,
    readOn: map.readOn,
    operators,
    addresses: map.entries.length,
    note: map.checked?.note ?? null,
    entries: map.entries.map((entry) => ({
      operator: entry.operator,
      address: entry.address,
      chain: entry.chain,
      source: entry.source,
      ...(entry.sourceOrigin ? { sourceOrigin: entry.sourceOrigin } : {}),
      readOn: entry.readOn,
    })),
  },
  totals: summary.totals,
  split: summary.split,
  roleSplit: summary.roleSplit,
  selfSettled: summary.selfSettled,
  payee: summary.payee,
  unattributed: summary.unattributed,
  coverage: {
    ...summary.coverage,
    sellerSet: "apps/console/src/lib/payto-watchlist.generated.json",
    sellerSetAddresses: watchlist.addresses.length,
    facilitatorMap: "data/exclusions/facilitator-addresses.json",
    limits: [...COVERAGE_LIMITS],
  },
  publication: { lines: publication },
};

const problems = attributionProblems(output);
if (problems.length > 0) {
  console.error("facilitator-attribution: produced file fails its schema:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(output, null, 2)}\n`);

if (argv.includes("--json")) console.log(JSON.stringify(output, null, 2));

console.log(`facilitator-attribution: wrote ${OUT}`);
console.log(`  window ${fromBlock}..${toBlock} (${fromTime} .. ${toTime}), ${window.blocks.toLocaleString("en-US")} blocks`);
console.log(`  rpc ${stats.endpoint ?? "none"} · ${stats.chunks} chunks · ${stats.failedChunks} failed · ${uncovered.length} uncovered`);
console.log(`  tx senders ${senders.size}/${uniqueTransactions.length} resolved · ${unresolvedTransactions.length} unresolved · ${txStats.batches} batches`);
console.log(`  scanned ${summary.totals.transfers7d} transfers ($${summary.totals.usdc.toFixed(2)})`);
for (const row of summary.split) console.log(`  ${row.operator}: ${row.transfers7d} transfers, $${row.usdc.toFixed(2)}`);
for (const row of summary.roleSplit) console.log(`  role ${row.role}: ${row.transfers7d} transfers, $${row.usdc.toFixed(2)}`);

if (summary.totals.transfers7d === 0) process.exit(10);
process.exit(0);

#!/usr/bin/env node
/**
 * Fetch seven days of USDC `Transfer` logs on Base to the committed seller payTo set, attribute
 * each one to a facilitator by its payer-of-record, and write the split plus the remainder (#673).
 *
 *   node bin/facilitator-attribution.mjs
 *   node bin/facilitator-attribution.mjs --days 7 --out apps/console/src/lib/facilitator-attribution.generated.json
 *   node bin/facilitator-attribution.mjs --from-block 65276723 --to-block 65579122
 *
 * Read-only: `eth_getLogs` and one `eth_getBlockByNumber`. No signer, no wallet, no money, no key.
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
  facilitatorIndex,
  summariseAttribution,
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

const transfers = decodeAttributionLogs(logs);
const summary = summariseAttribution(transfers, map);
const generatedAt = new Date().toISOString();
const readOn = generatedAt.slice(0, 10);

const operators = [...new Set(map.entries.map((entry) => entry.operator))];

/**
 * Second pass: what did the mapped settler addresses themselves send in the window, whatever the
 * payee? Without it a zero split is indistinguishable from a broken map. This is a diagnostic,
 * not part of the split: a transfer to a payee outside the committed seller set is not scanned
 * and is never attributed here.
 */
const settlerTopics = map.entries.map(
  (entry) => `0x${"0".repeat(24)}${String(entry.address).toLowerCase().slice(2)}`,
);
const settlerLogs = [];
const settlerUncovered = [];
const settlerStats = { chunks: 0, failedChunks: 0, endpoint: null };
await fetchRange(fromBlock, toBlock, [TRANSFER_TOPIC, settlerTopics], settlerLogs, settlerUncovered, settlerStats);
const settlerTransfers = decodeAttributionLogs(settlerLogs);
const operatorIndex = facilitatorIndex(map);
const sellerIndex = new Set(payees);
const activity = new Map();
for (const operator of operators) {
  activity.set(operator, {
    operator,
    addresses: map.entries.filter((entry) => entry.operator === operator).length,
    transfers: 0,
    usdc: 0,
    atomic: 0n,
    toKnownSellerTransfers: 0,
    toKnownSellerUsdc: 0,
    toKnownSellerAtomic: 0n,
  });
}
let settlerAtomic = 0n;
const outsidePayees = new Map();
for (const transfer of settlerTransfers) {
  const operator = operatorIndex.get(transfer.from);
  if (!operator) continue;
  const row = activity.get(operator);
  row.transfers += 1;
  row.usdc += transfer.amountUsdc;
  row.atomic += BigInt(transfer.amountAtomic);
  settlerAtomic += BigInt(transfer.amountAtomic);
  if (sellerIndex.has(transfer.to)) {
    row.toKnownSellerTransfers += 1;
    row.toKnownSellerUsdc += transfer.amountUsdc;
    row.toKnownSellerAtomic += BigInt(transfer.amountAtomic);
  } else {
    const payee = outsidePayees.get(transfer.to) ?? { payTo: transfer.to, transfers: 0, atomic: 0n };
    payee.transfers += 1;
    payee.atomic += BigInt(transfer.amountAtomic);
    outsidePayees.set(transfer.to, payee);
  }
}
let knownSellerAtomic = 0n;
let knownSellerTransfers = 0;
for (const row of activity.values()) {
  knownSellerAtomic += row.toKnownSellerAtomic;
  knownSellerTransfers += row.toKnownSellerTransfers;
}
const facilitatorActivity = {
  note:
    "Diagnostic, not part of the split. Every USDC transfer the 9 mapped settler addresses sent in the window, whatever the payee, split into those paid to a committed seller payTo (which are also in the scan) and those paid outside the seller set (which the scan never sees).",
  rpc: {
    chunks: settlerStats.chunks,
    failedChunks: settlerStats.failedChunks,
    partial: settlerUncovered.length > 0,
    uncovered: settlerUncovered,
  },
  totals: {
    transfers7d: settlerTransfers.length,
    usdc: Number(settlerAtomic) / 10 ** 6,
    atomic: settlerAtomic.toString(),
  },
  toKnownSellers: {
    transfers7d: knownSellerTransfers,
    usdc: Number(knownSellerAtomic) / 10 ** 6,
    atomic: knownSellerAtomic.toString(),
  },
  outsideSellerSet: {
    transfers7d: settlerTransfers.length - knownSellerTransfers,
    usdc: Number(settlerAtomic - knownSellerAtomic) / 10 ** 6,
    atomic: (settlerAtomic - knownSellerAtomic).toString(),
    distinctPayees: outsidePayees.size,
    topPayees: [...outsidePayees.values()]
      .sort((a, b) => {
        if (b.atomic !== a.atomic) return b.atomic > a.atomic ? 1 : -1;
        return a.payTo.localeCompare(b.payTo);
      })
      .slice(0, 10)
      .map((payee) => ({
        payTo: payee.payTo,
        transfers7d: payee.transfers,
        usdc: Number(payee.atomic) / 10 ** 6,
        atomic: payee.atomic.toString(),
      })),
  },
  perOperator: [...activity.values()].map((row) => ({
    operator: row.operator,
    addresses: row.addresses,
    transfers7d: row.transfers,
    usdc: row.usdc,
    atomic: row.atomic.toString(),
    toKnownSellerTransfers: row.toKnownSellerTransfers,
    toKnownSellerUsdc: row.toKnownSellerUsdc,
    toKnownSellerAtomic: row.toKnownSellerAtomic.toString(),
  })),
};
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
  partial: uncovered.length > 0,
  uncovered,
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
publication.push(
  `Mapped settler activity (diagnostic): the ${map.entries.length} sourced settler addresses sent ${facilitatorActivity.totals.transfers7d.toLocaleString("en-US")} USDC transfers ($${facilitatorActivity.totals.usdc.toFixed(2)}) in the same window; ${facilitatorActivity.toKnownSellers.transfers7d.toLocaleString("en-US")} of them ($${facilitatorActivity.toKnownSellers.usdc.toFixed(2)}) paid a committed seller payTo, so ${facilitatorActivity.outsideSellerSet.transfers7d.toLocaleString("en-US")} transfers ($${facilitatorActivity.outsideSellerSet.usdc.toFixed(2)}) went to payees outside the seller set and are not in the scan.`,
);
if (summary.totals.transfers7d > 0 && knownSellerTransfers === 0) {
  publication.push(
    "None of the mapped settler addresses paid a committed seller payTo in this window, so the split attributes nothing: that is the map/seller-set intersection being empty, not evidence that no facilitator settles USDC.",
  );
}

const output = {
  schema: ATTRIBUTION_SCHEMA,
  generatedAt,
  readOn,
  method: {
    attribution:
      "A transfer is attributed to a facilitator only when the USDC Transfer's payer-of-record (topic `from`) is one of the sourced settler addresses in data/exclusions/facilitator-addresses.json. The payTo identifies the seller and is not used to infer a facilitator. Every other transfer is `unattributed` and is published as the remainder.",
    fetch:
      "One eth_getLogs filter per block chunk over USDC on Base, topics = [Transfer, null, OR-list of the committed seller payTo addresses]. No per-address requests, no paid indexer, no key. Chunks are at most 50,000 blocks; a failed chunk is retried, halved, and then recorded as uncovered with its reason. A second pass fetches the mapped settler addresses' own transfers (topics = [Transfer, OR-list of the 9 settler addresses]) to report what the map could see; that pass is a diagnostic and never widens the seller set.",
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
      source: entry.source,
      readOn: entry.readOn,
    })),
  },
  totals: summary.totals,
  split: summary.split,
  unattributed: summary.unattributed,
  facilitatorActivity,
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
console.log(`  scanned ${summary.totals.transfers7d} transfers ($${summary.totals.usdc.toFixed(2)})`);
for (const row of summary.split) console.log(`  ${row.operator}: ${row.transfers7d} transfers, $${row.usdc.toFixed(2)}`);
console.log(`  unattributed: ${summary.unattributed.transfers7d} transfers, $${summary.unattributed.usdc.toFixed(2)}`);

if (summary.totals.transfers7d === 0) process.exit(10);
process.exit(0);

#!/usr/bin/env node
/**
 * Measure **the x402 share of Base USDC activity** for one hour, and a second adjacent hour (#683).
 *
 *   node bin/x402-share.mjs                          # the last two complete clock hours
 *   node bin/x402-share.mjs --at 2026-12-03T15:00:00Z # pin the end of window A
 *   node bin/x402-share.mjs --check                  # validate the committed JSON, no network
 *
 * One `eth_getLogs` filter over USDC `Transfer` logs per ~1,000-block chunk; the join against the
 * 805 watched payTo addresses is local. No per-address request, no paid indexer, no key.
 *
 * The window is located **by timestamp**: binary search over `eth_getBlockByNumber` finds the first
 * block at or after each boundary, so the ~0.2 s Base block time cannot silently turn "an hour"
 * into six minutes. The committed JSON records the exact block range.
 *
 * Exit 0 written/valid · 1 JSON invalid · 2 RPC unreadable · 10 no transfer in a window · 64 usage.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BOOTSTRAP_RESAMPLES,
  FLOOR_LABEL,
  INTERVAL_CONFIDENCE,
  USD_PEG,
  X402_SHARE_SCHEMA,
  bootstrapShareInterval,
  createShareAccumulator,
  knownAddressSet,
  readX402Share,
  reproductionCheck,
  wilsonInterval,
} from "../apps/console/src/lib/x402-share.ts";
import { TRANSFER_TOPIC, USDC_ADDRESS, USDC_DECIMALS, decodeTransferLogs } from "../apps/console/src/lib/settlements-feed.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const KNOWN = new Set(["--at", "--out", "--watchlist", "--check", "--help", "-h"]);
const HELP = `usage: x402-share.mjs [--at ISO] [--out FILE] [--watchlist FILE] [--check]
  --at ISO        end of window A, on the hour (default: the last complete clock hour)
  --out FILE      JSON output (default apps/console/src/lib/x402-share.generated.json)
  --watchlist     watched-payTo fixture (default apps/console/src/lib/payto-watchlist.generated.json)
  --check         validate the committed JSON offline; no network
exit: 0 written/valid · 1 JSON invalid · 2 RPC unreadable · 10 empty window · 64 usage`;

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--") && !KNOWN.has(argv[i])) {
    console.error(`x402-share: unknown option ${argv[i]}`);
    process.exit(64);
  }
}
const OUT = resolve(process.cwd(), value("--out") ?? join(ROOT, "apps/console/src/lib/x402-share.generated.json"));
const WATCHLIST_PATH = resolve(process.cwd(), value("--watchlist") ?? join(ROOT, "apps/console/src/lib/payto-watchlist.generated.json"));

if (!existsSync(WATCHLIST_PATH)) {
  console.error(`x402-share: watchlist not found at ${WATCHLIST_PATH}`);
  process.exit(2);
}
const watchlist = JSON.parse(readFileSync(WATCHLIST_PATH, "utf8"));
if (!Array.isArray(watchlist.addresses) || watchlist.addresses.length === 0) {
  console.error("x402-share: the watchlist holds no addresses");
  process.exit(2);
}
const known = knownAddressSet(watchlist);
const coverage = watchlist.coverage ?? {};

/** ------------------------------------------------------------------ offline check */
function validate(share) {
  const problems = [];
  try {
    readX402Share(share);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  const tolerance = 1e-9;
  for (const window of share.windows ?? []) {
    const total = window.known.count + window.other.count;
    if (total !== window.transfers1h) problems.push(`window ${window.id}: known+other count ${total} != transfers ${window.transfers1h}`);
    if (Math.abs(window.known.usd + window.other.usd - window.total.usd) > Math.max(0.01, window.total.usd * tolerance)) {
      problems.push(`window ${window.id}: known+other USD does not equal total USD`);
    }
    if (window.known.atomic !== `${BigInt(window.known.atomic)}`) problems.push(`window ${window.id}: known atomic is not an integer string`);
    if (Math.abs(window.shareByCount - (window.transfers1h > 0 ? window.known.count / window.transfers1h : 0)) > tolerance) {
      problems.push(`window ${window.id}: shareByCount does not re-derive`);
    }
    const [countLo, countHi] = window.countInterval ?? [];
    if (!(countLo <= window.shareByCount && window.shareByCount <= countHi)) problems.push(`window ${window.id}: count share outside its interval`);
    const [valueLo, valueHi] = window.valueInterval ?? [];
    if (!(valueLo <= window.shareByValue && window.shareByValue <= valueHi)) problems.push(`window ${window.id}: value share outside its interval`);
    if (!(window.fromBlock > 0) || !(window.toBlock >= window.fromBlock)) problems.push(`window ${window.id}: block range is invalid`);
  }
  const [a, b] = share.windows ?? [];
  if (!a || !b) problems.push("two windows are required");
  else if (!(b.toBlock < a.fromBlock || a.toBlock < b.fromBlock)) problems.push("the two windows overlap in blocks");
  if (share.coverage?.knownPayees !== watchlist.addresses.length) {
    problems.push(`coverage names ${share.coverage?.knownPayees} payees but the watchlist holds ${watchlist.addresses.length}`);
  }
  if (share.coverage?.floor !== true) problems.push("coverage does not say the share is a floor");
  if (!share.reproduction?.count || !share.reproduction?.value) problems.push("reproduction verdicts are missing");
  return problems;
}

if (argv.includes("--check")) {
  let share;
  try {
    share = JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    console.error(`x402-share --check: cannot read ${OUT}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const problems = validate(share);
  if (problems.length > 0) {
    console.error("x402-share --check: FAIL");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`x402-share --check: ok (${share.windows.length} windows, ${share.coverage.knownPayees} known payees)`);
  process.exit(0);
}

/** ------------------------------------------------------------------ window resolution */
const ENDPOINTS = [
  "https://base-rpc.publicnode.com",
  "https://base.gateway.tenderly.co",
  "https://mainnet.base.org",
  "https://base.drpc.org",
];
const CHUNK_BLOCKS = 1_000;
const MAX_RESULTS = 20_000;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function post(endpoint, method, params) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status} ${text.slice(0, 120)}`);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`${endpoint}: response is not JSON`);
  }
  if (body.error) throw new Error(`${endpoint}: ${body.error.message ?? "JSON-RPC error"}${body.error.code ? ` (${body.error.code})` : ""}`);
  if (!("result" in body)) throw new Error(`${endpoint}: response has no result`);
  return body.result;
}

async function call(method, params) {
  const errors = [];
  for (const endpoint of ENDPOINTS) {
    try {
      return { result: await post(endpoint, method, params), endpoint };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new Error(errors.join(" | "));
}

function parseAt() {
  const raw = value("--at");
  const parsed = raw ? Date.parse(raw) : Math.floor(Date.now() / 3_600_000) * 3_600_000;
  if (!Number.isFinite(parsed)) {
    console.error("x402-share: --at is not a readable ISO timestamp");
    process.exit(64);
  }
  if (parsed % 3_600_000 !== 0) {
    console.error("x402-share: --at must be on the hour");
    process.exit(64);
  }
  return parsed / 1000;
}

const blockCache = new Map();
async function block(number) {
  if (blockCache.has(number)) return blockCache.get(number);
  const { result } = await call("eth_getBlockByNumber", [`0x${number.toString(16)}`, false]);
  if (!result) throw new Error(`block ${number} not found`);
  const parsed = { number: Number(result.number), timestamp: Number(result.timestamp) };
  if (!Number.isSafeInteger(parsed.number) || !Number.isSafeInteger(parsed.timestamp)) throw new Error(`block ${number} has no number/timestamp`);
  blockCache.set(number, parsed);
  return parsed;
}

/** First block whose timestamp is `>= target` — the window is `[start, end)` by clock. */
async function firstBlockAtOrAfter(target, head, blockSeconds, guess) {
  let step = 2_500;
  let low = Math.max(1, guess - step);
  let high = Math.min(head.number, guess + step);
  while ((await block(low)).timestamp >= target && low > 1) {
    step *= 2;
    low = Math.max(1, guess - step);
  }
  while ((await block(high)).timestamp < target && high < head.number) {
    step *= 2;
    high = Math.min(head.number, guess + step);
  }
  if ((await block(low)).timestamp >= target) throw new Error(`cannot find a block before ${new Date(target * 1000).toISOString()}`);
  if ((await block(high)).timestamp < target) throw new Error(`cannot find a block at or after ${new Date(target * 1000).toISOString()}`);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if ((await block(middle)).timestamp >= target) high = middle;
    else low = middle;
  }
  return high;
}

/** ------------------------------------------------------------------ log fetch */
/**
 * Fetch one chunk, rotating endpoints. A chunk that trips the endpoint's result cap is split in half
 * and fetched again; that is the only reason a 1,000-block chunk becomes two requests.
 */
async function fetchChunk(fromBlock, toBlock, startIndex = 0) {
  const span = toBlock - fromBlock + 1;
  for (let k = 0; k < ENDPOINTS.length; k += 1) {
    const endpoint = ENDPOINTS[(startIndex + k) % ENDPOINTS.length];
    if (endpoint.includes("drpc") && span > 100) continue;
    try {
      const result = await post(endpoint, "eth_getLogs", [
        {
          address: USDC_ADDRESS,
          fromBlock: `0x${fromBlock.toString(16)}`,
          toBlock: `0x${toBlock.toString(16)}`,
          topics: [TRANSFER_TOPIC],
        },
      ]);
      if (!Array.isArray(result)) throw new Error(`${endpoint}: eth_getLogs returned no array`);
      return { logs: result, endpoints: [endpoint] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/max results|too many results|exceed[s]? .*results|query exceeds/i.test(message) && toBlock > fromBlock) {
        const middle = Math.floor((fromBlock + toBlock) / 2);
        const left = await fetchChunk(fromBlock, middle, startIndex);
        const right = await fetchChunk(middle + 1, toBlock, startIndex);
        if (!left || !right) return null;
        return { logs: [...left.logs, ...right.logs], endpoints: [...left.endpoints, ...right.endpoints] };
      }
      await sleep(150);
    }
  }
  return null;
}

function chunksFor(fromBlock, toBlock) {
  const chunks = [];
  for (let start = fromBlock; start <= toBlock; start += CHUNK_BLOCKS) {
    chunks.push([start, Math.min(start + CHUNK_BLOCKS - 1, toBlock)]);
  }
  return chunks;
}

async function measureWindow(id, fromSeconds, toSeconds) {
  const head = currentHead;
  const blockSeconds = currentBlockSeconds;
  const fromBlock = await firstBlockAtOrAfter(fromSeconds, head, blockSeconds, Math.round(head.number - (head.timestamp - fromSeconds) / blockSeconds));
  const endBlock = await firstBlockAtOrAfter(toSeconds, head, blockSeconds, Math.round(head.number - (head.timestamp - toSeconds) / blockSeconds));
  const toBlock = endBlock - 1;
  if (toBlock < fromBlock) throw new Error(`window ${id} holds no block`);

  const accumulator = createShareAccumulator(known);
  const endpoints = new Set();
  let failedChunks = 0;
  const chunks = chunksFor(fromBlock, toBlock);
  for (const [start, stop] of chunks) {
    let fetched = await fetchChunk(start, stop);
    if (!fetched) {
      /** One retry after a pause: a public endpoint's rate-limit is transient, a dead chunk is not. */
      await sleep(1_200);
      fetched = await fetchChunk(start, stop);
    }
    if (!fetched) {
      failedChunks += 1;
      continue;
    }
    for (const endpoint of fetched.endpoints) endpoints.add(endpoint);
    accumulator.add(decodeTransferLogs(fetched.logs));
  }

  const { measurement, samples } = accumulator.finish();
  if (measurement.transfers === 0) throw new Error(`window ${id} holds no USDC transfer`);
  const countInterval = wilsonInterval(measurement.known.count, measurement.total.count);
  const valueInterval = bootstrapShareInterval(samples);
  const first = await block(fromBlock);
  const last = await block(toBlock);
  return {
    id,
    from: new Date(fromSeconds * 1000).toISOString(),
    to: new Date(toSeconds * 1000).toISOString(),
    fromBlock,
    toBlock,
    fromBlockTime: new Date(first.timestamp * 1000).toISOString(),
    toBlockTime: new Date(last.timestamp * 1000).toISOString(),
    blockSeconds,
    transfers1h: measurement.transfers,
    distinctRecipients: measurement.distinctRecipients,
    known: measurement.known,
    other: measurement.other,
    total: measurement.total,
    shareByCount: measurement.shareByCount,
    shareByValue: measurement.shareByValue,
    countInterval,
    valueInterval,
    partial: failedChunks > 0,
    chunks: chunks.length,
    failedChunks,
    endpoints: [...endpoints],
  };
}

/** ------------------------------------------------------------------ run */
const at = parseAt();
let currentHead;
let currentBlockSeconds;

try {
  const latest = await call("eth_getBlockByNumber", ["latest", false]);
  currentHead = { number: Number(latest.result?.number), timestamp: Number(latest.result?.timestamp) };
  if (!Number.isSafeInteger(currentHead.number) || !Number.isSafeInteger(currentHead.timestamp)) throw new Error("latest block has no number/timestamp");
  const older = await call("eth_getBlockByNumber", [`0x${(currentHead.number - 600).toString(16)}`, false]);
  currentBlockSeconds = (currentHead.timestamp - Number(older.result?.timestamp)) / 600;
  if (!(currentBlockSeconds > 0 && currentBlockSeconds < 60)) throw new Error(`measured block time ${currentBlockSeconds} s is not plausible`);
} catch (error) {
  console.error(`x402-share: cannot read a Base anchor: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const windows = [];
try {
  /** Window A is the most recent complete hour; window B is the adjacent hour before it. */
  const windowB = await measureWindow("B", at - 7_200, at - 3_600);
  const windowA = await measureWindow("A", at - 3_600, at);
  windows.push(windowA, windowB);
} catch (error) {
  console.error(`x402-share: measurement failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const [a, b] = windows;
const countCheck = reproductionCheck("count", a.shareByCount, a.countInterval, b.shareByCount);
const valueCheck = reproductionCheck("value", a.shareByValue, a.valueInterval, b.shareByValue);
const summary = countCheck.reproduced && valueCheck.reproduced
  ? `the adjacent hour reproduces both shares inside window A's ${Math.round(INTERVAL_CONFIDENCE * 100)}% intervals`
  : `the adjacent hour does not reproduce ${[!countCheck.reproduced ? "the count share" : null, !valueCheck.reproduced ? "the value share" : null].filter(Boolean).join(" or ")} inside window A's ${Math.round(INTERVAL_CONFIDENCE * 100)}% intervals; both windows are published with the discrepancy`;

const coverageStatement =
  `${watchlist.addresses.length} known x402 payees (${coverage.providersInObservatory ?? "unknown"} providers in the observatory, ` +
  `${(coverage.transfers7dCovered ?? 0).toLocaleString("en-US")} of ${(coverage.transfers7dListed ?? 0).toLocaleString("en-US")} listed weekly transfers covered) — a partial map. ` +
  `A transfer to a real x402 seller outside this map counts as other, and a known payTo can also receive non-x402 USDC, so this is the share of USDC transfers to known x402 addresses: ` +
  `a floor on the true share, not a count of verified x402 calls.`;

const output = {
  schema: X402_SHARE_SCHEMA,
  generatedAt: new Date().toISOString(),
  method:
    `eth_getLogs over USDC on Base (${USDC_ADDRESS}), one filter per ${CHUNK_BLOCKS}-block chunk, decoded locally and ` +
    `joined by lower-cased 'to' against the committed ${watchlist.addresses.length}-address watched-payTo fixture. ` +
    `Windows located by timestamp (not block count) from the measured ${currentBlockSeconds.toFixed(3)} s block time. ` +
    `Count interval: Wilson ${Math.round(INTERVAL_CONFIDENCE * 100)}%. Value interval: deterministic bootstrap over the ` +
    `observed transfers (${BOOTSTRAP_RESAMPLES} resamples, seed 683) because value is heavy-tailed. No paid indexer, no key.`,
  asset: {
    address: USDC_ADDRESS,
    symbol: "USDC",
    network: "eip155:8453",
    decimals: USDC_DECIMALS,
    usdPeg: USD_PEG,
  },
  coverage: {
    knownPayees: watchlist.addresses.length,
    providersListed: coverage.providersInObservatory ?? null,
    watchlistGeneratedAt: watchlist.generatedAt ?? null,
    floor: true,
    label: FLOOR_LABEL,
    statement: coverageStatement,
    distinctRecipients: a.distinctRecipients,
  },
  windows,
  reproduction: {
    intervalConfidence: INTERVAL_CONFIDENCE,
    count: countCheck,
    value: valueCheck,
    summary,
  },
};

try {
  writeFileSync(OUT, `${JSON.stringify(output, null, 2)}\n`, "utf8");
} catch (error) {
  console.error(`x402-share: cannot write ${OUT}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const problems = validate(output);
if (problems.length > 0) {
  console.error("x402-share: the measurement it just wrote is not self-consistent:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `x402-share: wrote ${OUT}\n` +
    `  A ${a.from}..${a.to} blocks ${a.fromBlock}..${a.toBlock}: ` +
    `${a.known.count}/${a.transfers1h} transfers (${(a.shareByCount * 100).toFixed(4)}%), ` +
    `$${a.known.usd.toFixed(2)}/$${a.total.usd.toFixed(2)} value (${(a.shareByValue * 100).toExponential(2)}%)\n` +
    `  B ${b.from}..${b.to} blocks ${b.fromBlock}..${b.toBlock}: reproduced count=${countCheck.reproduced} value=${valueCheck.reproduced}`,
);

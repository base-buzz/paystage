#!/usr/bin/env node
/**
 * Generate the committed cold-window replay for the last-hour feed (#638).
 *
 *   node bin/settlements-feed-replay.mjs
 *   node bin/settlements-feed-replay.mjs --blocks 1800 --out apps/console/src/lib/settlements-feed-replay.generated.json
 *
 * It runs the same code path as the page — `fetchLogsRange` over the last `--blocks`,
 * the local watchlist join, the burst collapse — against a free public Base RPC, and writes
 * the resulting cards with the window, the endpoint that served logs and the counts. When
 * the live read is cold the page renders this file **labelled `replay, not live`**; every
 * card still links to its real Basescan transaction.
 *
 * Read-only: `eth_getLogs` and one `eth_getBlockByNumber`. No signing, no wallet, no money.
 *
 * Exit 0 written · 2 RPC/unreadable · 10 no watched transfer in the window · 64 usage.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FEED_CARD_LIMIT,
  HOUR_BLOCKS,
  TRANSFER_TOPIC,
  USDC_ADDRESS,
  collapseBursts,
  decodeTransferLogs,
  estimateBlockTime,
  feedTotals,
  joinWatchlist,
} from "../apps/console/src/lib/settlements-feed.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const KNOWN = new Set(["--blocks", "--out", "--watchlist", "--help", "-h"]);
const HELP =
  "usage: settlements-feed-replay.mjs [--blocks N] [--out FILE] [--watchlist FILE]\n" +
  "  --blocks N      window length in blocks (default 1800 = ~1 hour at 2 s/block)\n" +
  "  --out FILE      JSON replay (default apps/console/src/lib/settlements-feed-replay.generated.json)\n" +
  "  --watchlist     watched-payTo fixture (default apps/console/src/lib/payto-watchlist.generated.json)\n" +
  "exit: 0 written · 2 RPC/unreadable · 10 empty window · 64 usage";

if (argv.includes("--help") || argv.includes("-h")) {
  console.log(HELP);
  process.exit(0);
}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--") && !KNOWN.has(argv[i])) {
    console.error(`settlements-feed-replay: unknown option ${argv[i]}`);
    process.exit(64);
  }
}
const blocks = Number(value("--blocks") ?? HOUR_BLOCKS);
if (!Number.isInteger(blocks) || blocks <= 0 || blocks > 100_000) {
  console.error("settlements-feed-replay: --blocks must be an integer in 1..100000");
  process.exit(64);
}
const OUT = resolve(process.cwd(), value("--out") ?? join(ROOT, "apps/console/src/lib/settlements-feed-replay.generated.json"));
const WATCHLIST = resolve(process.cwd(), value("--watchlist") ?? join(ROOT, "apps/console/src/lib/payto-watchlist.generated.json"));

let watchlist;
try {
  watchlist = JSON.parse(readFileSync(WATCHLIST, "utf8"));
} catch (error) {
  console.error(`settlements-feed-replay: cannot read the watchlist at ${WATCHLIST}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
if (!Array.isArray(watchlist.addresses) || watchlist.addresses.length === 0) {
  console.error("settlements-feed-replay: the watchlist holds no addresses");
  process.exit(2);
}

/**
 * Transport copy of `settlements-rpc-core.ts` for Node, because the runtime module imports
 * its sibling extensionlessly (the Next bundler resolves that, plain Node does not). The
 * decode/join/collapse above is imported, not copied — that is the part this fixture is
 * evidence for; this is only the JSON-RPC loop and cannot change a card.
 */
const ENDPOINTS = ["https://mainnet.base.org", "https://base-rpc.publicnode.com", "https://base.drpc.org", "https://1rpc.io/base"];
const CHUNK = 50;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function post(endpoint, method, params) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(`${endpoint}: ${body.error.message ?? "JSON-RPC error"}`);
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

let anchor;
try {
  const head = await call("eth_getBlockByNumber", ["latest", false]);
  anchor = { block: Number(head.result?.number), timestamp: Number(head.result?.timestamp) };
  if (!Number.isSafeInteger(anchor.block) || !Number.isSafeInteger(anchor.timestamp)) throw new Error("latest block has no number/timestamp");
} catch (error) {
  console.error(`settlements-feed-replay: cannot read the latest block: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const toBlock = anchor.block;
const fromBlock = toBlock - blocks + 1;
const result = { logs: [], endpoint: null, chunks: 0, failedChunks: 0 };
for (let start = fromBlock; start <= toBlock; start += CHUNK) {
  const end = Math.min(start + CHUNK - 1, toBlock);
  result.chunks += 1;
  try {
    const chunk = await call("eth_getLogs", [
      { address: USDC_ADDRESS, fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}`, topics: [TRANSFER_TOPIC] },
    ]);
    if (!Array.isArray(chunk.result)) throw new Error("eth_getLogs returned no array");
    result.logs.push(...chunk.result);
    result.endpoint = chunk.endpoint;
  } catch {
    result.failedChunks += 1;
  }
  if (start + CHUNK <= toBlock) await sleep(250);
}
if (!result.endpoint) {
  console.error("settlements-feed-replay: every RPC endpoint refused every chunk");
  process.exit(2);
}

const decoded = decodeTransferLogs(result.logs);
const transfers = joinWatchlist(decoded, watchlist, anchor);
const cards = collapseBursts(transfers);
const totals = feedTotals(transfers, cards);
if (transfers.length === 0) {
  console.error(`settlements-feed-replay: ${result.logs.length} logs in ${fromBlock}..${toBlock}, none to a watched payTo`);
  process.exit(10);
}

const replay = {
  schema: "paystage-settlements-feed-replay/v1",
  generatedAt: new Date().toISOString(),
  label: "replay, not live",
  network: "eip155:8453",
  asset: { symbol: "USDC", address: USDC_ADDRESS, decimals: 6 },
  transferTopic: TRANSFER_TOPIC,
  window: {
    fromBlock,
    toBlock,
    blocks,
    from: estimateBlockTime(fromBlock, anchor),
    to: new Date(anchor.timestamp * 1000).toISOString(),
  },
  rpc: { endpoint: result.endpoint, chunks: result.chunks, failedChunks: result.failedChunks },
  counts: {
    logs: result.logs.length,
    decoded: decoded.length,
    joined: transfers.length,
    cards: cards.length,
    burstCards: cards.filter((card) => card.kind === "burst").length,
    rendered: Math.min(cards.length, FEED_CARD_LIMIT),
  },
  totals,
  /** The same cap the page renders; the totals above still count every transfer. */
  cards: cards.slice(0, FEED_CARD_LIMIT),
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(replay)}\n`);
const bytes = Buffer.byteLength(JSON.stringify(replay));
console.log(
  `settlements-feed-replay: ${transfers.length} watched transfers → ${cards.length} cards ` +
    `(${replay.counts.burstCards} burst) · ${(bytes / 1024).toFixed(0)} KB · ${result.endpoint} · ${fromBlock}..${toBlock}`,
);

/**
 * The transport half of the #638 feed: `eth_getLogs` over a block range, one filter and no
 * address list, chunked and rotated across free public Base endpoints.
 *
 * Kept free of `server-only` and of the watchlist so the replay generator can import the
 * same code the page runs. The server wrapper (`settlements-rpc.ts`) adds the cache and the
 * replay fallback; this module knows only how to talk JSON-RPC.
 *
 * Range strategy: Base is 2 s/block, so an hour is `latest - 1,800`. We ask for USDC
 * `Transfer` logs once per 50-block chunk (36 calls cold) and never pass the watched
 * addresses as a topic filter and never issue a request per address. That limit is the
 * point of the row: the join is local.
 */
import { TRANSFER_TOPIC, USDC_ADDRESS, type RawLog } from "./settlements-feed";

export const RPC_ENDPOINTS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://base.drpc.org",
  "https://1rpc.io/base",
] as const;

export const CHUNK_BLOCKS = 100;
/** Four chunks in flight: a cold hour is a few seconds instead of ~35 s sequential. */
export const CHUNK_CONCURRENCY = 4;
const CALL_TIMEOUT_MS = 30_000;

export interface RpcAnchor {
  block: number;
  timestamp: number;
}

export interface LogsFetch {
  logs: RawLog[];
  /** The endpoint that served logs, or null when every endpoint refused every chunk. */
  endpoint: string | null;
  chunks: number;
  failedChunks: number;
  /** True when at least one chunk failed — the window shown is a partial hour. */
  partial: boolean;
}

class RpcError extends Error {}

async function post(endpoint: string, method: string, params: unknown[]): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
  } catch (error) {
    throw new RpcError(`${endpoint}: ${method}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new RpcError(`${endpoint}: ${method}: HTTP ${response.status}`);
  let body: { result?: unknown; error?: { message?: string; code?: number } };
  try {
    body = (await response.json()) as typeof body;
  } catch (error) {
    throw new RpcError(`${endpoint}: ${method}: response is not JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (body.error) {
    throw new RpcError(`${endpoint}: ${method}: ${body.error.message ?? "JSON-RPC error"}${body.error.code ? ` (${body.error.code})` : ""}`);
  }
  if (!("result" in body)) throw new RpcError(`${endpoint}: ${method}: response has no result`);
  return body.result;
}

/** One call, rotated across the endpoints in order; returns which endpoint answered. */
async function call(method: string, params: unknown[]): Promise<{ result: unknown; endpoint: string }> {
  const errors: string[] = [];
  for (const endpoint of RPC_ENDPOINTS) {
    try {
      return { result: await post(endpoint, method, params), endpoint };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new RpcError(errors.join(" | "));
}

/**
 * **Measure the block time instead of assuming it (#728).** Two anchors a thousand blocks apart give the seconds per block, which is
 * what converts "the last hour" into a block range. A chain that speeds up or slows down changes this number, and a hard-coded one
 * silently changes the meaning of the label.
 */
export function blockSecondsBetween(newer: RpcAnchor, older: RpcAnchor): number {
  const blocks = newer.block - older.block;
  const seconds = newer.timestamp - older.timestamp;
  if (!(blocks > 0) || !(seconds > 0)) return 0;
  return seconds / blocks;
}

/**
 * A block's number and timestamp — the anchor for the window and for block→time. `blocksBehind` fetches an older head instead, which
 * is how the block time is measured (#728).
 */
export async function fetchAnchor(blocksBehind = 0): Promise<{ anchor: RpcAnchor; endpoint: string }> {
  let tag: string | number = "latest";
  if (blocksBehind > 0) {
    const head = (await call("eth_getBlockByNumber", ["latest", false])).result as { number?: string } | null;
    const headNumber = Number(head?.number);
    if (!Number.isFinite(headNumber) || headNumber <= blocksBehind) throw new Error("cannot read a head block to step back from");
    tag = headNumber - blocksBehind;
  }
  const { result, endpoint } = await call("eth_getBlockByNumber", [tag, false]);
  const block = result as { number?: string; timestamp?: string } | null;
  const number = Number(block?.number);
  const timestamp = Number(block?.timestamp);
  if (!Number.isSafeInteger(number) || number <= 0 || !Number.isSafeInteger(timestamp) || timestamp <= 0) {
    throw new RpcError("latest block has no readable number/timestamp");
  }
  return { anchor: { block: number, timestamp }, endpoint };
}

async function getChunk(fromBlock: number, toBlock: number, preferred: string | null): Promise<{ logs: RawLog[]; endpoint: string }> {
  const filter = {
    address: USDC_ADDRESS,
    fromBlock: `0x${fromBlock.toString(16)}`,
    toBlock: `0x${toBlock.toString(16)}`,
    topics: [TRANSFER_TOPIC],
  };
  const order = preferred ? [preferred, ...RPC_ENDPOINTS.filter((url) => url !== preferred)] : [...RPC_ENDPOINTS];
  const errors: string[] = [];
  for (const endpoint of order) {
    try {
      const result = await post(endpoint, "eth_getLogs", [filter]);
      if (!Array.isArray(result)) throw new RpcError(`${endpoint}: eth_getLogs returned no array`);
      return { logs: result as RawLog[], endpoint };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  throw new RpcError(errors.join(" | "));
}

/**
 * Fetch `[fromBlock, toBlock]` in 50-block chunks.
 *
 * A chunk that fails on every endpoint is counted, not fatal: the rest of the window still
 * renders and the result is `partial: true`. The caller decides whether a partial window is
 * better than the labelled replay; a window where **every** chunk failed returns no logs and
 * a null endpoint, which the caller treats as cold.
 */
export async function fetchLogsRange(fromBlock: number, toBlock: number): Promise<LogsFetch> {
  if (!Number.isSafeInteger(fromBlock) || !Number.isSafeInteger(toBlock) || fromBlock <= 0 || toBlock < fromBlock) {
    throw new RpcError(`invalid range ${fromBlock}..${toBlock}`);
  }
  const tasks: Array<[number, number]> = [];
  for (let start = fromBlock; start <= toBlock; start += CHUNK_BLOCKS) {
    tasks.push([start, Math.min(start + CHUNK_BLOCKS - 1, toBlock)]);
  }
  const logs: RawLog[] = [];
  /** Every worker keeps the endpoint that last served it, so one bad endpoint costs one call. */
  let endpoint: string | null = null;
  let failedChunks = 0;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CHUNK_CONCURRENCY, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const [start, end] = tasks[cursor++];
      try {
        const chunk = await getChunk(start, end, endpoint);
        logs.push(...chunk.logs);
        endpoint = chunk.endpoint;
      } catch {
        failedChunks += 1;
      }
    }
  });
  await Promise.all(workers);
  return { logs, endpoint, chunks: tasks.length, failedChunks, partial: failedChunks > 0 };
}

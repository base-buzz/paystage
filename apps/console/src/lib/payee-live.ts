/**
 * The live half of `/p/<payee>` (#1074): one bounded `eth_getLogs` read of USDC transfers to a payee.
 *
 * The design (`docs/plan/board-scan-view.md`) allows **per-payee** live reads and refuses a global feed.
 * Three properties make that safe, and each has a test:
 *
 *  1. **timeout** — the whole lookup (head + logs) runs under one deadline. A node that never answers
 *     produces `status: "failed"` with a reason, never a hang and never an empty list.
 *  2. **cache** — a successful read is held per payee for a short window, so a searched page costs one
 *     RPC pair, not one per visit.
 *  3. **rate limit** — cache misses are counted per process; past the ceiling the lookup fails fast
 *     with `rateLimited: true` and makes no RPC call. This is a bound, not a promise of uptime.
 *
 * A failed lookup returns `transfers: null`, not `[]`. The page can therefore render failure and an
 * empty window as different things; the type makes the mistake hard rather than a code review habit.
 */
import { USDC_ADDRESS, TRANSFER_TOPIC, decodeTransferLogs, DEFAULT_BLOCK_SECONDS } from "@/lib/settlements-feed";
import { RPC_ENDPOINTS } from "@/lib/settlements-rpc-core";

/** How far back one live read looks. Bounded, stated on the page, never a global feed. */
export const LIVE_WINDOW_BLOCKS = 2_000;
/** The whole lookup, not one RPC call. */
export const LIVE_TIMEOUT_MS = 4_000;
export const LIVE_CACHE_TTL_MS = 60_000;
/** Cache misses allowed in one window per server process. A warm page costs one pair, not one per visit. */
export const LIVE_RATE_LIMIT_MAX = 6;
export const LIVE_RATE_LIMIT_WINDOW_MS = 60_000;
/** Rows rendered; the count above the table still names every transfer in the window. */
export const LIVE_TRANSFER_LIMIT = 100;

const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;
const ZERO_ADDRESS = /^0x0{40}$/;

export interface LiveTransfer {
  tx: string;
  block: number;
  payer: string;
  amountUsd: number;
}

export interface LiveWindow {
  fromBlock: number;
  toBlock: number;
  blocks: number;
  /** Approximate seconds from the dated block-time fallback; the block numbers are the exact window. */
  approxSeconds: number;
}

export interface PayeeLiveLookup {
  status: "live" | "failed";
  reason: string | null;
  /** The read time, ISO. */
  readAt: string;
  cached: boolean;
  rateLimited: boolean;
  /** Null on failure: an unreachable node has no window. */
  window: LiveWindow | null;
  endpoint: string | null;
  /** Null on failure — never `[]`, so a failed read cannot be mistaken for an empty one. */
  transfers: LiveTransfer[] | null;
  totalInWindow: number | null;
  truncated: boolean;
}

export interface LiveLookupOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
  cacheTtlMs?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  endpoints?: readonly string[];
  transferLimit?: number;
}

interface CacheEntry {
  at: number;
  result: PayeeLiveLookup;
}

interface LiveState {
  cache: Map<string, CacheEntry>;
  misses: number[];
}

const state: LiveState = { cache: new Map(), misses: [] };

/** Exported for a test or an operator reset; no production caller needs it. */
export function resetPayeeLiveLookupState(): void {
  state.cache.clear();
  state.misses.length = 0;
}

class RpcError extends Error {}

async function post(
  endpoint: string,
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal,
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

async function call(
  method: string,
  params: unknown[],
  fetchImpl: typeof fetch,
  signal: AbortSignal,
  endpoints: readonly string[],
): Promise<{ result: unknown; endpoint: string }> {
  const errors: string[] = [];
  for (const endpoint of endpoints) {
    try {
      return { result: await post(endpoint, method, params, fetchImpl, signal), endpoint };
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
      if (signal.aborted) throw new RpcError(errors.join(" | "));
    }
  }
  throw new RpcError(errors.join(" | "));
}

/**
 * A single deadline over the whole lookup. The abort is for the transport; the race is what makes a
 * fetch implementation that ignores its signal still bounded.
 */
async function withDeadline<T>(work: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`timed out after ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    // The losing branch may reject after the race settles; it must not become an unhandled rejection.
    work.catch(() => undefined);
  }
}

function failed(now: number, reason: string, rateLimited = false): PayeeLiveLookup {
  return {
    status: "failed",
    reason,
    readAt: new Date(now).toISOString(),
    cached: false,
    rateLimited,
    window: null,
    endpoint: null,
    transfers: null,
    totalInWindow: null,
    truncated: false,
  };
}

function rateLimitedFailure(now: number, max: number, windowMs: number): PayeeLiveLookup {
  return failed(
    now,
    `rate limited: ${max} live lookups per ${Math.round(windowMs / 1000)} s per server process; no RPC call was made`,
    true,
  );
}

/**
 * Read the last `LIVE_WINDOW_BLOCKS` for one payee. Never throws: every failure is a labelled result.
 */
export async function readPayeeLiveLookup(address: string, options: LiveLookupOptions = {}): Promise<PayeeLiveLookup> {
  const now = options.now?.() ?? Date.now();
  const timeoutMs = options.timeoutMs ?? LIVE_TIMEOUT_MS;
  const cacheTtlMs = options.cacheTtlMs ?? LIVE_CACHE_TTL_MS;
  const rateLimitMax = options.rateLimitMax ?? LIVE_RATE_LIMIT_MAX;
  const rateLimitWindowMs = options.rateLimitWindowMs ?? LIVE_RATE_LIMIT_WINDOW_MS;
  const transferLimit = options.transferLimit ?? LIVE_TRANSFER_LIMIT;
  const endpoints = options.endpoints ?? RPC_ENDPOINTS;
  const fetchImpl = options.fetchImpl ?? fetch;

  const clean = address.trim().toLowerCase();
  if (!EVM_ADDRESS.test(clean) || ZERO_ADDRESS.test(clean)) {
    return failed(now, "not a Base (EVM) payee address, so no Base USDC log read can be run");
  }

  const cached = state.cache.get(clean);
  if (cached && now - cached.at < cacheTtlMs) {
    return { ...cached.result, cached: true };
  }

  state.misses = state.misses.filter((at) => now - at < rateLimitWindowMs);
  if (state.misses.length >= rateLimitMax) {
    return rateLimitedFailure(now, rateLimitMax, rateLimitWindowMs);
  }
  state.misses.push(now);

  const controller = new AbortController();
  try {
    const result = await withDeadline(
      (async (): Promise<PayeeLiveLookup> => {
        const head = await call("eth_blockNumber", [], fetchImpl, controller.signal, endpoints);
        const toBlock = Number.parseInt(String(head.result), 16);
        if (!Number.isSafeInteger(toBlock) || toBlock <= 0) {
          throw new RpcError(`head block is not a readable number (${String(head.result)})`);
        }
        const fromBlock = Math.max(1, toBlock - LIVE_WINDOW_BLOCKS + 1);
        const payeeTopic = `0x${"0".repeat(24)}${clean.slice(2)}`;
        const logs = await call(
          "eth_getLogs",
          [
            {
              address: USDC_ADDRESS,
              fromBlock: `0x${fromBlock.toString(16)}`,
              toBlock: `0x${toBlock.toString(16)}`,
              topics: [TRANSFER_TOPIC, null, payeeTopic],
            },
          ],
          fetchImpl,
          controller.signal,
          endpoints,
        );
        if (!Array.isArray(logs.result)) throw new RpcError("eth_getLogs returned no array");
        const decoded = decodeTransferLogs(logs.result).filter((transfer) => transfer.to === clean);
        const transfers = decoded
          .sort((a, b) => b.block - a.block || b.logIndex - a.logIndex)
          .map((transfer) => ({ tx: transfer.tx, block: transfer.block, payer: transfer.from, amountUsd: transfer.amountUsdc }));
        return {
          status: "live",
          reason:
            transfers.length === 0
              ? "the node answered; no USDC transfer to this payee in this block window"
              : null,
          readAt: new Date(now).toISOString(),
          cached: false,
          rateLimited: false,
          window: {
            fromBlock,
            toBlock,
            blocks: toBlock - fromBlock + 1,
            approxSeconds: (toBlock - fromBlock + 1) * DEFAULT_BLOCK_SECONDS,
          },
          endpoint: logs.endpoint,
          transfers: transfers.slice(0, transferLimit),
          totalInWindow: transfers.length,
          truncated: transfers.length > transferLimit,
        };
      })(),
      timeoutMs,
      controller,
    );
    state.cache.set(clean, { at: now, result });
    state.cache = new Map([...state.cache].slice(-128));
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return failed(now, /timed out/i.test(message) ? `the live lookup timed out after ${timeoutMs} ms` : `the live lookup failed: ${message}`);
  }
}

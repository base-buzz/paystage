/**
 * #734: the arena's live half on Base mainnet — block height plus the newest USDC `Transfer` logs, from JSON-RPC.
 *
 * The row's done-when asks for three things this module is responsible for:
 *
 *  1. **a block height that advances**, read with `eth_blockNumber` and cached for two seconds server-side so a page
 *     polling every three seconds cannot become a block-height stampede;
 *  2. **new settlements since a cursor**, read with `eth_getLogs` over Base's USDC contract and decoded to
 *     `{ payer, payee, amountAtomic, txHash, block, logIndex }`;
 *  3. **a seller named only when the payee is in the committed registry** — the chain's Transfer carries payer/payee/
 *     amount only, so the join is ours, and an unmatched payee stays `unknown` with the reason printed on the page.
 *
 * Transport is a short poll, not SSE or a WebSocket/DO fan-out: the console is a request-scoped Worker page, a poll
 * with a cursor is stateless and degrades to one honest `503`, and a hibernating Durable Object is new infrastructure
 * the row does not need. `docs/decisions.md` records the alternative.
 *
 * The RPC URL is `PAYSTAGE_RPC_URL` when set and the public Base endpoint otherwise. **The URL is never echoed** in a
 * response, an error or a log — the environment value may carry a provider key.
 */
import { labelAddresses } from "@/lib/arena";
import { directoryPayees } from "@/lib/board-model";
import { formatAtomicUsdc, type LiveSettlement, type LiveProvenance } from "@/lib/arena-live";
import { marketSellers } from "@/lib/listings";
import { EXCLUDED_ADDRESSES } from "@/lib/market-organic";

/** Base mainnet USDC. A Transfer from any other contract is not a settlement the arena scores. */
export const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

/** The ERC-20 `Transfer(address,address,uint256)` topic. */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/** USDC has six decimals on Base; the log carries an integer. */
export const USDC_DECIMALS = 6;

/**
 * Public Base mainnet endpoint. The measured run used our own key through `PAYSTAGE_RPC_URL`, and a configured
 * deployment should too. This default was probed on 2026-12-11: `https://mainnet.base.org` answers
 * `eth_blockNumber` but rejects `eth_getLogs` with `request limit reached`, while `base-rpc.publicnode.com`
 * serves the same Transfer-log query. A keyless deployment therefore still gets a live strip instead of
 * permanently degrading on a 503.
 */
export const DEFAULT_BASE_RPC = "https://base-rpc.publicnode.com";

/** Two seconds is the row's own budget: long enough to spare the RPC, short enough that a block still advances visibly. */
export const BLOCK_CACHE_MS = 2_000;

/** How far back a cold client may look. A cursor older than this is clamped rather than allowed to scan for minutes. */
export const MAX_LOOKBACK_BLOCKS = 120;

/** The first poll reads a short recent window and renders at most this many newest transfers. 6 (was 12): the cold
 * window is the biggest log scan a poll ever makes, and half the range halves the chance of an Alchemy 429 on a page. */
export const FIRST_WINDOW_BLOCKS = 6;

/** The one-time fallback RPC when the configured URL errors or answers 429 (gb, 2026-12-19 — the Alchemy rate-limit fix).
 * It is the same keyless public endpoint the module already defaults to; a second failure degrades with a 503. */
export const FALLBACK_BASE_RPC = "https://base-rpc.publicnode.com";

/** How long one read is shared by every open page polling the same cursor: half a block is enough to turn a 3-second poll
 * stampede back into one call. Keyed by (rpcUrl, since); a different cursor is a different read. */
export const STREAM_CACHE_MS = 3_000;

/** The most settlements one response carries. A poll every three seconds never needs more. */
export const MAX_RETURN_SETTLEMENTS = 12;

/** The RPC call budget. Beyond this the endpoint fails so the page can degrade instead of hanging. */
export const RPC_TIMEOUT_MS = 2_500;

/** The RPC URL, from the environment with the public default. Never returned to a caller. */
export function baseRpcUrl(
  env: { PAYSTAGE_RPC_URL?: string | undefined } = process.env as { PAYSTAGE_RPC_URL?: string | undefined },
): string {
  const configured = env.PAYSTAGE_RPC_URL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_BASE_RPC;
}

/** The single JSON-RPC log shape this module reads. Other fields are ignored. */
export interface RpcLog {
  address?: string;
  topics?: unknown;
  data?: unknown;
  blockNumber?: unknown;
  transactionHash?: unknown;
  logIndex?: unknown;
}

export interface ParsedCursor {
  block: number;
  /** The log index **-1** means "the whole of `block` has been scanned", so a log at index 0 is still new. */
  index: number;
}

/** `8123456:3` — a cursor is the block and the last log index consumed in it. */
export function makeCursor(block: number, index: number): string {
  return `${Math.max(0, Math.trunc(block))}:${Math.trunc(index)}`;
}

export function parseCursor(raw: string | null | undefined): ParsedCursor | null {
  if (!raw) return null;
  const match = /^(-?\d+):(-?\d+)$/.exec(raw.trim());
  if (!match) return null;
  const block = Number(match[1]);
  const index = Number(match[2]);
  if (!Number.isSafeInteger(block) || block < 0 || !Number.isSafeInteger(index)) return null;
  return { block, index };
}

/** `0x000…<20-byte address>` → the lower-case address, or `null` when the topic is not an address. */
export function topicAddress(topic: unknown): string | null {
  if (typeof topic !== "string") return null;
  const match = /^0x0{24}([0-9a-fA-F]{40})$/.exec(topic.trim());
  return match ? `0x${match[1].toLowerCase()}` : null;
}

/**
 * Decode one ERC-20 Transfer log into the fields the arena uses. Returns `null` for anything that is not a well-formed
 * USDC transfer — a malformed log is dropped, never guessed at.
 */
export function decodeTransferLog(
  log: RpcLog,
): Omit<LiveSettlement, "seller" | "sellerUrl" | "provenance"> | null {
  if (typeof log.address === "string" && log.address.toLowerCase() !== BASE_USDC) return null;
  if (!Array.isArray(log.topics) || log.topics.length !== 3) return null;
  if (typeof log.topics[0] !== "string" || log.topics[0].toLowerCase() !== TRANSFER_TOPIC) return null;

  const payer = topicAddress(log.topics[1]);
  const payee = topicAddress(log.topics[2]);
  if (!payer || !payee) return null;

  if (typeof log.data !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(log.data.trim())) return null;
  let amountAtomic: bigint;
  try {
    amountAtomic = BigInt(log.data);
  } catch {
    return null;
  }
  if (amountAtomic <= 0n) return null;

  if (typeof log.blockNumber !== "string" || typeof log.transactionHash !== "string") return null;
  const block = Number.parseInt(log.blockNumber, 16);
  const logIndex = typeof log.logIndex === "string" ? Number.parseInt(log.logIndex, 16) : 0;
  if (!Number.isSafeInteger(block) || block < 0 || !Number.isSafeInteger(logIndex) || logIndex < 0) return null;
  if (!/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) return null;

  return {
    id: `${block}:${logIndex}`,
    payer,
    payee,
    amountAtomic: amountAtomic.toString(),
    amountUsdc: formatAtomicUsdc(amountAtomic.toString()),
    txHash: log.transactionHash.toLowerCase(),
    block,
    logIndex,
  };
}

/**
 * The committed registry, as an address index.
 *
 * It is the same population the arena ranks: settled market sellers (from the committed listings snapshot) joined to
 * the payees our probe recorded (the committed directory), with facilitator settlement addresses excluded exactly as
 * `deriveMarket` excludes them from the ranked rows. A payee outside this map is not named.
 */
export interface ArenaRegistry {
  hostByPayee: Map<string, string>;
  controlled: Map<string, Set<string>>;
}

let registryCache: ArenaRegistry | null = null;

export function committedRegistry(): ArenaRegistry {
  if (registryCache) return registryCache;
  const payeesByHost = directoryPayees();
  const hostByPayee = new Map<string, string>();
  const controlled = new Map<string, Set<string>>();
  for (const seller of marketSellers()) {
    const host = seller.host.toLowerCase();
    const payees = (payeesByHost.get(host) ?? [])
      .map((payee) => payee.trim().toLowerCase())
      .filter((payee) => payee.length > 0 && !EXCLUDED_ADDRESSES.has(payee));
    if (payees.length === 0) continue;
    const own = new Set(payees);
    for (const payee of payees) {
      if (!hostByPayee.has(payee)) hostByPayee.set(payee, host);
      controlled.set(payee, own);
    }
  }
  registryCache = { hostByPayee, controlled };
  return registryCache;
}

/** Test hook: forget the registry and the cached block height so a fixture can start from a known state. */
export function resetArenaStreamCacheForTest(): void {
  registryCache = null;
  blockCache = null;
  streamCache.clear();
}

interface BlockCacheEntry {
  url: string;
  at: number;
  block: number;
}

let blockCache: BlockCacheEntry | null = null;

type StreamResult = ArenaStreamRead | ArenaStreamUnavailable;

interface StreamCacheEntry {
  at: number;
  promise: Promise<StreamResult>;
}

/** Single-flight read cache: concurrent polls for the same (rpcUrl, since) share one in-flight read; a settled read is
 * reused for STREAM_CACHE_MS. */
const streamCache = new Map<string, StreamCacheEntry>();

export type RpcFailure = "rpc_unreachable" | "rpc_error";

export interface ArenaStreamRead {
  ok: true;
  /** The chain height at read time. */
  block: number;
  cursor: string;
  /** Newest first; only settlements after the supplied cursor. */
  settlements: LiveSettlement[];
  window: { fromBlock: number; toBlock: number };
  /** How many Transfer logs the RPC returned before cursor filtering, so the read is auditable. */
  scannedLogs: number;
}

export type ArenaStreamUnavailable = {
  ok: false;
  reason: RpcFailure;
  detail: string;
};

export interface ReadArenaStreamOptions {
  since?: string | null;
  now?: number;
  rpcUrl?: string;
  fetchImpl?: typeof fetch;
  registry?: ArenaRegistry;
}

function hex(value: number): string {
  return `0x${value.toString(16)}`;
}

function isAbort(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    ("name" in error && (error as { name?: unknown }).name === "AbortError")
  );
}

async function rpcCall(
  method: string,
  params: unknown[],
  url: string,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("rpc_http_error");
  const payload = (await response.json()) as { result?: unknown; error?: { message?: unknown } };
  if (payload.error) throw new Error("rpc_error_payload");
  return payload.result;
}

async function readBlockNumber(url: string, now: number, fetchImpl: typeof fetch): Promise<number> {
  if (blockCache && blockCache.url === url && now - blockCache.at < BLOCK_CACHE_MS) return blockCache.block;
  const result = await rpcCall("eth_blockNumber", [], url, fetchImpl);
  if (typeof result !== "string") throw new Error("rpc_bad_block");
  const block = Number.parseInt(result, 16);
  if (!Number.isSafeInteger(block) || block < 0) throw new Error("rpc_bad_block");
  blockCache = { url, at: now, block };
  return block;
}

/**
 * Read the chain height and the settlements since `since`.
 *
 * The cursor is over **logs**, not the snapshot: `block:index`. A second call with the first call's cursor returns only
 * logs after that position — and the test that matters asserts it returns nothing when the chain has not moved.
 */
async function readOnce({ url, fetchImpl, registry, since, now }: {
  url: string;
  fetchImpl: typeof fetch;
  registry: ArenaRegistry;
  since: ParsedCursor | null;
  now: number;
}): Promise<ArenaStreamRead | ArenaStreamUnavailable> {
  let block: number;
  try {
    block = await readBlockNumber(url, now, fetchImpl);
  } catch (error) {
    return {
      ok: false,
      reason: isAbort(error) ? "rpc_unreachable" : "rpc_error",
      detail: isAbort(error)
        ? `the Base RPC did not answer within ${RPC_TIMEOUT_MS} ms`
        : "the Base RPC did not return a block height",
    };
  }

  /**
   * A cold client reads a short recent window. A cursor from before the lookback floor is clamped to it, because
   * scanning an arbitrary past is not a poll, and the clamp is visible in `window` rather than silent.
   */
  const floor = Math.max(0, block - MAX_LOOKBACK_BLOCKS);
  const fromBlock = since ? Math.max(since.block, floor) : Math.max(0, block - FIRST_WINDOW_BLOCKS);

  let logs: RpcLog[];
  try {
    const result = await rpcCall(
      "eth_getLogs",
      [{ address: BASE_USDC, fromBlock: hex(fromBlock), toBlock: "latest", topics: [TRANSFER_TOPIC] }],
      url,
      fetchImpl,
    );
    if (!Array.isArray(result)) throw new Error("rpc_bad_logs");
    logs = result as RpcLog[];
  } catch (error) {
    return {
      ok: false,
      reason: isAbort(error) ? "rpc_unreachable" : "rpc_error",
      detail: isAbort(error)
        ? `the Base RPC did not answer within ${RPC_TIMEOUT_MS} ms`
        : "the Base RPC did not return the USDC transfers",
    };
  }

  const decoded: Array<Omit<LiveSettlement, "seller" | "sellerUrl" | "provenance">> = [];
  for (const log of logs) {
    const transfer = decodeTransferLog(log);
    if (transfer) decoded.push(transfer);
  }
  decoded.sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);

  const afterCursor = since
    ? decoded.filter((t) => t.block > since.block || (t.block === since.block && t.logIndex > since.index))
    : decoded;

  const settlements: LiveSettlement[] = afterCursor.slice(0, MAX_RETURN_SETTLEMENTS).map((transfer) => {
    const host = registry.hostByPayee.get(transfer.payee) ?? null;
    const provenance: LiveProvenance = labelAddresses(transfer.payer, transfer.payee, registry.controlled);
    return {
      ...transfer,
      seller: host,
      sellerUrl: host ? `https://${host}` : null,
      provenance,
    };
  });

  /**
   * The cursor names the furthest log actually scanned, not the furthest log returned: a response is truncated for the
   * screen, and a cursor taken from the truncated list would replay the rest on the next poll.
   */
  const newest = decoded[0] ?? null;
  /** `eth_getLogs` may see one more block than `eth_blockNumber` did; the cursor must cover the log, not the stale height. */
  const cursorBlock = Math.max(block, newest?.block ?? 0);
  const cursor = makeCursor(cursorBlock, newest && newest.block === cursorBlock ? newest.logIndex : -1);

  return {
    ok: true,
    block,
    cursor,
    settlements,
    window: { fromBlock, toBlock: cursorBlock },
    scannedLogs: decoded.length,
  };
}

/**
 * Read the chain height and the settlements since `since`.
 *
 * The cursor is over **logs**, not the snapshot: `block:index`. A second call with the first call's cursor returns only
 * logs after that position — and the test that matters asserts it returns nothing when the chain has not moved.
 *
 * Two protections added for the 2026-12-19 Alchemy alert: concurrent polls for the same `(rpcUrl, since)` share one
 * in-flight read and a settled read is reused for STREAM_CACHE_MS; and one `rpc_error` (including an HTTP 429) retries
 * once against the keyless public RPC before the read degrades.
 */
export async function readArenaStream(options: ReadArenaStreamOptions = {}): Promise<ArenaStreamRead | ArenaStreamUnavailable> {
  const now = options.now ?? Date.now();
  const url = options.rpcUrl ?? baseRpcUrl();
  const fetchImpl = options.fetchImpl ?? fetch;
  const registry = options.registry ?? committedRegistry();
  const since = parseCursor(options.since);
  const key = `${url}\u0000${options.since ?? ""}`;

  const cached = streamCache.get(key);
  if (cached && now - cached.at < STREAM_CACHE_MS) return cached.promise;

  const promise = (async () => {
    const first = await readOnce({ url, fetchImpl, registry, since, now });
    if (first.ok || first.reason !== "rpc_error" || url === FALLBACK_BASE_RPC) return first;
    return readOnce({ url: FALLBACK_BASE_RPC, fetchImpl, registry, since, now });
  })();
  streamCache.set(key, { at: now, promise });
  // Bound the map: drop entries older than the reuse window (a page count is small, but this is a long-lived Worker).
  if (streamCache.size > 200) {
    for (const [k, entry] of streamCache) if (now - entry.at >= STREAM_CACHE_MS) streamCache.delete(k);
  }
  return promise;
}

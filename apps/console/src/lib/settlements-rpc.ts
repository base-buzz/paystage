import "server-only";

import watchlistJson from "./payto-watchlist.generated.json";
import replayJson from "./settlements-feed-replay.generated.json";
import {
  blocksForSeconds,
  DEFAULT_BLOCK_SECONDS,
  WINDOW_SECONDS,
  collapseBursts,
  decodeTransferLogs,
  estimateBlockTime,
  joinWatchlist,
  liveFeed,
  replayFeed,
  coldFeed,
  type DecodedTransfer,
  type FeedCard,
  type FeedTotals,
  type FeedWindow,
  type SettlementsFeed,
  type Watchlist,
} from "./settlements-feed";
import { blockSecondsBetween, fetchAnchor, fetchLogsRange, type RpcAnchor } from "./settlements-rpc-core";

/**
 * The board's last-hour read (#638).
 *
 * One `eth_getLogs` walk over the last 1,800 Base blocks, joined locally against the
 * committed watched-payTo fixture. There is no query per address, no paid indexer and no
 * key. The window is cached for a minute and refreshed incrementally: a warm read fetches
 * only the new blocks (about one call a minute), so a continuously warm hour costs ~36
 * calls total, while a cold process pays the 18-chunk cold window once.
 *
 * A read that cannot produce a watched transfer falls back to the committed replay, and
 * the result says `replay, not live` with the window it covers. That label is the product:
 * an empty strip is indistinguishable from a broken RPC, and this feed refuses to be.
 */
const CACHE_TTL_MS = 60_000;
/** After this many blocks the cached ring is stale and the next read refetches the hour. */
const MAX_INCREMENTAL_BLOCKS = 300;
/** A cache older than this is not shown as "live" when a refresh returns nothing. */
const MAX_STALE_LIVE_MS = 5 * 60_000;

export const WATCHLIST = watchlistJson as unknown as Watchlist;
export const SETTLEMENTS_WINDOW_BLOCKS = blocksForSeconds(WINDOW_SECONDS);

interface ReplaySnapshot {
  schema: string;
  generatedAt: string;
  window: FeedWindow;
  rpc?: { endpoint?: string | null };
  totals: FeedTotals;
  cards: FeedCard[];
}

const REPLAY = replayJson as unknown as ReplaySnapshot;

interface CacheEntry {
  at: number;
  anchor: RpcAnchor;
  /** Every decoded transfer in the window, watched or not — pruning and incremental merge need them. */
  decoded: DecodedTransfer[];
  endpoint: string | null;
  feed: SettlementsFeed;
}

let cache: CacheEntry | null = null;

/** Exported for a test or an operator reset; no production caller needs it. */
export function resetSettlementsFeedCache(): void {
  cache = null;
}

function replayResult(reason: string): SettlementsFeed {
  if (!REPLAY || !Array.isArray(REPLAY.cards) || REPLAY.cards.length === 0) {
    return coldFeed(`${reason}; no replay snapshot is committed`);
  }
  return replayFeed(
    {
      generatedAt: REPLAY.generatedAt,
      window: REPLAY.window ?? null,
      sources: REPLAY.rpc?.endpoint ?? null,
      cards: REPLAY.cards,
      totals: REPLAY.totals,
    },
    reason,
  );
}

function windowFor(anchor: RpcAnchor, blockSeconds = DEFAULT_BLOCK_SECONDS): FeedWindow {
  const fromBlock = anchor.block - blocksForSeconds(WINDOW_SECONDS, blockSeconds) + 1;
  return {
    fromBlock,
    toBlock: anchor.block,
    from: estimateBlockTime(fromBlock, anchor),
    to: new Date(anchor.timestamp * 1000).toISOString(),
  };
}

function mergeDecoded(
  base: DecodedTransfer[],
  next: DecodedTransfer[],
  anchor: RpcAnchor,
  blockSeconds = DEFAULT_BLOCK_SECONDS,
): DecodedTransfer[] {
  const floor = anchor.block - blocksForSeconds(WINDOW_SECONDS, blockSeconds) + 1;
  const byKey = new Map<string, DecodedTransfer>();
  for (const transfer of base) {
    if (transfer.block >= floor) byKey.set(`${transfer.tx}:${transfer.logIndex}`, transfer);
  }
  for (const transfer of next) {
    if (transfer.block >= floor) byKey.set(`${transfer.tx}:${transfer.logIndex}`, transfer);
  }
  return [...byKey.values()];
}

/**
 * Read the last hour. Never throws: a transport failure is a `replay` result with the
 * reason attached, because the page must render a labelled fallback, not a stack trace.
 */
export async function readSettlementsFeed(now: number = Date.now()): Promise<SettlementsFeed> {
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.feed;

  let anchor: RpcAnchor;
  try {
    anchor = (await fetchAnchor()).anchor;
  } catch (error) {
    return replayResult(`the RPC did not answer for the latest block (${error instanceof Error ? error.message : String(error)})`);
  }

  /**
   * #728: measure the block time before deciding what "an hour" means. A failed measurement falls back to the dated constant rather
   * than to an assumption about this chain.
   */
  let blockSeconds = DEFAULT_BLOCK_SECONDS;
  try {
    const older = (await fetchAnchor(600)).anchor;
    const measured = blockSecondsBetween(anchor, older);
    if (measured > 0 && measured < 60) blockSeconds = measured;
  } catch {
    /* the fallback constant already carries a date and a source */
  }

  const canIncrement =
    cache !== null && anchor.block >= cache.anchor.block && anchor.block - cache.anchor.block <= MAX_INCREMENTAL_BLOCKS;
  const fromBlock = canIncrement ? cache!.anchor.block + 1 : anchor.block - blocksForSeconds(WINDOW_SECONDS, blockSeconds) + 1;

  /** The chain can return the same head twice; there is nothing new to fetch, so keep the window. */
  if (fromBlock > anchor.block) {
    if (cache) {
      cache.at = now;
      return cache.feed;
    }
    return replayResult("the latest block did not advance and no window is cached");
  }

  let logs;
  try {
    logs = await fetchLogsRange(fromBlock, anchor.block);
  } catch (error) {
    return replayResult(`eth_getLogs failed (${error instanceof Error ? error.message : String(error)})`);
  }

  if (!logs.endpoint) {
    return replayResult("every public RPC endpoint refused the log window");
  }

  const decoded = mergeDecoded(canIncrement ? cache!.decoded : [], decodeTransferLogs(logs.logs), anchor, blockSeconds);
  const transfers = joinWatchlist(decoded, WATCHLIST, anchor);
  const cards = collapseBursts(transfers);
  const window = windowFor(anchor, blockSeconds);
  const endpoint = logs.endpoint;

  if (transfers.length === 0) {
    /** A warm cache is still a real read; show it as live but say it is the last good window. */
    if (cache && now - cache.at < MAX_STALE_LIVE_MS && cache.feed.mode === "live" && cache.feed.totals.transfers > 0) {
      /** Re-derive from the cached transfers so totals stay consistent with the cards. */
      const cachedDecoded = mergeDecoded(cache.decoded, [], anchor);
      const cachedTransfers = joinWatchlist(cachedDecoded, WATCHLIST, anchor);
      const fallback = liveFeed(
        cachedTransfers,
        collapseBursts(cachedTransfers),
        cache.feed.window ?? window,
        { partial: true, endpoint: cache.endpoint },
      );
      fallback.reason = "no new watched transfer in this block window; showing the last good live window";
      cache = { at: now, anchor, decoded: cachedDecoded, endpoint, feed: fallback };
      return fallback;
    }
    return replayResult("the last hour held no watched USDC transfer");
  }

  const feed = liveFeed(transfers, cards, window, { partial: logs.partial, endpoint });
  if (logs.partial) feed.reason = `${logs.failedChunks} of ${logs.chunks} log chunks did not answer; the hour shown is partial`;
  cache = { at: now, anchor, decoded, endpoint, feed };
  return feed;
}

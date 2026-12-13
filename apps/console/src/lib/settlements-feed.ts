/**
 * The last-hour RPC feed (#638) — the pure half.
 *
 * The board already ranks the 24-hour index. This module derives a **last-hour** strip from
 * raw USDC `Transfer` logs on Base mainnet: decode the log, join `to` against the committed
 * watched-payTo fixture in memory, then collapse a >10-in-10s run from one address into a
 * single `×N` card. Nothing here calls the network, so every rule below is testable with
 * literals.
 *
 * Two invariants the tests hold:
 *
 *  1. the join is local — one `Map` keyed by lowercase payTo, so the cost is the number of
 *     logs, never the number of watched addresses;
 *  2. a burst is one card only when more than `BURST_THRESHOLD` transfers from the same
 *     payTo land inside `BURST_WINDOW_BLOCKS` blocks (10 s at Base's 2 s block time). Ten
 *     transfers are ten cards; eleven are one card with `count: 11`.
 *
 * Amounts are strings of USDC atomic units (6 decimals) alongside a `number` for display.
 * The conversion is done once, at decode, so the page never re-rounds a total.
 */

/** USDC on Base mainnet — the only asset this feed reads. */
export const USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** keccak256("Transfer(address,address,uint256)") */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const USDC_DECIMALS = 6;

/**
 * **A block count is not a duration (#728).** This file used to assume 2 s blocks, which made "the last hour" 1,800 blocks — and
 * Base now produces a block roughly every **0.2 s**, so 1,800 blocks is about **six minutes**. Measured on 2026-12-03 with the
 * timestamp walk in `#673`: 3,024,000 blocks spanned seven days, not the 302,400 a 2 s assumption predicts.
 *
 * So the window is computed from seconds and a block time, and the block time is **measured at runtime** rather than assumed
 * here. This constant is only the fallback when a measurement cannot be taken, and it carries the date it was read.
 */
export const DEFAULT_BLOCK_SECONDS = 0.2;
/** 10 s of transfers from one payTo is one card; expressed in seconds, then converted. */
export const BURST_WINDOW_SECONDS = 10;
export const BURST_THRESHOLD = 10;
/** The window the page claims, in seconds. */
export const WINDOW_SECONDS = 3_600;

/** Blocks in a duration at a measured block time — at least one, and rounded up so the window never undershoots. */
export function blocksForSeconds(seconds: number, blockSeconds = DEFAULT_BLOCK_SECONDS): number {
  const perBlock = Number.isFinite(blockSeconds) && blockSeconds > 0 ? blockSeconds : DEFAULT_BLOCK_SECONDS;
  return Math.max(1, Math.ceil(seconds / perBlock));
}

/** Kept for callers that imported the old names; both are now derived rather than asserted. */
export const BLOCK_SECONDS = DEFAULT_BLOCK_SECONDS;
export const BURST_WINDOW_BLOCKS = blocksForSeconds(BURST_WINDOW_SECONDS);
export const HOUR_BLOCKS = blocksForSeconds(WINDOW_SECONDS);
/** The page renders this many cards; the totals still count every transfer. */
export const FEED_CARD_LIMIT = 40;

/** The label the replay path must render — part of the done-when, not decoration. */
export const REPLAY_LABEL = "replay, not live";
export const LIVE_LABEL = "live";
export const COLD_LABEL = "cold window";

export interface WatchEntry {
  payTo: string;
  host: string;
  name: string | null;
  hostCount: number;
  hosts: string[];
  transfers7d: number;
  cheapestUsd: number | null;
}

export interface Watchlist {
  schema: string;
  generatedAt: string;
  header?: string;
  network: string;
  asset: string;
  addresses: WatchEntry[];
}

/** The subset of an `eth_getLogs` log this module reads. */
export interface RawLog {
  address?: string;
  topics?: string[];
  data?: string;
  blockNumber?: string | number;
  transactionHash?: string;
  logIndex?: string | number;
  removed?: boolean;
}

export interface DecodedTransfer {
  tx: string;
  logIndex: number;
  block: number;
  from: string;
  /** Lowercase, so the join key needs no normalisation on each log. */
  to: string;
  amountAtomic: string;
  amountUsdc: number;
}

export interface FeedTransfer extends DecodedTransfer {
  payTo: string;
  seller: string;
  sellerName: string | null;
  sellerHosts: number;
  listedPriceUsd: number | null;
  /** Estimated from the latest block's timestamp; the card always shows the block too. */
  at: string | null;
}

export type FeedCardKind = "single" | "burst";

export interface FeedCard {
  kind: FeedCardKind;
  payTo: string;
  seller: string;
  sellerName: string | null;
  /** The seller's cheapest listed price at snapshot time, for context beside the amount paid. */
  listedPriceUsd: number | null;
  /** Lowercase buyer address for a single transfer; null when a burst has several buyers. */
  buyer: string | null;
  buyerCount: number;
  /** Sum of every transfer the card represents. */
  amountUsdc: number;
  amountAtomic: string;
  count: number;
  block: number;
  lastBlock: number;
  tx: string;
  logIndex: number;
  at: string | null;
  /** The block-time label is an estimate; the block number is exact. */
  timeEstimated: boolean;
}

export interface FeedTotals {
  transfers1h: number;
  cards: number;
  usdc: number;
  addresses: number;
  buyers: number;
}

export interface FeedWindow {
  fromBlock: number;
  toBlock: number;
  from: string | null;
  to: string | null;
}

export interface SettlementsFeed {
  mode: "live" | "replay" | "cold";
  label: string;
  reason: string | null;
  window: FeedWindow | null;
  cards: FeedCard[];
  totals: FeedTotals;
  /** Present only when `mode === "replay"`: the committed snapshot the cards came from. */
  replay: { generatedAt: string; window: FeedWindow | null; sources: string | null } | null;
  /** True when some chunks failed but enough answered to render a labelled partial window. */
  partial: boolean;
  /** The public RPC endpoint that served the logs, for the method line. */
  endpoint: string | null;
}

const ADDRESS_TOPIC = /^0x[0-9a-f]{64}$/;
const TX_HASH = /^0x[0-9a-f]{64}$/;

function topicAddress(topic: string | undefined): string | null {
  if (typeof topic !== "string" || !ADDRESS_TOPIC.test(topic)) return null;
  const body = topic.slice(2 + 24);
  if (!/^[0-9a-f]{40}$/.test(body)) return null;
  return `0x${body}`;
}

/** Decode one raw log, or `null` when it is not a live USDC Transfer. */
export function decodeTransferLog(log: RawLog): DecodedTransfer | null {
  if (!log || log.removed) return null;
  if (typeof log.address !== "string" || log.address.toLowerCase() !== USDC_ADDRESS.toLowerCase()) return null;
  const topics = log.topics;
  if (!Array.isArray(topics) || topics.length < 3) return null;
  if (topics[0]?.toLowerCase() !== TRANSFER_TOPIC) return null;
  const from = topicAddress(topics[1]);
  const to = topicAddress(topics[2]);
  if (!from || !to) return null;
  const data = log.data;
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(data)) return null;
  const atomic = BigInt(data);
  if (atomic <= 0n) return null;
  const tx = typeof log.transactionHash === "string" ? log.transactionHash.toLowerCase() : "";
  if (!TX_HASH.test(tx)) return null;
  const block = Number(log.blockNumber);
  const logIndex = Number(log.logIndex);
  if (!Number.isSafeInteger(block) || block <= 0) return null;
  if (!Number.isSafeInteger(logIndex) || logIndex < 0) return null;
  return {
    tx,
    logIndex,
    block,
    from,
    to,
    amountAtomic: atomic.toString(),
    amountUsdc: Number(atomic) / 10 ** USDC_DECIMALS,
  };
}

/** Decode a batch and drop everything that is not a live USDC Transfer. */
export function decodeTransferLogs(logs: RawLog[]): DecodedTransfer[] {
  const decoded: DecodedTransfer[] = [];
  for (const log of logs) {
    const transfer = decodeTransferLog(log);
    if (transfer) decoded.push(transfer);
  }
  return decoded;
}

/** A block-time estimate from one trusted anchor (the latest block) and the 2 s block time. */
export function estimateBlockTime(block: number, anchor: { block: number; timestamp: number } | null): string | null {
  if (!anchor || !Number.isFinite(anchor.timestamp)) return null;
  const seconds = anchor.timestamp - (anchor.block - block) * BLOCK_SECONDS;
  if (!Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000).toISOString();
}

/**
 * The local join. Build the lookup once and walk the logs once — no request per address,
 * and a log to an address outside the watched set is dropped here, not counted.
 */
export function joinWatchlist(
  transfers: DecodedTransfer[],
  watchlist: Watchlist,
  anchor: { block: number; timestamp: number } | null = null,
): FeedTransfer[] {
  const watched = new Map<string, WatchEntry>();
  for (const entry of watchlist.addresses) watched.set(entry.payTo.toLowerCase(), entry);
  const joined: FeedTransfer[] = [];
  for (const transfer of transfers) {
    const entry = watched.get(transfer.to);
    if (!entry) continue;
    joined.push({
      ...transfer,
      payTo: entry.payTo,
      seller: entry.host,
      sellerName: entry.name ?? null,
      sellerHosts: entry.hostCount,
      listedPriceUsd: entry.cheapestUsd,
      at: estimateBlockTime(transfer.block, anchor),
    });
  }
  return joined;
}

function singleCard(transfer: FeedTransfer): FeedCard {
  return {
    kind: "single",
    payTo: transfer.payTo,
    seller: transfer.seller,
    sellerName: transfer.sellerName,
    listedPriceUsd: transfer.listedPriceUsd,
    buyer: transfer.from,
    buyerCount: 1,
    amountUsdc: transfer.amountUsdc,
    amountAtomic: transfer.amountAtomic,
    count: 1,
    block: transfer.block,
    lastBlock: transfer.block,
    tx: transfer.tx,
    logIndex: transfer.logIndex,
    at: transfer.at,
    timeEstimated: transfer.at !== null,
  };
}

function burstCard(cluster: FeedTransfer[]): FeedCard {
  const first = cluster[0];
  const last = cluster[cluster.length - 1];
  const buyers = new Set(cluster.map((transfer) => transfer.from));
  let amountAtomic = 0n;
  let amountUsdc = 0;
  for (const transfer of cluster) {
    amountAtomic += BigInt(transfer.amountAtomic);
    amountUsdc += transfer.amountUsdc;
  }
  return {
    kind: "burst",
    payTo: first.payTo,
    seller: first.seller,
    sellerName: first.sellerName,
    listedPriceUsd: first.listedPriceUsd,
    buyer: buyers.size === 1 ? first.from : null,
    buyerCount: buyers.size,
    amountUsdc,
    amountAtomic: amountAtomic.toString(),
    count: cluster.length,
    block: first.block,
    lastBlock: last.block,
    tx: first.tx,
    logIndex: first.logIndex,
    at: first.at,
    timeEstimated: first.at !== null,
  };
}

/**
 * Collapse each address's transfers into cards.
 *
 * The window is anchored at the first transfer of a cluster, so 12 transfers inside 10 s are
 * one card and 11 transfers spread over a minute are eleven cards. A cluster of exactly
 * `BURST_THRESHOLD` stays individual: the rule is **more than** ten.
 */
export function collapseBursts(
  transfers: FeedTransfer[],
  options: { windowBlocks?: number; threshold?: number } = {},
): FeedCard[] {
  const windowBlocks = options.windowBlocks ?? BURST_WINDOW_BLOCKS;
  const threshold = options.threshold ?? BURST_THRESHOLD;
  const byAddress = new Map<string, FeedTransfer[]>();
  for (const transfer of transfers) {
    const list = byAddress.get(transfer.payTo);
    if (list) list.push(transfer);
    else byAddress.set(transfer.payTo, [transfer]);
  }

  const cards: FeedCard[] = [];
  for (const list of byAddress.values()) {
    list.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
    let cluster: FeedTransfer[] = [];
    const flush = () => {
      if (cluster.length === 0) return;
      if (cluster.length > threshold) cards.push(burstCard(cluster));
      else for (const transfer of cluster) cards.push(singleCard(transfer));
      cluster = [];
    };
    for (const transfer of list) {
      if (cluster.length === 0 || transfer.block - cluster[0].block <= windowBlocks) {
        cluster.push(transfer);
      } else {
        flush();
        cluster.push(transfer);
      }
    }
    flush();
  }

  return cards.sort((a, b) => {
    if (b.lastBlock !== a.lastBlock) return b.lastBlock - a.lastBlock;
    if (b.block !== a.block) return b.block - a.block;
    return b.logIndex - a.logIndex;
  });
}

/** Totals over every transfer, not just the cards that fit the page. */
export function feedTotals(transfers: FeedTransfer[], cards: FeedCard[]): FeedTotals {
  const addresses = new Set(transfers.map((transfer) => transfer.payTo));
  const buyers = new Set(transfers.map((transfer) => transfer.from));
  let usdc = 0;
  for (const transfer of transfers) usdc += transfer.amountUsdc;
  return { transfers1h: transfers.length, cards: cards.length, usdc, addresses: addresses.size, buyers: buyers.size };
}

/** Build the live feed from decoded+joined transfers. */
export function liveFeed(
  transfers: FeedTransfer[],
  cards: FeedCard[],
  window: FeedWindow,
  options: { partial?: boolean; endpoint?: string | null } = {},
): SettlementsFeed {
  return {
    mode: "live",
    label: LIVE_LABEL,
    reason: null,
    window,
    cards: cards.slice(0, FEED_CARD_LIMIT),
    totals: feedTotals(transfers, cards),
    replay: null,
    partial: options.partial === true,
    endpoint: options.endpoint ?? null,
  };
}

/** Build the replay feed from the committed snapshot. */
export function replayFeed(
  replay: { generatedAt: string; window: FeedWindow | null; sources: string | null; cards: FeedCard[]; totals: FeedTotals },
  reason: string,
): SettlementsFeed {
  return {
    mode: "replay",
    label: REPLAY_LABEL,
    reason,
    window: replay.window,
    cards: replay.cards.slice(0, FEED_CARD_LIMIT),
    totals: replay.totals,
    replay: { generatedAt: replay.generatedAt, window: replay.window, sources: replay.sources },
    partial: false,
    endpoint: null,
  };
}

/** The third state: no live read and no replay snapshot to fall back on. */
export function coldFeed(reason: string): SettlementsFeed {
  return {
    mode: "cold",
    label: COLD_LABEL,
    reason,
    window: null,
    cards: [],
    totals: { transfers1h: 0, cards: 0, usdc: 0, addresses: 0, buyers: 0 },
    replay: null,
    partial: false,
    endpoint: null,
  };
}

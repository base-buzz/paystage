/**
 * 402board — the pure half: types, the attribution rule, and every derivation the page renders.
 *
 * The board ranks x402 sellers by **attributed settlements on Base mainnet (eip155:8453)**, not by calls, not by
 * listings and not by price. Nothing here holds a number: each figure is a function of the settlement rows and the
 * probe snapshot it is handed, so a page that shows `0` is a page whose query returned rows and whose rows summed to
 * zero — never a page that lost its data and printed a zero instead.
 *
 * Two facts this module refuses to blur (#553):
 *
 *  - `verified` / `unverified` are facts about **our probe** — did the host answer a payment challenge, and when.
 *  - `no settlement attributed` is a fact about **our index** — we recorded no settlement to that payee. It is not a
 *    verdict on the seller and it is never rendered as a fault of theirs.
 *
 * A row only exists here when the settlement behind it is a real transfer with a hash we can link to Basescan. A
 * seller with no attributed settlement is not on the board at all; it is counted in the coverage panel with the
 * `no settlement attributed` label.
 */
import {
  DIRECTORY,
  categoryLabel,
  formatPrice,
  resourcePath,
  type DirectorySnapshot,
} from "@/lib/directory";
import { withSettlementCost } from "@/lib/settlement-cost";
import { asAmount } from "@/lib/numeric";
import { summariseOperatorFacts } from "./market-operators";
import { countSellerCohorts, partnerAppForHost, type PartnerApp } from "./partner-apps";
import { normalizeSource, type ProvenanceLabel } from "@/lib/provenance";
import { MARKET_SOURCE, type MarketSeller } from "@/lib/listings";
import { EXCLUDED_ADDRESSES } from "@/lib/market-organic";
import { MPP_OFFER, mppForHost, type MppOfferClass } from "@/lib/mpp-offer";

/** The one-line summary above the board. Load-bearing: it says settlements, not calls. */
export const BOARD_METHOD_SUMMARY =
  "settlements we attribute to x402 payees on Base, by this method — not HTTP calls";

/**
 * The attribution rule, stated once and linked from every number on the page.
 *
 * The first sentence is the rule. The rest is what the number is not, because "settlement" is the word a reader
 * most easily hears as "sale" or "invoice".
 */
export const ATTRIBUTION_RULE =
  "A settlement is one USDC transfer on Base mainnet (eip155:8453) to a payee address we have seen in an x402 seller " +
  "quote. We attribute it to that seller when the payee is the address the seller listed in our probe of 2026-11-27 " +
  "and the amount is one of the prices that seller quoted; we mark it unattributed when either check fails; it " +
  "still counts as a settlement. A settlement is not an HTTP call, not an HTLC, not an invoice, and not revenue: it " +
  "is the transfer itself, and every one on this page links to Basescan.";

/** The status vocabulary, in one place so the page and its tests cannot drift. */
export const STATUS = {
  verified: "verified",
  unverified: "unverified",
  noSettlement: "no settlement attributed",
} as const;

/** The empty board is a sentence, not a blank table. It says zero and it says what zero means. */
export function attributedSentence(count: number): string {
  const noun = count === 1 ? "settlement" : "settlements";
  return `${count} attributed ${noun} in the last 24 hours`;
}

export const INDEX_UNAVAILABLE_TITLE = "The settlement index is unavailable";
export const INDEX_UNAVAILABLE_BODY =
  "We could not read the events table, so the board shows no figures rather than zero. An unreadable index is not an empty one.";

export const BASESCAN_TX = (hash: string) => `https://basescan.org/tx/${hash}`;
export const BASESCAN_ADDRESS = (address: string) => `https://basescan.org/address/${address}`;

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** A row as `events` stores it. Only the columns the board reads; the query casts `amount_usdc` to text. */
export interface SettlementRow {
  tx_hash: string | null;
  ts: string | null;
  pay_to: string | null;
  payer: string | null;
  /** Exact decimal text from `amount_usdc::text`; decoded by `asAmount`, never by `Number`. */
  amount_usdc: string | null;
  source: string | null;
}

export interface Settlement {
  tx: string;
  at: number;
  payee: string;
  payer: string | null;
  amountUsd: number;
  provenance: ProvenanceLabel;
}

export interface Seller {
  host: string;
  category: string;
  /** Lower-case EVM payees only: the board is Base mainnet, so a Solana payee cannot be ranked here. */
  payees: string[];
  prices: number[];
  priceMin: number;
  priceMax: number;
  routes: number;
  /** The path of the cheapest probed resource, used as "what it sells". */
  route: string;
  verifiedOn: string | null;
  probeStatus: typeof STATUS.verified | typeof STATUS.unverified;
  /**
   * #1623: the MPP offer class for this host from the dated MPP probe, or null when the MPP
   * directory does not list it. It is a second rail's answer about the same host, never a x402 fact:
   * `mpp-only` means the host offered MPP and no x402 challenge at the probed endpoint.
   */
  mpp: MppOfferClass | null;
  /** Set when this host is a named partner app of an operator Console (R453 / #1545). */
  partnerApp?: PartnerApp | null;
}

export interface ExcludedSeller {
  host: string;
  payee: string;
  reason: "payee is not a Base address";
}

export interface BoardRow {
  rank: number;
  host: string;
  category: string;
  route: string;
  priceBand: string;
  settlements: number;
  buyers: number;
  usd: number;
  lastAt: number;
  /** The hash of the row's most recent settlement. The row links to it; a row that cannot is not on the board. */
  lastTx: string;
  status: typeof STATUS.verified | typeof STATUS.unverified;
  verifiedOn: string | null;
  heat: "HEATING UP" | "PARABOLIC" | null;
  /**
   * How many resources this host advertises. It is shown, never ranked on (#580): the board orders by settlements in the last 24 hours, and a
   * listing count is a different question — a host with 200 routes and no settlement is not doing better than one with 3 and a payer.
   */
  listings: number;
  payees: string[];
  /** Partner-app relationship when this host is a partner app; labelled, never counted as a second independent seller. */
  partnerApp?: PartnerApp | null;
}

export interface KingView {
  host: string;
  priceBand: string;
  status: typeof STATUS.verified | typeof STATUS.unverified;
  settlementsInHour: number;
  buyersInHour: number;
  usdInHour: number;
  /** The settlement time at which the current leader last took the lead; the reign clock counts from here. */
  reignStart: number;
  reignMs: number;
  runnerUp: {
    host: string;
    settlementsInHour: number;
    usdInHour: number;
    gapSettlements: number;
    gapUsd: number;
    /** How full the dethrone bar is: the runner-up's hourly count as a share of the leader's. */
    share: number;
  } | null;
}

export interface SprintRow {
  rank: number;
  host: string;
  settlements: number;
  buyers: number;
  usd: number;
}

/* ---------- Season 1 (#633): a 7-day race whose prize is the featured slot, not cash ---------- */

/** The committed settings in `season.json`. The start instant and the length are the only inputs to a season. */
export interface SeasonConfig {
  id: string;
  name: string;
  /** ISO-8601 instant. The countdown is computed from this and `lengthDays`, never from a hard-coded date. */
  startsOn: string;
  lengthDays: number;
  /** Public wording for the prize. It is a slot and a listing priority; there is no cash and no payout. */
  prize: string;
  /** The committed featured-slot holder, or `null` until the close writes one. */
  featured: FeaturedSlot | null;
}

export interface FeaturedSlot {
  /** The season the holder won. A slot committed for a previous season does not confirm the new one. */
  seasonId: string;
  host: string;
  /** The UTC day the operator committed the slot — a fact about the write, not about the race. */
  setOn: string;
}

export type SeasonStatus = "upcoming" | "live" | "ended";

/** One line of the season top ten: the board row's own figures, never recomputed or re-ordered. */
export interface SeasonStanding {
  rank: number;
  host: string;
  settlements: number;
  usd: number;
  lastTx: string;
}

export interface SeasonView {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  startsAt: number;
  endsAt: number;
  status: SeasonStatus;
  prize: string;
  totalMs: number;
  elapsedMs: number;
  /** Time until the start (upcoming) or the close (live); `0` once ended. */
  remainingMs: number;
  /** The board's own top ten, sliced — the same rows and order, not a second ranking. */
  topTen: SeasonStanding[];
  leader: SeasonStanding | null;
  /** The #1 at the close. `null` while the season is upcoming or live. */
  winner: SeasonStanding | null;
  /**
   * The featured slot. Committed data wins; when the season has ended without a committed winner the
   * board's #1 is shown as provisional (`confirmed: false`) rather than pretending the write happened.
   */
  featured: (FeaturedSlot & { confirmed: boolean }) | null;
  /** True when the season ended and the close still needs the committed `featured` write. */
  featuredPending: boolean;
}

/**
 * The address-change evidence the per-payee store records (#1125). `new-address` is set only when the host
 * sweep maps the new address to a host an older payee also served; `new (unmapped)` means the sweep cannot place
 * the address, so a first-ever payee and a rotation are indistinguishable.
 */
export type AddressChangeKind = "new-address" | "new (unmapped)";

export interface PayeeAddressChange {
  kind: AddressChangeKind;
  evidence?: string | null;
  host?: string | null;
  previousPayee?: string | null;
  sweep?: string | null;
}

/** One record from `docs/state/payers-seen.json`, mirrored into `payer-first-observed.generated.json`. */
export interface PayeeFirstObserved {
  firstObservedAt: string;
  lastObservedAt: string | null;
  windowStart: string | null;
  source: string;
  addressChange: PayeeAddressChange | null;
}

export type PayeeFirstObservedMap = Record<string, PayeeFirstObserved>;

export interface TickerLine {
  tx: string;
  href: string;
  at: number;
  payer: string | null;
  payee: string;
  amountUsd: number;
  provenance: ProvenanceLabel;
  /** The seller this settlement was attributed to, or null when no probed listing matched the payee. */
  seller: string | null;
  /** Kept for older callers: true when this is the payee's earliest settlement in the loaded rows. */
  firstBlood: boolean;
  /**
   * True when this is the payee's earliest settlement in the loaded rows (and the view is not truncated). The
   * label says whether that line is a true first observation or an older one the store can date.
   */
  firstObservedHere: boolean;
  /** The store's first observation, in epoch ms, or null when the payee has no record. */
  firstObservedAt: number | null;
  /** The same instant as an ISO date, so the label can print `first observed 2026-12-01`. */
  firstObservedAtIso: string | null;
  /** The source the first observation came from (`supabase:public.events`, or a file for fixtures). */
  firstObservedSource: string | null;
  /** `new-address` / `new (unmapped)`, or null when the sweep proves no rotation. */
  addressChange: PayeeAddressChange | null;
  /** The banner sentence, or null when the view is truncated or this is not the payee's earliest loaded line. */
  firstObservedLabel: string | null;
}

/**
 * The sentence every "new" surface prints (#1125). The primary label is always "first observed …"; the address
 * qualifier is appended, never substituted, because "new" alone is the claim this row retires.
 */
export function firstObservedSentence(
  record: { firstObservedAt: string | null; addressChange: PayeeAddressChange | null },
  windowStart: number,
): string {
  const first = record.firstObservedAt ? Date.parse(record.firstObservedAt) : NaN;
  const primary = Number.isFinite(first) && first < windowStart
    ? `First observed ${record.firstObservedAt!.slice(0, 10)}`
    : "First observed in this window";
  const change = record.addressChange;
  if (change?.kind === "new-address") {
    const prior = change.previousPayee ? shortAddress(change.previousPayee) : "an earlier payee";
    return change.host
      ? `${primary} · new-address — ${change.host} also served ${prior}`
      : `${primary} · new-address — the host sweep links this address to ${prior}`;
  }
  if (change?.kind === "new (unmapped)") {
    return `${primary} · new (unmapped) — the host sweep has no payTo for this address`;
  }
  return primary;
}

export interface UnmatchedPayee {
  payee: string;
  settlements: number;
  usd: number;
  lastAt: number;
}

export interface BoardIndex {
  settlements: number;
  firstAt: number | null;
  lastAt: number | null;
  payees: number;
  payers: number;
  provenance: Record<ProvenanceLabel, number>;
  /** Settlements whose payee matches a probed seller, and those whose payee does not (still settlements). */
  matched: number;
  unmatched: UnmatchedPayee[];
  unmatchedTotal: number;
  /** True when the query returned its row limit, so the totals describe the most recent rows only. */
  truncated: boolean;
}

export interface BoardView {
  now: number;
  window: { dayStart: number; hourStart: number; sprintStart: number; nextSprint: number };
  summary: {
    attributed24h: number;
    unattributed24h: number;
    sellersRanked: number;
    /** Settlements in the 24h window that carry a tx hash and a payee (attributed + unattributed). */
    settlements24h: number;
  };
  rows: BoardRow[];
  king: KingView | null;
  sprint: { count: number; rows: SprintRow[]; resetsInMs: number };
  /** `null` only for callers that pass no season config (tests and the share card). Both boards pass one. */
  season: SeasonView | null;
  ticker: TickerLine[];
  coverage: {
    probedSellers: number;
    sellersWithSettlements: number;
    excluded: ExcludedSeller[];
    probeDate: string | null;
  };
  index: BoardIndex;
}

export const EMPTY_INDEX: BoardIndex = {
  settlements: 0,
  firstAt: null,
  lastAt: null,
  payees: 0,
  payers: 0,
  provenance: { "dev-loadgen": 0, "our-probe": 0, "operator-agent": 0, "unknown-agent": 0 },
  matched: 0,
  unmatched: [],
  unmatchedTotal: 0,
  truncated: false,
};

/** Group the probe snapshot into sellers. A host is kept only if it lists an EVM payee; the rest are counted. */
export function sellersFromDirectory(snapshot: DirectorySnapshot = DIRECTORY): {
  sellers: Seller[];
  excluded: ExcludedSeller[];
} {
  const byHost = new Map<string, { rows: DirectorySnapshot["rows"] }>();
  for (const row of snapshot.rows) {
    const entry = byHost.get(row.host) ?? { rows: [] };
    entry.rows.push(row);
    byHost.set(row.host, entry);
  }

  const sellers: Seller[] = [];
  const excluded: ExcludedSeller[] = [];
  for (const [host, entry] of byHost) {
    const rows = [...entry.rows].sort((a, b) => a.priceUsd - b.priceUsd || a.resource.localeCompare(b.resource));
    const payees = new Set<string>();
    const prices = new Set<number>();
    let verifiedOn: string | null = null;
    for (const row of rows) {
      if (EVM_ADDRESS.test(row.payTo)) payees.add(row.payTo.toLowerCase());
      if (Number.isFinite(row.priceUsd) && row.priceUsd > 0) prices.add(row.priceUsd);
      if (row.lastVerifiedOn && (!verifiedOn || row.lastVerifiedOn > verifiedOn)) verifiedOn = row.lastVerifiedOn;
    }
    if (payees.size === 0) {
      for (const payee of new Set(rows.map((row) => row.payTo))) {
        excluded.push({ host, payee, reason: "payee is not a Base address" });
      }
      continue;
    }
    const priceList = [...prices].sort((a, b) => a - b);
    sellers.push({
      host,
      category: categoryLabel(snapshot, rows[0]?.category ?? "other"),
      payees: [...payees],
      prices: priceList,
      priceMin: priceList[0] ?? 0,
      priceMax: priceList[priceList.length - 1] ?? 0,
      routes: rows.length,
      route: resourcePath(rows[0]?.resource ?? ""),
      verifiedOn,
      // Every row in this snapshot answered a payment challenge — the directory only carries rows that did.
      probeStatus: STATUS.verified,
      // #1623: joined by exact host only. An unlisted host is null, never `unclassified`.
      mpp: mppForHost(host, MPP_OFFER),
      partnerApp: partnerAppForHost(host),
    });
  }
  sellers.sort((a, b) => a.host.localeCompare(b.host));
  excluded.sort((a, b) => a.host.localeCompare(b.host));
  return { sellers, excluded };
}

/**
 * Turn `events` rows into settlements, dropping anything a click could not resolve.
 *
 * A settlement needs a 32-byte tx hash (so the row links to Basescan), an address-shaped payee, a positive amount
 * and a readable timestamp. Rows that fail are counted by the caller as dropped, not rendered.
 */
export function normalizeSettlements(rows: SettlementRow[]): { settlements: Settlement[]; dropped: number } {
  const seen = new Map<string, Settlement>();
  let dropped = 0;
  for (const row of rows) {
    const tx = (row.tx_hash ?? "").trim();
    const payee = (row.pay_to ?? "").trim().toLowerCase();
    const at = Date.parse(row.ts ?? "");
    const amount = asAmount(row.amount_usdc);
    if (!TX_HASH.test(tx) || !EVM_ADDRESS.test(payee) || !Number.isFinite(at) || amount === null || amount <= 0) {
      dropped += 1;
      continue;
    }
    const key = tx.toLowerCase();
    const existing = seen.get(key);
    if (existing && existing.at >= at) continue;
    seen.set(key, { tx, at, payee, payer: row.payer ? row.payer.toLowerCase() : null, amountUsd: amount, provenance: normalizeSource(row.source) });
  }
  const settlements = [...seen.values()].sort((a, b) => b.at - a.at);
  return { settlements, dropped };
}

function startOfUtcDay(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function groupBySettlements(
  settlements: Settlement[],
  match: (settlement: Settlement) => Seller | null,
  since: number,
  until: number,
  now: number,
): Array<{ seller: Seller; settlements: number; usd: number; lastAt: number; lastTx: string; buyers: number; hourly: number }> {
  const groups = new Map<
    string,
    { seller: Seller; settlements: number; usd: number; lastAt: number; lastTx: string; buyers: Set<string>; hourly: number }
  >();
  for (const settlement of settlements) {
    if (settlement.at < since || settlement.at > until) continue;
    const seller = match(settlement);
    if (!seller) continue;
    const group = groups.get(seller.host) ?? {
      seller,
      settlements: 0,
      usd: 0,
      lastAt: 0,
      lastTx: settlement.tx,
      buyers: new Set<string>(),
      hourly: 0,
    };
    group.settlements += 1;
    group.usd += settlement.amountUsd;
    if (settlement.at > group.lastAt) {
      group.lastAt = settlement.at;
      group.lastTx = settlement.tx;
    }
    if (settlement.payer) group.buyers.add(settlement.payer);
    if (settlement.at > now - HOUR_MS) group.hourly += 1;
    groups.set(seller.host, group);
  }
  return [...groups.values()].map((group) => ({
    seller: group.seller,
    settlements: group.settlements,
    usd: group.usd,
    lastAt: group.lastAt,
    lastTx: group.lastTx,
    buyers: group.buyers.size,
    hourly: group.hourly,
  }));
}

/** A price band carries the settlement fee when its cheapest end is sub-cent (#945); the band itself is unchanged. */
export function priceBand(seller: Seller): string {
  if (seller.prices.length === 0) return "not quoted";
  if (seller.priceMin === seller.priceMax) return withSettlementCost(formatPrice(seller.priceMin), seller.priceMin);
  return withSettlementCost(`${formatPrice(seller.priceMin)}–${formatPrice(seller.priceMax)}`, seller.priceMin);
}

function heatFor(hourly: number): BoardRow["heat"] {
  if (hourly >= 10) return "PARABOLIC";
  if (hourly >= 3) return "HEATING UP";
  return null;
}

/**
 * Who led the hour ending at `at`. Ties go to the leader by dollars, then to the earlier settlement, so a replay is
 * deterministic instead of depending on invoice order.
 */
function leaderAt(
  windowSettlements: Settlement[],
  match: (settlement: Settlement) => Seller | null,
  at: number,
): { host: string; count: number; usd: number } | null {
  const counts = groupBySettlements(windowSettlements, match, at - HOUR_MS, at, at);
  if (counts.length === 0) return null;
  counts.sort((a, b) => b.settlements - a.settlements || b.usd - a.usd || a.seller.host.localeCompare(b.seller.host));
  return { host: counts[0].seller.host, count: counts[0].settlements, usd: counts[0].usd };
}

/**
 * The first `n` items of an already-ordered list — **a slice, never a sort**.
 *
 * The season's top ten must be the board's own ranking, so this helper deliberately takes the order it is given and
 * does nothing but cut it. A non-finite or non-positive `n` yields an empty list instead of a surprising slice (`-1`
 * would otherwise drop the last row and `NaN` would drop none).
 */
export function topN<T>(items: readonly T[], n: number): T[] {
  if (!Number.isFinite(n) || n <= 0) return [];
  return items.slice(0, Math.floor(n));
}

/**
 * The season (#633), computed from the committed config and the board rows the page already rendered.
 *
 * **One computation, no timer.** `remainingMs` is a function of `now`, which the board read supplies; the countdown
 * re-renders only when the board's normal 15-second refresh re-runs the server component. Nothing here schedules an
 * animation or a client interval.
 *
 * **The ranking is the board's ranking.** `topTen` is `topN(rows, 10)` of `deriveBoard`'s rows, in their order — the
 * same query, the same attribution rule, the same rank field. The season adds a window and a prize; it does not add a
 * second leaderboard.
 *
 * **The close is honest about the write.** A `featured` slot committed for this season confirms the winner. When the
 * end has passed and nothing is committed, the current #1 is shown as provisional and `featuredPending` says the
 * operator write is still owed — the page never claims a slot was set when the data says it was not.
 */
export function deriveSeason(config: SeasonConfig, rows: readonly BoardRow[], now: number): SeasonView {
  const startsAt = Date.parse(config.startsOn);
  if (!Number.isFinite(startsAt)) throw new Error(`season start is not a readable instant: ${config.startsOn}`);
  const totalMs = config.lengthDays * DAY_MS;
  const endsAt = startsAt + totalMs;
  const status: SeasonStatus = now < startsAt ? "upcoming" : now >= endsAt ? "ended" : "live";

  const elapsedMs = status === "upcoming" ? 0 : status === "ended" ? totalMs : now - startsAt;
  const remainingMs = status === "upcoming" ? startsAt - now : status === "live" ? endsAt - now : 0;

  const topTen: SeasonStanding[] = topN(rows, 10).map((row) => ({
    rank: row.rank,
    host: row.host,
    settlements: row.settlements,
    usd: row.usd,
    lastTx: row.lastTx,
  }));
  const leader = topTen[0] ?? null;
  const winner = status === "ended" ? leader : null;

  const committed = config.featured;
  let featured: SeasonView["featured"] = null;
  if (committed && committed.seasonId === config.id) {
    featured = { ...committed, confirmed: true };
  } else if (committed && status !== "ended") {
    // The previous season's winner keeps the slot until this season closes.
    featured = { ...committed, confirmed: true };
  } else if (status === "ended" && winner) {
    featured = { seasonId: config.id, host: winner.host, setOn: "", confirmed: false };
  }

  return {
    id: config.id,
    name: config.name,
    startsOn: config.startsOn,
    endsOn: new Date(endsAt).toISOString(),
    startsAt,
    endsAt,
    status,
    prize: config.prize,
    totalMs,
    elapsedMs,
    remainingMs,
    topTen,
    leader,
    winner,
    featured,
    featuredPending: status === "ended" && winner !== null && !(featured?.confirmed ?? false),
  };
}

export function deriveBoard(
  settlements: Settlement[],
  sellers: Seller[],
  now: number,
  truncated = false,
  seasonConfig: SeasonConfig | null = null,
  firstObserved: PayeeFirstObservedMap = {},
): BoardView {
  const dayStart = now - DAY_MS;
  const hourStart = now - HOUR_MS;
  const sprintStart = startOfUtcDay(now);
  const nextSprint = sprintStart + DAY_MS;

  // Newest first, whatever order the caller passed: the ticker and first-observed label both depend on it.
  const byTime = [...settlements].sort((a, b) => b.at - a.at);
  const ordered = [...sellers].sort((a, b) => a.host.localeCompare(b.host));
  const byPayee = new Map<string, Seller>();
  for (const seller of ordered) for (const payee of seller.payees) if (!byPayee.has(payee)) byPayee.set(payee, seller);

  /**
   * Attribution is the payee **and** a price the seller quoted. A transfer to a probed seller's address at an amount
   * that seller never quoted is counted as a settlement but not attributed: we cannot tell what was bought, and
   * guessing would invent a sale.
   */
  const match = (settlement: Settlement): Seller | null => {
    const seller = byPayee.get(settlement.payee);
    if (!seller) return null;
    return seller.prices.some((price) => Math.abs(price - settlement.amountUsd) < 1e-9) ? seller : null;
  };

  const daySettlements = byTime.filter((settlement) => settlement.at >= dayStart && settlement.at <= now);
  const hourSettlements = byTime.filter((settlement) => settlement.at >= hourStart && settlement.at <= now);
  const sprintSettlements = byTime.filter((settlement) => settlement.at >= sprintStart && settlement.at <= now);

  const dayGroups = groupBySettlements(daySettlements, match, dayStart, now, now);
  dayGroups.sort((a, b) => b.settlements - a.settlements || b.usd - a.usd || b.lastAt - a.lastAt || a.seller.host.localeCompare(b.seller.host));

  const rows: BoardRow[] = dayGroups.map((group, index) => ({
    rank: index + 1,
    host: group.seller.host,
    category: group.seller.category,
    route: group.seller.route,
    priceBand: priceBand(group.seller),
    settlements: group.settlements,
    buyers: group.buyers,
    usd: group.usd,
    lastAt: group.lastAt,
    lastTx: group.lastTx,
    status: group.seller.probeStatus,
    verifiedOn: group.seller.verifiedOn,
    heat: heatFor(group.hourly),
    payees: group.seller.payees,
    listings: group.seller.routes,
    partnerApp: partnerAppForHost(group.seller.host),
  }));

  // The king is the leader of the hour ending now; the reign is measured from the last settlement at which that
  // seller was already the leader, replaying the 24h window. Sparse data makes this cheap; a dense hour still
  // replays at most the settlements in the window.
  let king: KingView | null = null;
  const currentLeader = leaderAt(daySettlements, match, now);
  if (currentLeader) {
    const leaderSettlements = hourSettlements.filter((settlement) => match(settlement)?.host === currentLeader.host);
    const leaderGroup = hourSettlements.length > 0 ? groupBySettlements(hourSettlements, match, hourStart, now, now) : [];
    const leaderStats = leaderGroup.find((group) => group.seller.host === currentLeader.host) ?? null;

    const replay = [...daySettlements].sort((a, b) => a.at - b.at);
    let reignStart = now;
    for (let i = replay.length - 1; i >= 0; i -= 1) {
      const at = replay[i].at;
      const leader = leaderAt(replay, match, at);
      if (leader && leader.host === currentLeader.host) reignStart = at;
      else break;
    }

    const runnerGroup = leaderGroup.find((group) => group.seller.host !== currentLeader.host) ?? null;
    const seller = byPayee.get(leaderSettlements[0]?.payee ?? "") ?? ordered.find((entry) => entry.host === currentLeader.host) ?? null;
    king = {
      host: currentLeader.host,
      priceBand: seller ? priceBand(seller) : "not quoted",
      status: seller?.probeStatus ?? STATUS.verified,
      settlementsInHour: leaderStats?.settlements ?? currentLeader.count,
      buyersInHour: leaderStats?.buyers ?? 0,
      usdInHour: leaderStats?.usd ?? currentLeader.usd,
      reignStart,
      reignMs: Math.max(0, now - reignStart),
      runnerUp: runnerGroup
        ? {
            host: runnerGroup.seller.host,
            settlementsInHour: runnerGroup.settlements,
            usdInHour: runnerGroup.usd,
            gapSettlements: Math.max(0, (leaderStats?.settlements ?? 0) - runnerGroup.settlements),
            gapUsd: Math.max(0, (leaderStats?.usd ?? 0) - runnerGroup.usd),
            share:
              (leaderStats?.settlements ?? 0) > 0
                ? Math.min(1, runnerGroup.settlements / (leaderStats?.settlements ?? 1))
                : 0,
          }
        : null,
    };
  }

  const sprintGroups = groupBySettlements(sprintSettlements, match, sprintStart, now, now);
  sprintGroups.sort((a, b) => b.settlements - a.settlements || b.usd - a.usd || a.seller.host.localeCompare(b.seller.host));
  const sprintRows: SprintRow[] = sprintGroups.map((group, index) => ({
    rank: index + 1,
    host: group.seller.host,
    settlements: group.settlements,
    buyers: group.buyers,
    usd: group.usd,
  }));

  /**
   * **First observed, not "first ever".** The per-payee store is the durable record: `byTime` is the rows this
   * request loaded, so a payee first seen last week is not new just because its oldest loaded line is the first
   * one here. The banner stays on the payee's earliest loaded line; the label says whether that is a true first
   * observation ("first observed in this window") or an older one the store can date ("first observed 2026-12-01").
   * Without a store record the honest fallback is the in-window phrase — the fact the rows can support.
   *
   * The loaded window starts at the oldest row the query returned, not at the 24h ranking boundary: the ticker
   * is "the last 20 settlements", and a settlement older than a day is still in it.
   */
  const firstSeen = new Map<string, number>();
  for (const settlement of byTime) {
    const existing = firstSeen.get(settlement.payee);
    if (existing === undefined || settlement.at < existing) firstSeen.set(settlement.payee, settlement.at);
  }
  const loadedWindowStart = byTime.length > 0 ? byTime[byTime.length - 1].at : dayStart;
  const ticker: TickerLine[] = byTime.slice(0, 20).map((settlement) => {
    const seller = match(settlement);
    const record = firstObserved[settlement.payee] ?? null;
    const firstInWindow = firstSeen.get(settlement.payee) === settlement.at;
    const recordFirst = record?.firstObservedAt ? Date.parse(record.firstObservedAt) : NaN;
    const firstObservedHere = !truncated && firstInWindow;
    return {
      tx: settlement.tx,
      href: BASESCAN_TX(settlement.tx),
      at: settlement.at,
      payer: settlement.payer,
      payee: settlement.payee,
      amountUsd: settlement.amountUsd,
      provenance: settlement.provenance,
      seller: seller?.host ?? null,
      firstBlood: !truncated && firstInWindow,
      firstObservedHere,
      firstObservedAt: Number.isFinite(recordFirst) ? recordFirst : null,
      firstObservedAtIso: Number.isFinite(recordFirst) ? record!.firstObservedAt : null,
      firstObservedSource: record?.source ?? null,
      addressChange: record?.addressChange ?? null,
      firstObservedLabel: firstObservedHere
        ? firstObservedSentence(
            { firstObservedAt: Number.isFinite(recordFirst) ? record!.firstObservedAt : null, addressChange: record?.addressChange ?? null },
            loadedWindowStart,
          )
        : null,
    };
  });

  const provenance: Record<ProvenanceLabel, number> = {
    "dev-loadgen": 0,
    "our-probe": 0,
    "operator-agent": 0,
    "unknown-agent": 0,
  };
  const payees = new Set<string>();
  const payers = new Set<string>();
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  for (const settlement of settlements) {
    provenance[settlement.provenance] += 1;
    payees.add(settlement.payee);
    if (settlement.payer) payers.add(settlement.payer);
    firstAt = firstAt === null ? settlement.at : Math.min(firstAt, settlement.at);
    lastAt = lastAt === null ? settlement.at : Math.max(lastAt, settlement.at);
  }

  const unmatchedGroups = new Map<string, UnmatchedPayee>();
  for (const settlement of byTime) {
    if (match(settlement)) continue;
    const entry = unmatchedGroups.get(settlement.payee) ?? {
      payee: settlement.payee,
      settlements: 0,
      usd: 0,
      lastAt: settlement.at,
    };
    entry.settlements += 1;
    entry.usd += settlement.amountUsd;
    entry.lastAt = Math.max(entry.lastAt, settlement.at);
    unmatchedGroups.set(settlement.payee, entry);
  }
  const unmatched = [...unmatchedGroups.values()].sort(
    (a, b) => b.settlements - a.settlements || b.lastAt - a.lastAt || a.payee.localeCompare(b.payee),
  );
  const unmatchedTotal = unmatched.reduce((total, entry) => total + entry.settlements, 0);

  const attributed24h = daySettlements.filter((settlement) => match(settlement) !== null).length;

  return {
    now,
    window: { dayStart, hourStart, sprintStart, nextSprint },
    summary: {
      attributed24h,
      unattributed24h: daySettlements.length - attributed24h,
      sellersRanked: rows.length,
      settlements24h: daySettlements.length,
    },
    rows,
    king,
    sprint: {
      count: sprintRows.reduce((total, row) => total + row.settlements, 0),
      rows: sprintRows,
      resetsInMs: Math.max(0, nextSprint - now),
    },
    season: seasonConfig ? deriveSeason(seasonConfig, rows, now) : null,
    ticker,
    coverage: {
      probedSellers: sellers.length,
      sellersWithSettlements: rows.length,
      excluded: sellersFromDirectory(DIRECTORY).excluded,
      probeDate: DIRECTORY.verifiedOn,
    },
    index: {
      settlements: settlements.length,
      firstAt,
      lastAt,
      payees: payees.size,
      payers: payers.size,
      provenance,
      matched: settlements.length - unmatchedTotal,
      unmatched,
      unmatchedTotal,
      truncated,
    },
  };
}

/* ---------- the market population (#598): a second, separate tab ---------- */

export interface MarketIndexJoin {
  settlements: number;
  lastAt: number;
  lastTx: string;
  /** Earliest attributed settlement in the window — `first blood` for this seller (#605). */
  firstAt?: number;
  /** Settlements inside the last hour, the input to the heat badge. */
  lastHour?: number;
}

export interface MarketRow {
  rank: number;
  host: string;
  name: string | null;
  /** The observatory's 7-day settlement count — the ranking fact. */
  settlements7d: number | null;
  payers7d: number | null;
  income7dUsd: number | null;
  /**
   * **Income ÷ settlements for this same host listing (#1083).** A price-shaped field, not a size field: it separates a metered utility ($0.001/call) from a
   * product ($1.15/call) when volume alone rewards the cheapest tier. `null` when either input is unknown or there were no transfers — never a fabricated 0.
   */
  valuePerTransferUsd: number | null;
  networks: string[];
  base: boolean;
  /**
   * The observatory's `live` flag at its last check (#1912), never shown without the age of
   * `checkedAt` beside it. It says what the check found then, not what the host answers now (R819).
   */
  live: boolean | null;
  checkedAt: string | null;
  /**
   * The last check's HTTP status and any independent probe (#1916). A 5xx or a failed probe makes
   * the row down; staleness alone never does, so the page can show `live (checked Nd ago)`.
   */
  lastCheck?: { httpStatus: number | null; note: string | null } | null;
  probe?: { status: number | null; failed?: boolean | null } | null;
  provenance: string[];
  /** The payees our own probe recorded for this host. Empty means we cannot join our index to it. */
  payees: string[];
  /** Settlements in our `events` index in the same 7 days, joined by payee, or `null` when no payee is known. */
  indexed: MarketIndexJoin | null;
  /**
   * **Heat, relative to this seller's own baseline** (#605 follow-up): `hot` means the last hour ran at more than three times the seller's average hour *and*
   * carried at least two settlements. Relative, because an absolute threshold would only ever badge the biggest sellers; two settlements, because one payment is
   * an event, not a heat wave.
   */
  heat?: "hot" | "warm" | null;
  /** The earliest attributed settlement in the window — the row's `first blood` (#605 follow-up). */
  firstAt?: number | null;
  /**
   * **How far this row is from the lead** (#631 follow-up): the settlements it would need in the current window to match the leader. `0` means it is leading,
   * `null` means the race has no leader or the row cannot be attributed — never a fabricated distance.
   */
  behind?: number | null;
  /** Partner-app relationship when this host is a partner app (R453 / #1545). */
  partnerApp?: PartnerApp | null;
}

export interface MarketView {
  now: number;
  source: typeof MARKET_SOURCE;
  rows: MarketRow[];
  summary: {
    /** Every settled market seller, before the page's top-N cut. */
    marketSellers: number;
    ranked: number;
    /** Sellers with at least one payee in our probe — the only ones a settlement can be joined to. */
    withKnownPayee: number;
    /** Sellers with no known payee: their `indexed` cell says `unknown`. */
    withoutPayee: number;
    /** Settlements in `events` inside the 7-day window. */
    indexSettlements7d: number;
    /** Those that joined a market host by lower-cased payee. */
    indexAttributed7d: number;
    /** Those that did not — counted, never silently dropped. */
    indexDropped7d: number;
    /** True when the `events` read hit its row limit, so the join describes the most recent rows only. */
    truncated: boolean;
    /**
     * Sellers kept out of the ranked rows because a known payee is a facilitator settlement address (#671). They are
     * still counted in `marketSellers` and in the reported income; the ranking is the only thing that excludes them.
     */
    excludedFromRanking?: number;
    /**
     * Hostnames and operators, published together (#625): a seller can list many hosts and many hosts share one operator, so "providers" alone was ambiguous in
     * exactly the way a count without a denominator is.
     */
    operatorSummary?: {
      hostnames: number;
      operators: number;
      sharedHostnames: number;
      duplicatesCollapsed?: number;
      top: { operator: string; hostnames: number }[];
    };
    /** Host listings collapsed to independent seller cohorts: partner apps count in their Console cohort once (#1545). */
    sellerCohorts?: { hostListings: number; cohorts: number; collapsed: number };
    /**
     * The race (#631): the leader in the last hour, the gap to the next seller, and when the current run began.
     */
    king?: { host: string; settlementsLastHour: number; gap: number; since: number | null; runnerUp: string | null } | null;
    /** Sellers with an attributed settlement inside the last hour — the board's three-second answer (#605). */
    settledLastHour: number;
    /** Those sellers, newest first, for the strip above the table. Empty means nothing settled, which is a fact worth showing. */
    hot: { host: string; rank: number; settlements7d: number | null; lastAt: number | null; lastTx: string | null }[];
  };
}

/**
 * Rank the market sellers by the observatory's 7-day settlement count, then join our `events` settlements to them by
 * lower-cased payee.
 *
 * The join is deliberately narrower than the ranking: the listings file carries no payee address, so a host only gets
 * an `indexed` figure when our probe recorded a payee for it. Every other row says `unknown`; it is never shown as 0.
 * Settlements whose payee matches no market host are counted in `indexDropped7d` so the page can say how many rows the
 * join could not place — a join that silently loses rows is the bug this count exists to prevent.
 */
export function deriveMarket(
  sellers: MarketSeller[],
  settlements: Settlement[],
  now: number,
  truncated = false,
  payeesByHost: Map<string, string[]> = directoryPayees(),
  excludedAddresses: ReadonlySet<string> = EXCLUDED_ADDRESSES,
): MarketView {
  const since = now - 7 * DAY_MS;

  /**
   * **An address on the exclusion list may not be a ranked seller (#671).** A facilitator's settlement wallet is
   * throughput, not a seller; ranking it would put an intermediary at the top of a seller table. The seller stays in
   * the population and in `reported` — only the ranked rows drop it — so the removal is a visible count, not a
   * silent deletion.
   */
  const isExcludedSeller = (seller: MarketSeller) =>
    (payeesByHost.get(seller.host.toLowerCase()) ?? []).some((payee) => excludedAddresses.has(payee.trim().toLowerCase()));
  const rankedSellers = sellers.filter((seller) => !isExcludedSeller(seller));

  // Payee → host, only for hosts that are in the settled market population. Lower-cased on both sides.
  const byPayee = new Map<string, string>();
  for (const seller of rankedSellers) {
    for (const payee of payeesByHost.get(seller.host.toLowerCase()) ?? []) {
      const key = payee.trim().toLowerCase();
      if (key && !excludedAddresses.has(key) && !byPayee.has(key)) byPayee.set(key, seller.host.toLowerCase());
    }
  }

  const joined = new Map<string, MarketIndexJoin>();
  let indexAttributed7d = 0;
  let indexDropped7d = 0;
  for (const settlement of settlements) {
    if (settlement.at < since || settlement.at > now) continue;
    const host = byPayee.get(settlement.payee);
    if (!host) {
      indexDropped7d += 1;
      continue;
    }
    indexAttributed7d += 1;
    const entry = joined.get(host) ?? { settlements: 0, lastAt: settlement.at, lastTx: settlement.tx, firstAt: settlement.at, lastHour: 0 };
    entry.settlements += 1;
    /** First blood (#605): the earliest settlement we can attribute to this seller inside the window — the clock a first-observed seller's story starts from. */
    if (entry.firstAt === undefined || settlement.at < entry.firstAt) entry.firstAt = settlement.at;
    if (settlement.at > now - 3_600_000) entry.lastHour = (entry.lastHour ?? 0) + 1;
    if (settlement.at > entry.lastAt) {
      entry.lastAt = settlement.at;
      entry.lastTx = settlement.tx;
    }
    joined.set(host, entry);
  }

  /**
   * The pair, computed from the same listing set the ranking uses (#625) — so the two figures can never describe different populations.
   * The facts carry the duplicate rule's two inputs (#1083): identical figures plus a shared payee or hostname stem.
   */
  const operatorSummary = summariseOperatorFacts(
    rankedSellers.map((seller) => ({
      host: seller.host,
      transfers7d: seller.settlements7d,
      income7dUsd: seller.income7dUsd,
      payees: payeesByHost.get(seller.host.toLowerCase()) ?? [],
    })),
  );
  const sellerCohorts = countSellerCohorts(rankedSellers.map((seller) => seller.host));

  /** A seller's own hourly baseline over the window — the only fair comparison for "is this hot right now". */
  const hourlyBaseline = (settlements7d: number | null) => (settlements7d && settlements7d > 0 ? settlements7d / (7 * 24) : 0);

  const rows: MarketRow[] = rankedSellers.map((seller) => {
    const payees = (payeesByHost.get(seller.host.toLowerCase()) ?? []).map((payee) => payee.toLowerCase());
    return {
      rank: 0,
      host: seller.host,
      name: seller.name,
      settlements7d: seller.settlements7d,
      payers7d: seller.payers7d,
      income7dUsd: seller.income7dUsd,
      valuePerTransferUsd: valuePerTransfer(seller.income7dUsd, seller.settlements7d),
      networks: seller.networks,
      base: seller.base,
      live: seller.live ?? null,
      checkedAt: seller.checkedAt,
      lastCheck: seller.lastCheck ?? null,
      probe: seller.probe ?? null,
      provenance: seller.provenance,
      payees,
      heat: null,
      firstAt: null,
      indexed: payees.length === 0 ? null : (joined.get(seller.host.toLowerCase()) ?? { settlements: 0, lastAt: 0, lastTx: "" }),
      partnerApp: partnerAppForHost(seller.host),
    };
  });
  rows.sort(
    (a, b) =>
      (b.settlements7d ?? -1) - (a.settlements7d ?? -1) ||
      a.host.localeCompare(b.host),
  );
  rows.forEach((row, index) => {
    row.rank = index + 1;
    /**
     * Heat and first blood are computed **after** the join is attached, because both are facts about the settlements rather than about the listing.
     */
    const hour = row.indexed?.lastHour ?? 0;
    const expected = hourlyBaseline(row.settlements7d);
    row.heat = hour >= 2 && expected > 0 && hour > expected * 3 ? "hot" : hour >= 2 && expected > 0 && hour > expected * 1.5 ? "warm" : null;
    row.firstAt = row.indexed?.firstAt ?? null;
    row.behind = null;
  });

  /**
   * **Distance to the lead** (#631 follow-up), filled once the leader is known — it is a fact about two rows, so it cannot be computed inside the per-row loop.
   * A leader's own distance is `0`; a row with no attributed settlement has no distance rather than a fabricated one.
   */
  const leaderHour = rows.reduce((max, row) => Math.max(max, row.indexed?.lastHour ?? 0), 0);
  if (leaderHour > 0) {
    for (const row of rows) {
      const hour = row.indexed?.lastHour ?? null;
      row.behind = hour === null ? null : Math.max(0, leaderHour - hour);
    }
  }

  const windowSettlements = settlements.filter((settlement) => settlement.at >= since && settlement.at <= now);
  return {
    now,
    source: MARKET_SOURCE,
    rows,
    summary: {
      marketSellers: sellers.length,
      operatorSummary,
      sellerCohorts,
      ranked: rows.length,
      excludedFromRanking: sellers.length - rankedSellers.length,
      withKnownPayee: rows.filter((row) => row.indexed !== null).length,
      withoutPayee: rows.filter((row) => row.indexed === null).length,
      indexSettlements7d: windowSettlements.length,
      /**
       * The three-second question (#605): **has anything settled in the last hour?** Counted from the index join, which is the only window we can attribute —
       * a seller whose payee we never saw cannot be counted here, and the number says `attributed` rather than claiming to be all traffic.
       */
      settledLastHour: rows.filter((row) => row.indexed !== null && row.indexed.lastAt > now - 3_600_000).length,
      /**
       * The leader is decided by settlements **in the last hour**, ties broken by recency — the same rule a seller can read on the page. `since` is the earliest
       * settlement still inside that hour for the leader, which is when the current run began (we cannot know when a rival last led without history, and inventing
       * that would be a claim we cannot support).
       */
      /** Filled once the leader is known, just below — `behind` is a fact about two rows, not one. */
      king: (() => {
        const live = rows
          .filter((row) => row.indexed !== null && (row.indexed.lastHour ?? 0) > 0)
          .sort((a, b) => (b.indexed?.lastHour ?? 0) - (a.indexed?.lastHour ?? 0) || (b.indexed?.lastAt ?? 0) - (a.indexed?.lastAt ?? 0));
        const [leader, second] = live;
        if (!leader) return null;
        return {
          host: leader.host,
          settlementsLastHour: leader.indexed?.lastHour ?? 0,
          gap: (leader.indexed?.lastHour ?? 0) - (second?.indexed?.lastHour ?? 0),
          since: leader.indexed?.lastAt ?? null,
          runnerUp: second?.host ?? null,
        };
      })(),
      /** Sellers whose most recent attributed settlement is inside the last hour — the ones a visitor can go and look at. */
      hot: rows
        .filter((row) => row.indexed !== null && row.indexed.lastAt > now - 3_600_000)
        .sort((a, b) => (b.indexed?.lastAt ?? 0) - (a.indexed?.lastAt ?? 0))
        .slice(0, 5)
        .map((row) => ({ host: row.host, rank: row.rank, settlements7d: row.settlements7d, lastAt: row.indexed?.lastAt ?? null, lastTx: row.indexed?.lastTx ?? null })),
      indexAttributed7d,
      indexDropped7d,
      truncated,
    },
  };
}

/** host (lower-cased) → the Base payees our probe recorded for it. The join's only source, and it is committed data. */
export function directoryPayees(snapshot: DirectorySnapshot = DIRECTORY): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const row of snapshot.rows) {
    if (!EVM_ADDRESS.test(row.payTo)) continue;
    const host = row.host.trim().toLowerCase();
    const payee = row.payTo.trim().toLowerCase();
    const payees = map.get(host) ?? [];
    if (!payees.includes(payee)) payees.push(payee);
    map.set(host, payees);
  }
  return map;
}

/** The tab label for the probe population — the second tab, never the default. */
export function probeTabLabel(probedSellers: number): string {
  return `Probed sample · our probe · ${probedSellers} hosts`;
}

/**
 * The population the probe's host count is over (#962).
 *
 * `probedSellers` is a name from before #962, but the unit was never a distinct payee: the probe calls host
 * listings. Every published count built on it says "host listings" so a reader cannot read it as the market's
 * distinct-payee seller count.
 */
export const PROBE_POPULATION = "probed host listings with a Base payee";

/** The probe's snapshot date, from the same committed directory as the count. */
export const PROBE_SNAPSHOT_DATE = DIRECTORY.verifiedOn;

/** `377 probed host listings with a Base payee` — the count with its unit, no date. */
export function probePopulationLabel(count: number): string {
  return `${count.toLocaleString("en-US")} ${PROBE_POPULATION}`;
}

/** `377 probed host listings with a Base payee, verified 2026-12-05` — a count a reader can check. */
export function probePopulationSentence(count: number, date: string | null = PROBE_SNAPSHOT_DATE): string {
  return `${probePopulationLabel(count)}, verified ${date ?? "undated"}`;
}

/* ---------- formatting: one place, so the page and its tests read the same sentence ---------- */

const PAD = (value: number) => String(value).padStart(2, "0");

/** `2026-11-27 23:26:06 UTC` — always UTC, never a visitor's zone. */
export function formatUtc(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

/** `2d 11h ago` / `3h 12m ago` / `41s ago`. */
export function formatAgo(now: number, at: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h ago`;
}

/** `04h 12m 39s`, the reign clock. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${PAD(Math.floor(total / 3600))}h ${PAD(Math.floor((total % 3600) / 60))}m ${PAD(total % 60)}s`;
}

/** `00:12:39.1234` — the time left before the Daily Sprint resets. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${PAD(Math.floor(total / 3600))}:${PAD(Math.floor((total % 3600) / 60))}:${PAD(total % 60)}`;
}

/**
 * `1d 05h 43m 12s` — the season countdown.
 *
 * The daily sprint fits in `HH:MM:SS`; a seven-day season does not, and `168:00:00` makes a reader do arithmetic.
 * The seconds are kept because the value is re-derived on the board's normal 15-second refresh and a countdown that
 * only moves once an hour reads as broken.
 */
export function formatLongCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days}d ${PAD(hours)}h ${PAD(minutes)}m ${PAD(seconds)}s`;
  return `${PAD(hours)}h ${PAD(minutes)}m ${PAD(seconds)}s`;
}

/** `$0.1620` — four decimals, because settlement amounts on x402 live at the sub-cent end. */
export function formatUsd(value: number): string {
  return `$${value.toFixed(4)}`;
}

/**
 * **Income ÷ transfers for one host listing (#1083).** The field that says what kind of business a row is: $0.001 is a metered utility, $0.02 a normal API,
 * $1.15 a product. It is deliberately `null` when either input is unknown or the denominator is zero — a missing measurement is not a price of zero.
 */
export function valuePerTransfer(income7dUsd: number | null, settlements7d: number | null): number | null {
  if (typeof income7dUsd !== "number" || typeof settlements7d !== "number") return null;
  if (!Number.isFinite(income7dUsd) || !Number.isFinite(settlements7d)) return null;
  if (settlements7d <= 0) return null;
  return income7dUsd / settlements7d;
}

/**
 * `$0.000973` / `$0.0189` / `$1.15` — enough decimals to keep a sub-cent value from rounding to `$0.00`.
 *
 * The four-decimal `formatUsd` is right for a settlement amount and wrong here: the whole point of the column is the $0.000973 tier. This keeps six
 * decimals below a cent, four below a dollar, and two above it, so the figure's precision matches its magnitude rather than one format pretending to fit all.
 */
export function formatValuePerTransfer(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "unknown";
  if (value === 0) return "$0.000000";
  if (value < 0.000001) return "<$0.000001";
  const digits = value < 0.01 ? 6 : value < 1 ? 4 : 2;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** `0xc64a…43bc`. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

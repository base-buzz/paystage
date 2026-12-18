/**
 * the402pump — the arena's pure half.
 *
 * The game lives on `the402pump.fun` and nowhere else (decisions, 2026-12-02): 402board.com is a different business, so
 * every URL this module produces is on the game's own host and the page carries that host as its canonical.
 *
 * Three rules this file exists to keep:
 *
 *  1. **A score is read from settlements, never from HTTP calls** (#643). Nothing here counts a request.
 *  2. **Every settlement is labelled `external` or `self-funded`** — recorded, never blocked, never judged. The label is
 *     derived: a settlement is self-funded when the payer address is one the same seller controls (its own payee, or
 *     another payee in the same seller's set). A settlement with no recorded payer is `unknown` and is counted as that,
 *     never folded into either side.
 *  3. **Season 1 is points only** (2026-12-02): no prize pool, no payout. The standings show the split per seller and
 *     `unknown` where a figure cannot be derived, because a zero would be a claim we cannot back.
 *
 * The market ledger and the arena ledger never share a sentence — see `LEDGER_LINE` below, which is deliberately two
 * sentences: the first names the market, the second carries the labelled figures with no arena vocabulary in it.
 */
import type { MarketRow, MarketView, Settlement } from "@/lib/board-model";
import { MARKET_SOURCE } from "@/lib/listings";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import ARENA_CAPTURE from "@/lib/arena-capture.generated.json";
import { emptySplit, splitTotal, type Provenance, type Split } from "@/lib/arena-provenance";
import { largestSettlement } from "@/lib/arena-ledger";
import type { ProvenanceLabel } from "@/lib/provenance";

/** The game's canonical origin. Nothing in the arena links to another property's home. */
export const ARENA_HOST = "https://the402pump.fun";

/** Absolute URLs on the game's own host, never the visitor's — canonical links must not follow a proxy. */
export function arenaUrl(path = "/"): string {
  return `${ARENA_HOST}${path === "/" ? "/" : path}`;
}

/** The in-game path for one seller's settlement tape. Lower-case because every host comparison is lower-case. */
export function arenaSellerPath(host: string): string {
  return `/arena/seller/${encodeURIComponent(host.toLowerCase())}`;
}

export const ARENA_NAME = "the402pump";
export const ARENA_SEASON = "season 1";

/** The one line that answers the name: no ticker, no sale, and the numbers come from the chain. */
export const NO_TOKEN_LINE = "The numbers come from the chain; nothing here is for sale.";

export const SEASON_RULE =
  "Season 1 scores points only. There is no prize pool and no payout, and points are never bought.";

/** The points rule a reader needs beside a row that cannot carry a point figure (#1309). */
export { SEASON_POINTS_NOTE } from "@/lib/arena-social";

/**
 * #715: the ten-second answer. A stranger should not have to infer what the game is from a wordmark and panel
 * headings, and the page must not imply a join that does not exist. Rendered above the fold and asserted verbatim by
 * `tests/arena-purpose.test.ts`, so this fixture string and the page cannot drift.
 */
export const ARENA_PURPOSE =
  "the402pump is a live, points-only ranking of x402 API sellers by the USDC transfers they receive on Base mainnet — not by HTTP calls. You can browse every seller and settlement now, or join with a handle to earn opening points and keep the same handle and all-time rank across a reload and a season reset.";

/** The unit beside every card count: the observatory's reported 7-day count, published as a relative index — not calls, not our events index, not settled value (R169). */
export const CARD_COUNT_UNIT = `${TRANSFERS_INDEX_LABEL} · 7d`;

/** Where the Observatory API is, so a card count can be checked at its source. */
export const OBSERVATORY_SOURCE_URL = "https://logicnodes.io/v1/observatory/providers";

/** The public source of the board query, so the events-index figures can be checked. */
export const BOARD_QUERY_SOURCE_URL =
  "https://github.com/base-buzz/paystage/blob/main/apps/console/src/lib/board.ts";

/** The public source of the arena's derivations and labels. */
export const ARENA_SOURCE_URL =
  "https://github.com/base-buzz/paystage/blob/main/apps/console/src/lib/arena.ts";

/**
 * The card count's provenance, tied to the later of the two captures the card now prints.
 *
 * #670 changed the displayed count from the 2026-12-01 listings snapshot to the 2026-12-06 observatory
 * capture, so that the number and its signed change share the same pair of dates. The provenance string
 * says so; keeping the old date here would label a newer number with an older snapshot.
 */
export const CARD_COUNT_PROVENANCE =
  `Snapshot of ${ARENA_CAPTURE.to}: ${MARKET_SOURCE.definition}.`;

/** The external / self-funded split beside a card count has a different source: our events index, not the capture. */
export const CARD_SPLIT_PROVENANCE =
  "The external / self-funded split is ours: events-index settlements joined to the seller's payee over our own current 7 days, not the capture's window.";

/** What the ledger's count and dollar figures are read from, in the reader's words. */
export const LEDGER_SOURCE =
  "Read from our events index — settled or pay rows with a transaction hash — not from the RPC log stream and not from HTTP calls.";

/** What the leaderboard row's order means, and what it does not. */
export const STANDINGS_SOURCE =
  "Each row is one x402 seller, ordered by the USDC transfers (settlements) our events index joined to its payee in the last 7 days. A point total needs the season rule, and it is not shipped, so the column says unknown instead of a number.";

/** The seller tape's method, in the reader's words, so the page and its test share one sentence. */
export const SELLER_TAPE_SOURCE =
  "Every line is one settlement to this seller's payee in the last 7 days, from the same cached events read as the leaderboard: transaction hash, date, amount, the external / self-funded / unknown label and the payer label.";

/** The empty tape is a sentence, never a zero: no labelled settlement is not the same as no money. */
export const NO_SELLER_SETTLEMENT = "No labelled settlement in the 7-day window.";

/** The chain sidebar is a listing fact; name the population, the snapshot and its date so the number has a provenance. */
export const CHAINS_SOURCE =
  `Host listings in the committed listings snapshot captured ${MARKET_SOURCE.capturedOn} that accept the network — not distinct payees. It is a listing fact and it is never ranked.`;

/**
 * #654: the provenance vocabulary lives in `arena-provenance.ts` so a client panel can format a rank without
 * importing this module's listings snapshot. These re-exports keep every existing `@/lib/arena` import working.
 */
export {
  EXTERNAL_DEFINITION,
  SELF_FUNDED_DEFINITION,
  addSplit,
  emptySplit,
  normaliseProvenance,
  rankComposition,
  splitLabel,
  splitTotal,
  type Provenance,
  type Split,
} from "@/lib/arena-provenance";

/**
 * Which addresses a seller controls: every payee our probe recorded for it. A payer in this set is the seller paying
 * itself, which is a real transaction and a legitimate one — it is labelled, not blocked.
 */
export function controlledAddresses(market: MarketView | null): Map<string, Set<string>> {
  const byPayee = new Map<string, Set<string>>();
  if (!market) return byPayee;
  for (const row of market.rows) {
    const own = new Set(row.payees.map((p) => p.toLowerCase()));
    if (own.size === 0) continue;
    for (const payee of own) byPayee.set(payee, own);
  }
  return byPayee;
}

/**
 * The provenance of one settlement, derived from the two addresses, never from a motive.
 *
 * #734 split this out of `labelSettlement` so the live stream can label a decoded Transfer without first pretending it
 * is an `events` row. The rule is unchanged and lives in exactly one place.
 */
export function labelAddresses(
  payer: string | null | undefined,
  payee: string,
  controlled: Map<string, Set<string>>,
): Provenance {
  const from = payer ? payer.toLowerCase() : null;
  if (!from) return "unknown";
  const to = payee.toLowerCase();
  if (from === to) return "self-funded";
  if (controlled.get(to)?.has(from)) return "self-funded";
  return "external";
}

/** The provenance of one settlement, derived from the payer, never from a motive. */
export function labelSettlement(settlement: Settlement, controlled: Map<string, Set<string>>): Provenance {
  return labelAddresses(settlement.payer, settlement.payee, controlled);
}

/** Payee → the market seller that owns it, so a settlement can be named without a second query. */
export function hostByPayee(market: MarketView | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!market) return out;
  for (const row of market.rows) {
    for (const payee of row.payees) out.set(payee.toLowerCase(), row.host);
  }
  return out;
}

export const ARENA_WINDOW_DAYS = 7;

/**
 * What a score is allowed to be read from. Not a request count, not a page view, not a call: the rows `readBoard()`
 * already fetched from `events`, filtered to `decision in (settled, pay)`, a non-null transaction hash and a positive
 * USDC amount. `board.ts` owns that query and the minute-long cache; this module only derives from its output.
 *
 * A reviewer can check the claim in three commands:
 *
 *   grep -nE "request[.:=)]|\breq[.:=)]|\bheaders[.:=)]|fetch\(" apps/console/src/lib/arena.ts
 *     → no match: no request object, no header read and no network call in the score path (the words may appear in
 *       comments; the pattern looks for code that would use them).
 *   grep -n "deriveStandings\|deriveLedger\|deriveCards" -r apps/console/src
 *     → call sites are the arena page and this file; every one passes `read.settlements`.
 *   grep -n "decision=in.(settled,pay)\|tx_hash=not.is.null\|amount_usdc=gt.0" apps/console/src/lib/board.ts
 *     → the query that feeds those functions, with the settlement filters on it.
 *
 * The test `tests/arena-scoring.test.ts` asserts the same three facts from the source and from the functions' output,
 * so the claim is a gate rather than a comment.
 */
export const SCORE_SOURCE = "events rows with decision in (settled, pay), tx_hash not null and amount_usdc > 0";

/** One sentence for a page or a review: the score is settlement evidence, never the inbound request. */
export const SCORE_RULE =
  "A score is derived only from settled event rows read through the cached board query; an inbound request never increments it.";

export interface LedgerLine {
  at: number;
  host: string | null;
  payee: string;
  amountUsd: number;
  provenance: Provenance;
  /** The transaction hash, so a stranger can open the settlement on Basescan instead of trusting the tape. */
  tx: string;
}

export interface ArenaLedger {
  /** Settlements in the window, across every payee we can see — not only the sellers we can name. */
  settlements: number | null;
  grossUsd: number | null;
  externalUsd: number | null;
  selfFundedUsd: number | null;
  unknownUsd: number | null;
  /** Newest first, for the tape. */
  tape: LedgerLine[];
  /**
   * The largest USDC settlement in the window, when one exists. This is the row the page links to BaseScan; a
   * reader should not have to pick the largest amount out of the tape themselves.
   */
  topSettlement?: LedgerLine | null;
}

/** The honest empty: every figure `null`, so the page prints `unknown` and never `$0.00`. */
export const NO_LEDGER: ArenaLedger = {
  settlements: null,
  grossUsd: null,
  externalUsd: null,
  selfFundedUsd: null,
  unknownUsd: null,
  tape: [],
  topSettlement: null,
};

export function deriveLedger(
  settlements: Settlement[] | null,
  market: MarketView | null,
  now: number,
): ArenaLedger {
  if (!settlements) return NO_LEDGER;
  const since = now - ARENA_WINDOW_DAYS * 86_400_000;
  const controlled = controlledAddresses(market);
  const hosts = hostByPayee(market);
  const window = settlements.filter((s) => s.at >= since);
  if (window.length === 0) {
    return { settlements: 0, grossUsd: 0, externalUsd: 0, selfFundedUsd: 0, unknownUsd: 0, tape: [], topSettlement: null };
  }
  let gross = 0;
  const byLabel: Record<Provenance, number> = { external: 0, "self-funded": 0, unknown: 0 };
  const lines = window.map((s) => {
    const label = labelSettlement(s, controlled);
    gross += s.amountUsd;
    byLabel[label] += s.amountUsd;
    return {
      at: s.at,
      host: hosts.get(s.payee.toLowerCase()) ?? null,
      payee: s.payee,
      amountUsd: s.amountUsd,
      provenance: label,
      tx: s.tx,
    } satisfies LedgerLine;
  });
  const tape = lines.slice(0, 24);
  return {
    settlements: window.length,
    grossUsd: gross,
    externalUsd: byLabel.external,
    selfFundedUsd: byLabel["self-funded"],
    unknownUsd: byLabel.unknown,
    tape,
    topSettlement: largestSettlement(lines),
  };
}

/**
 * #670/#1123: the signed change, from two dated captures only where they share a `checkedAt` window.
 *
 * `arena-capture.generated.json` holds the observatory's 7-day transfer count for each host on `from` and `to`,
 * plus the two groups (`window-ended-unchanged` / `window-moved`) and their medians. A host's `transfers7d` is a
 * seven-day count whose window end is its `checkedAt` date; when that date moved between the captures, the
 * subtraction compares two different weeks — a period change, not growth (R329). The generator emits `deltaPct`
 * only for a shared window, so the card and standing rows print `+x%` only for those hosts and fall back to no
 * figure (with the reason on hover) for a moved or unreadable window.
 */
export const ARENA_CAPTURE_DATES = { from: ARENA_CAPTURE.from, to: ARENA_CAPTURE.to } as const;

export const ARENA_CAPTURE_DEFINITION =
  `Change in the observatory's 7-day USDC-transfer count per host, ${ARENA_CAPTURE.from} → ${ARENA_CAPTURE.to}, ` +
  "quoted only where both captures carry the same checkedAt window end date. A window-moved difference is a period change, not growth; a change from zero has no percentage and is omitted, never invented.";

export interface WindowGroup {
  label: string;
  n: number;
  medianPopulation: number;
  medianChangePct: number | null;
  medianReason?: string;
}

export interface ArenaWindowComparison {
  rule: string;
  groups: Record<"window-ended-unchanged" | "window-moved", WindowGroup>;
  differs: boolean;
  windowUnknown: { label: string; n: number; note: string };
  alsoTrue: string;
}

export const ARENA_WINDOW_COMPARISON = ARENA_CAPTURE.windowComparison as ArenaWindowComparison;

export interface DeltaEntry {
  /** The observatory's count on the later capture. Shown as the card's number when present. */
  transfers7d: number;
  previousTransfers7d: number;
  /** Null unless the two captures share a `checkedAt` window (or a change has no denominator). */
  deltaPct: number | null;
  windowStatus: "window-ended-unchanged" | "window-moved" | "window-unknown";
  sharedWindow: boolean;
  windowEndedFrom: string | null;
  windowEndedTo: string | null;
  windowReason: string | null;
}

/** The two-capture entry for one host, or null when either side is missing. */
export function captureFor(host: string | null): DeltaEntry | null {
  if (!host) return null;
  const entry = (ARENA_CAPTURE.byHost as Record<string, DeltaEntry | undefined>)[host.toLowerCase()];
  return entry ?? null;
}

/** Why a host keeps its counts but prints no change: the checkedAt window did not match or could not be read. */
export function captureWindowNote(entry: DeltaEntry | null): string | null {
  if (!entry || entry.sharedWindow) return null;
  if (entry.windowStatus === "window-moved") {
    return `CheckedAt window moved ${entry.windowEndedFrom ?? "unknown"} → ${entry.windowEndedTo ?? "unknown"}: a period change, not growth — no change figure is quoted.`;
  }
  return "CheckedAt window is missing on one side: the captures do not share a window, so no change figure is quoted.";
}

/** `+16.6%` · `−26.3%` · `0.0%` — the sign is explicit, and the minus is U+2212 so it reads as a value. */
export function formatDelta(pct: number): string {
  if (!Number.isFinite(pct)) return "—";
  const rounded = Math.round(pct * 10) / 10;
  if (rounded > 0) return `+${rounded.toFixed(1)}%`;
  if (rounded < 0) return `−${Math.abs(rounded).toFixed(1)}%`;
  return "0.0%";
}

/** A group's median with its population; a null median prints its reason, never 0. */
export function formatGroupMedian(group: WindowGroup): string {
  if (group.medianChangePct === null) return group.medianReason ?? "median not computed";
  return `median ${formatDelta(group.medianChangePct)} (n = ${group.medianPopulation})`;
}

const unchangedGroup = ARENA_WINDOW_COMPARISON.groups["window-ended-unchanged"];
const movedGroup = ARENA_WINDOW_COMPARISON.groups["window-moved"];

/**
 * The page's window-group sentence: both groups with their medians and populations, the unreadable-window
 * count, and the two caveats that survive the split.
 */
export const ARENA_CAPTURE_WINDOW_GROUPS_LINE =
  `Checked by checkedAt window (${ARENA_CAPTURE_DATES.from} → ${ARENA_CAPTURE_DATES.to}): ` +
  `${unchangedGroup.label} — ${formatGroupMedian(unchangedGroup)}; ` +
  `${movedGroup.label} — ${formatGroupMedian(movedGroup)} ` +
  "(a moved window is a period change, not growth).";

export const ARENA_CAPTURE_WINDOW_NOTE =
  `${ARENA_CAPTURE_WINDOW_GROUPS_LINE} ` +
  `${ARENA_WINDOW_COMPARISON.windowUnknown.n} host${ARENA_WINDOW_COMPARISON.windowUnknown.n === 1 ? "" : "s"} ` +
  "carry no readable checkedAt window on one side and are not compared. " +
  "A capture can mix windows in both directions, so any unfiltered statistic mixes two weeks; " +
  "a host still carrying a stale window can never read zero transfers, so a zero-rate counted from an unfiltered capture is understated.";

/** The class that carries the colour: green for up, the loss token for down, muted for flat. */
export function deltaClass(pct: number): string {
  if (pct > 0) return "arena-delta-up";
  if (pct < 0) return "arena-delta-down";
  return "arena-delta-flat";
}

export interface ArenaCard {
  rank: number;
  host: string;
  settlements7d: number | null;
  payers7d: number | null;
  heat: "hot" | "warm" | null;
  split: Split;
  /** Signed change between the two dated observatory captures, or null when the window is not shared. */
  deltaPct: number | null;
  /** Why a null change is null (window moved or unreadable), when a capture entry exists. */
  deltaNote?: string | null;
}

/**
 * Twelve cards — the coin-card shape, with a `no token` chip where a ticker would be.
 *
 * #670 measured six rows in the space where the reference fits twelve; the first-screen condition
 * is ≥10, so the list is long enough to fill the panel instead of stopping halfway down it.
 */
export const ARENA_CARDS = 12;

export function deriveCards(market: MarketView | null, settlements: Settlement[] | null, now: number): ArenaCard[] {
  if (!market) return [];
  const controlled = controlledAddresses(market);
  const since = now - ARENA_WINDOW_DAYS * 86_400_000;
  const byPayee = new Map<string, string>();
  for (const row of market.rows) for (const payee of row.payees) byPayee.set(payee.toLowerCase(), row.host.toLowerCase());
  const splitByHost = new Map<string, Split>();
  for (const s of settlements ?? []) {
    if (s.at < since) continue;
    const host = byPayee.get(s.payee.toLowerCase());
    if (!host) continue;
    const split = splitByHost.get(host) ?? emptySplit();
    const label = labelSettlement(s, controlled);
    if (label === "external") split.external += 1;
    else if (label === "self-funded") split.selfFunded += 1;
    else split.unknown += 1;
    splitByHost.set(host, split);
  }
  return market.rows.slice(0, ARENA_CARDS).map((row) => {
    const capture = captureFor(row.host);
    return {
      rank: row.rank,
      host: row.host,
      // The later capture when we have one, so the number and its change come from the same pair of dates.
      settlements7d: capture ? capture.transfers7d : row.settlements7d,
      payers7d: row.payers7d,
      heat: row.heat ?? null,
      split: splitByHost.get(row.host.toLowerCase()) ?? emptySplit(),
      deltaPct: capture?.sharedWindow ? capture.deltaPct : null,
      deltaNote: captureWindowNote(capture),
    };
  });
}

export interface Standing {
  rank: number;
  host: string;
  split: Split;
  /** The number of labelled settlements behind this row in the 7-day window. Always at least 1 for a row. */
  settlements7d: number;
  /** The row's 7-day figure: the sum of the settlement amounts in the tape. */
  usd7d: number;
  /** Signed change from the same observatory pair; a market fact beside a game rank, labelled as such. */
  deltaPct: number | null;
  /** Why a null change is null (window moved or unreadable), when a capture entry exists. */
  deltaNote?: string | null;
}

/**
 * The season standings.
 *
 * `points` is deliberately absent: a point total is a game rule, and the rule that would make it auditable (the VERIFIED
 * payout proof and the exploit log) is not shipped. The standings therefore show the order and the composition of each
 * score — the two facts that are derivable from labelled settlements — and the page prints `unknown` for the points
 * figure rather than inventing a conversion from settlements to points.
 */
export function deriveStandings(settlements: Settlement[] | null, market: MarketView | null, now: number): Standing[] {
  if (!settlements || !market) return [];
  const since = now - ARENA_WINDOW_DAYS * 86_400_000;
  const controlled = controlledAddresses(market);
  const hosts = hostByPayee(market);
  const byHost = new Map<string, { split: Split; usd: number }>();
  for (const s of settlements) {
    // The window is closed at both ends: a future timestamp is not in the last seven days.
    if (s.at < since || s.at > now) continue;
    const host = hosts.get(s.payee.toLowerCase());
    if (!host) continue;
    const row = byHost.get(host) ?? { split: emptySplit(), usd: 0 };
    const label = labelSettlement(s, controlled);
    if (label === "external") row.split.external += 1;
    else if (label === "self-funded") row.split.selfFunded += 1;
    else row.split.unknown += 1;
    row.usd += s.amountUsd;
    byHost.set(host, row);
  }
  return [...byHost.entries()]
    .sort((a, b) => splitTotal(b[1].split) - splitTotal(a[1].split))
    .slice(0, 8)
    .map(([host, row], i) => {
      const capture = captureFor(host);
      return {
        rank: i + 1,
        host,
        split: row.split,
        settlements7d: splitTotal(row.split),
        usd7d: row.usd,
        deltaPct: capture?.sharedWindow ? capture.deltaPct : null,
        deltaNote: captureWindowNote(capture),
      };
    });
}

/** One line of a seller's tape. `payerLabel` is `unknown` exactly when the payer address is missing. */
export interface SellerSettlement {
  tx: string;
  at: number;
  amountUsd: number;
  provenance: Provenance;
  payer: string | null;
  /** `dev-loadgen` / `our-probe` / `operator-agent` / `unknown-agent`, or `unknown` when no payer was recorded. */
  payerLabel: ProvenanceLabel | "unknown";
}

/**
 * A seller's labelled settlements in the 7-day window, newest first.
 *
 * `settlements` and `totalUsd` are `null` when the index or the seller is unknown, and also when the seller has no
 * labelled settlement: the page says `No labelled settlement in the 7-day window.`, never `0` or `$0.00`. A null
 * there is the honest empty this page shares with the ledger and the leaderboard.
 */
export interface SellerTape {
  host: string;
  settlements: number | null;
  totalUsd: number | null;
  externalUsd: number | null;
  selfFundedUsd: number | null;
  unknownUsd: number | null;
  tape: SellerSettlement[];
}

export function deriveSellerTape(
  settlements: Settlement[] | null,
  market: MarketView | null,
  host: string,
  now: number,
): SellerTape {
  const empty: SellerTape = {
    host: host.toLowerCase(),
    settlements: null,
    totalUsd: null,
    externalUsd: null,
    selfFundedUsd: null,
    unknownUsd: null,
    tape: [],
  };
  if (!settlements || !market) return empty;

  const seller = market.rows.find((row) => row.host.toLowerCase() === host.toLowerCase());
  if (!seller) return empty;

  /**
   * Resolve the seller through the same payee→host map as `deriveStandings`, not through this row's payee list alone.
   * A payee listed by two sellers must be attributed to the same one on the row and on the tape, or the tape's sum can
   * disagree with the figure it is supposed to explain.
   */
  const hosts = hostByPayee(market);
  const wanted = seller.host.toLowerCase();
  const controlled = controlledAddresses(market);
  const since = now - ARENA_WINDOW_DAYS * 86_400_000;
  const lines: SellerSettlement[] = [];
  let externalUsd = 0;
  let selfFundedUsd = 0;
  let unknownUsd = 0;
  for (const settlement of settlements) {
    if (settlement.at < since || settlement.at > now) continue;
    if (hosts.get(settlement.payee.toLowerCase())?.toLowerCase() !== wanted) continue;
    const label = labelSettlement(settlement, controlled);
    if (label === "external") externalUsd += settlement.amountUsd;
    else if (label === "self-funded") selfFundedUsd += settlement.amountUsd;
    else unknownUsd += settlement.amountUsd;
    lines.push({
      tx: settlement.tx,
      at: settlement.at,
      amountUsd: settlement.amountUsd,
      provenance: label,
      payer: settlement.payer,
      payerLabel: settlement.payer ? settlement.provenance : "unknown",
    });
  }
  if (lines.length === 0) return empty;
  lines.sort((a, b) => b.at - a.at || a.tx.localeCompare(b.tx));
  return {
    host: seller.host.toLowerCase(),
    settlements: lines.length,
    totalUsd: externalUsd + selfFundedUsd + unknownUsd,
    externalUsd,
    selfFundedUsd,
    unknownUsd,
    tape: lines,
  };
}

export interface ChainRow {
  chain: string;
  /** Sellers in the committed listings snapshot that accept this network — a listing fact, not a settlement count. */
  sellers: number | null;
}

const CHAINS = ["Base", "Solana", "Polygon", "Arbitrum", "World"];

export function deriveChains(market: MarketView | null): ChainRow[] {
  if (!market) return CHAINS.map((chain) => ({ chain, sellers: null }));
  return CHAINS.map((chain) => {
    const sellers = market.rows.filter((row: MarketRow) =>
      row.networks.some((n) => n.toLowerCase().includes(chain.toLowerCase())),
    ).length;
    return { chain, sellers };
  });
}

/** `00:11:53` — the clock a reader can compare across two views. Always UTC. */
export function utcClock(ms: number): string {
  return new Date(ms).toISOString().slice(11, 19);
}

/** `2026-12-02 00:11 UTC` — the same instant with its date, for the header. */
export function utcStamp(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16);
}

/** `$1,204.18` — or `unknown`, which is a complete sentence and never a zero. */
export function usd(value: number | null | undefined): string {
  if (value === null || value === undefined) return "unknown";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The two-sentence ledger rule: market first, then the labelled figures in a sentence with no arena vocabulary. */
export const LEDGER_HEADLINE =
  "Settlements on Base mainnet, the last 7 days, read from our events index — one week to the read time.";

/**
 * The de-duplication definition the audit asks for, in the reader's words. `normalizeSettlements` keeps one row per
 * transaction hash, so a retried log cannot be counted twice.
 */
export const SETTLEMENT_DEFINITION =
  "One settlement is one USDC transfer to a seller payee, counted once per transaction hash.";

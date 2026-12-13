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

/** The game's canonical origin. Nothing in the arena links to another property's home. */
export const ARENA_HOST = "https://the402pump.fun";

/** Absolute URLs on the game's own host, never the visitor's — canonical links must not follow a proxy. */
export function arenaUrl(path = "/"): string {
  return `${ARENA_HOST}${path === "/" ? "/" : path}`;
}

export const ARENA_NAME = "the402pump";
export const ARENA_SEASON = "season 1";

/** The one line that answers the name: no ticker, no sale, and the numbers come from the chain. */
export const NO_TOKEN_LINE = "The numbers come from the chain; nothing here is for sale.";

export const SEASON_RULE =
  "Season 1 scores points only. There is no prize pool and no payout, and points are never bought.";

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
  "Each row is one x402 seller, ordered by the USDC transfers (settlements) our events index joined to its payee in the last 7 days. It counts settlements, not entries and not HTTP calls. A point total needs the season rule, and it is not shipped, so the column says unknown instead of a number.";

/**
 * #1070: the published leaderboard must state its count basis in plain words.
 *
 * The design point the row exists for: if the ladder could be advanced per HTTP call or per identity, it would
 * measure throughput rather than skill. The seller leaderboard therefore counts **settlements** (one USDC transfer,
 * once per transaction hash), while the player ladders count **entries** (credited arena rows). The two are never
 * merged into one unlabelled number, and this sentence is rendered beside the rows and carried in the JSON.
 */
export const LEADERBOARD_COUNTS = "settlements" as const;

export const LEADERBOARD_BASIS =
  "Count basis: settlements — one USDC transfer to a seller's payee on Base mainnet, counted once per transaction hash. It counts settlements, not entries: entries (player actions) are a different ladder and are counted separately, and HTTP calls are never counted.";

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
}

/** The honest empty: every figure `null`, so the page prints `unknown` and never `$0.00`. */
export const NO_LEDGER: ArenaLedger = {
  settlements: null,
  grossUsd: null,
  externalUsd: null,
  selfFundedUsd: null,
  unknownUsd: null,
  tape: [],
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
    return { settlements: 0, grossUsd: 0, externalUsd: 0, selfFundedUsd: 0, unknownUsd: 0, tape: [] };
  }
  let gross = 0;
  const byLabel: Record<Provenance, number> = { external: 0, "self-funded": 0, unknown: 0 };
  const tape: LedgerLine[] = [];
  for (const s of window) {
    const label = labelSettlement(s, controlled);
    gross += s.amountUsd;
    byLabel[label] += s.amountUsd;
    if (tape.length < 24) {
      tape.push({
        at: s.at,
        host: hosts.get(s.payee.toLowerCase()) ?? null,
        payee: s.payee,
        amountUsd: s.amountUsd,
        provenance: label,
        tx: s.tx,
      });
    }
  }
  return {
    settlements: window.length,
    grossUsd: gross,
    externalUsd: byLabel.external,
    selfFundedUsd: byLabel["self-funded"],
    unknownUsd: byLabel.unknown,
    tape,
  };
}

/**
 * #670: the signed change, from two dated captures rather than from a guess.
 *
 * `arena-capture.generated.json` holds the observatory's 7-day transfer count for each host on
 * `from` and `to`. A row prints `+x%` only where both captures carry a count; where they do not,
 * the row prints a dash and says why on hover. The previous lane's placeholder was honest but
 * inert — the loss colour never reached a number. This is the smallest thing that makes it mean
 * something: one real percentage, signed, in the palette the spec already requires.
 */
export const ARENA_CAPTURE_DATES = { from: ARENA_CAPTURE.from, to: ARENA_CAPTURE.to } as const;

export const ARENA_CAPTURE_DEFINITION =
  `Change in the observatory's 7-day USDC-transfer count per host, ${ARENA_CAPTURE.from} → ${ARENA_CAPTURE.to}. ` +
  "A host needs a count on both dates; a change from zero has no percentage and is omitted, never invented.";

export interface DeltaEntry {
  /** The observatory's count on the later capture. Shown as the card's number when present. */
  transfers7d: number;
  previousTransfers7d: number;
  deltaPct: number;
}

/** The two-capture entry for one host, or null when either side is missing. */
export function captureFor(host: string | null): DeltaEntry | null {
  if (!host) return null;
  const entry = (ARENA_CAPTURE.byHost as Record<string, DeltaEntry | undefined>)[host.toLowerCase()];
  return entry ?? null;
}

/** `+16.6%` · `−26.3%` · `0.0%` — the sign is explicit, and the minus is U+2212 so it reads as a value. */
export function formatDelta(pct: number): string {
  if (!Number.isFinite(pct)) return "—";
  const rounded = Math.round(pct * 10) / 10;
  if (rounded > 0) return `+${rounded.toFixed(1)}%`;
  if (rounded < 0) return `−${Math.abs(rounded).toFixed(1)}%`;
  return "0.0%";
}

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
  /** Signed change between the two dated observatory captures, or null when there are not two. */
  deltaPct: number | null;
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
      deltaPct: capture ? capture.deltaPct : null,
    };
  });
}

export interface Standing {
  rank: number;
  host: string;
  split: Split;
  /** Signed change from the same observatory pair; a market fact beside a game rank, labelled as such. */
  deltaPct: number | null;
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
  const byHost = new Map<string, Split>();
  for (const s of settlements) {
    if (s.at < since) continue;
    const host = hosts.get(s.payee.toLowerCase());
    if (!host) continue;
    const split = byHost.get(host) ?? emptySplit();
    const label = labelSettlement(s, controlled);
    if (label === "external") split.external += 1;
    else if (label === "self-funded") split.selfFunded += 1;
    else split.unknown += 1;
    byHost.set(host, split);
  }
  return [...byHost.entries()]
    .sort((a, b) => splitTotal(b[1]) - splitTotal(a[1]))
    .slice(0, 8)
    .map(([host, split], i) => ({
      rank: i + 1,
      host,
      split,
      deltaPct: captureFor(host)?.deltaPct ?? null,
    }));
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

/**
 * the402pump deck — the pure helpers shared by the three columns.
 *
 * Every aggregate on the deck carries three facts in the same view: its `as of` instant in
 * New Zealand time, the window it counts, and `n`. This module owns those formatters and the
 * two derived counters the top card needs, so a component cannot quietly drop one of them.
 */
import type { ArenaCard, ArenaLedger } from "@/lib/arena";
import { ARENA_CAPTURE_DATES } from "@/lib/arena";
import type { MarketView, Settlement } from "@/lib/board-model";

export const DECK_WINDOW = "7d";
export const DECK_WINDOW_DAYS = 7;
export const DECK_WINDOW_MS = DECK_WINDOW_DAYS * 86_400_000;
/** A capture older than three days is visibly stale rather than silently presented as live. */
export const DECK_STALE_AFTER_MS = 72 * 60 * 60 * 1000;
/** The leaderboard's Live chip is only green while the last settlement is under ten minutes old. */
export const DECK_LIVE_MS = 10 * 60 * 1000;

/** `2026-12-07 01:00 NZDT` — NZ local time, never UTC, computed rather than hand-added. */
export function formatNzdt(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-NZ", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")} ${get("timeZoneName")}`;
}

/** `a few seconds ago`-free, explicit UTC instant for a machine-readable attribute. */
export function isoInstant(ms: number): string {
  return new Date(ms).toISOString();
}

/** Whole numbers with grouping; an unreadable value is `unknown`, never zero. */
export function integer(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unknown";
  return Math.round(value).toLocaleString("en-US");
}

/** The compact form for the four counter cells, e.g. `5.7K`, `12`, `34`. */
export function compact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (Math.abs(value) < 1000) return String(Math.round(value));
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

/** The observatory capture's age against the read instant. */
export function isCaptureStale(now: number, captureDate: string = ARENA_CAPTURE_DATES.to): boolean {
  const captured = Date.parse(`${captureDate}T23:59:59Z`);
  if (!Number.isFinite(captured)) return true;
  return now - captured > DECK_STALE_AFTER_MS;
}

export function msCompact(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "unknown";
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}

export interface DeckTotals {
  settlements: number | null;
  sellers: number | null;
  agents: number | null;
  window: typeof DECK_WINDOW;
  asOf: string;
  asOfIso: string;
  lastSettlementAt: number | null;
  live: boolean;
  stale: boolean;
  captureDate: string;
}

/** The four real counters on the leaderboard top card, read from the same board and settlement window. */
export function deriveDeckTotals(
  settlements: Settlement[] | null,
  market: MarketView | null,
  ledger: ArenaLedger,
  now: number,
): DeckTotals {
  const since = now - DECK_WINDOW_MS;
  const windowSettlements = settlements ? settlements.filter((s) => s.at >= since && s.at <= now) : null;
  const agents =
    windowSettlements === null
      ? null
      : new Set(
          windowSettlements
            .map((s) => s.payer?.toLowerCase())
            .filter((payer): payer is string => Boolean(payer)),
        ).size;
  const lastSettlementAt = windowSettlements && windowSettlements.length > 0
    ? Math.max(...windowSettlements.map((s) => s.at))
    : null;
  return {
    settlements: ledger.settlements,
    sellers: market ? (market.summary?.ranked ?? market.rows.length) : null,
    agents,
    window: DECK_WINDOW,
    asOf: formatNzdt(now),
    asOfIso: isoInstant(now),
    lastSettlementAt,
    live: lastSettlementAt !== null && now - lastSettlementAt <= DECK_LIVE_MS,
    stale: isCaptureStale(now),
    captureDate: ARENA_CAPTURE_DATES.to,
  };
}

/** The top-decile transfer count the HOT badge is computed against for the rows on screen. */
export function heatThreshold(cards: readonly ArenaCard[]): number {
  const values = cards
    .map((card) => card.settlements7d)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * 0.9) - 1));
  return values[index]!;
}

/** HOT = transfers in the top decile of the rows on screen AND at least two external payers in the window. */
export function isHot(card: ArenaCard, threshold: number): boolean {
  return (
    card.settlements7d !== null &&
    Number.isFinite(card.settlements7d) &&
    card.settlements7d >= threshold &&
    card.split.external >= 2
  );
}

/** Ticker band text: one line per live fact, all of them real or explicitly absent. */
export function tickerItems(ledger: ArenaLedger, totals: DeckTotals): string[] {
  const head = ["BASE MAINNET", "LIVE"];
  const items: string[] = [];
  if (ledger.settlements === null) {
    items.push("settlement index unreadable");
  } else if (ledger.tape.length === 0) {
    items.push(`no settlement in window ${totals.window}`);
  } else {
    for (const line of ledger.tape.slice(0, 4)) {
      items.push(
        `${line.host ?? "unattributed"} · ${line.amountUsd.toFixed(2)} USDC · ${line.provenance} · tx ${line.tx.slice(0, 10)}… · seen ${formatNzdt(line.at).slice(11)}`,
      );
    }
  }
  items.push(`window ${totals.window}`, `n ${ledger.settlements === null ? "unknown" : integer(ledger.settlements)}`, `as of ${totals.asOf}`);
  return [...head, ...items];
}

/** A signed change's tone in the deck palette: green up, red down, muted flat. */
export function splitClass(pct: number): "deck-up" | "deck-down" | "deck-flat" {
  if (pct > 0) return "deck-up";
  if (pct < 0) return "deck-down";
  return "deck-flat";
}

/** A compact split string for a 56px row; the full composition stays in the row's title. */
export function splitCompact(split: { external: number; selfFunded: number; unknown: number }): string {
  const total = split.external + split.selfFunded + split.unknown;
  if (total <= 0) return "split unknown";
  const parts: string[] = [];
  const pct = (value: number) => Math.round((value / total) * 100);
  if (split.external > 0) parts.push(`${pct(split.external)}% external`);
  if (split.selfFunded > 0) parts.push(`${pct(split.selfFunded)}% self`);
  if (split.unknown > 0) parts.push(`${pct(split.unknown)}% unknown`);
  return parts.join(" / ");
}

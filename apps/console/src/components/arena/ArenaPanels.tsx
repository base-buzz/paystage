"use client";

/**
 * the402pump — the deck surface, rendered from our own data.
 *
 * This file is presentation only: every figure it prints arrives as a prop from `lib/arena.ts`, which derives it from the
 * settlement read. The deck grammar (64 px shell, 32 px strip, 56 px rows, right-aligned tabular figures, panel chrome)
 * follows `docs/plan/pumpfun-deck.md`; the values that document measured are used here, and the values it does not carry
 * are locally chosen and named in the lane report.
 *
 * The evidence layer is deliberately in the same pixels: every panel carries `as of <time NZDT>` and a window, every
 * aggregate carries `n`, and a panel whose data is past its freshness limit says `STALE` rather than merely losing a
 * pulse. A value only flashes when a real diff says it changed (`ArenaPulse`/`TapeList`), never on a heartbeat.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { ArenaCard, ArenaLedger, ChainRow, Standing } from "@/lib/arena";
import { COIN_PROVENANCE, coinFor, NO_COIN_REASON, type SellerCoin } from "@/lib/seller-coins";
import {
  ARENA_CAPTURE_DATES,
  ARENA_CAPTURE_DEFINITION,
  ARENA_HOST,
  ARENA_NAME,
  ARENA_PURPOSE,
  ARENA_SEASON,
  ARENA_SOURCE_URL,
  BOARD_QUERY_SOURCE_URL,
  CARD_COUNT_PROVENANCE,
  CARD_COUNT_UNIT,
  CARD_SPLIT_PROVENANCE,
  CHAINS_SOURCE,
  EXTERNAL_DEFINITION,
  LEDGER_HEADLINE,
  LEADERBOARD_BASIS,
  LEADERBOARD_COUNTS,
  LEDGER_SOURCE,
  SELF_FUNDED_DEFINITION,
  SCORE_RULE,
  SEASON_RULE,
  SETTLEMENT_DEFINITION,
  STANDINGS_SOURCE,
  deltaClass,
  formatDelta,
  splitLabel,
  usd,
} from "@/lib/arena";
import { nzClock, nzStamp, nzZone } from "@/lib/arena-time";
import { BASESCAN_TX, shortAddress } from "@/lib/board-model";

import { ArenaSearch } from "./ArenaSearch";
import { ArenaLive } from "./ArenaLive";

/** The three avatar tints are decorative only; the figure beside them is the fact. */
const TINTS = ["#60A5FA", "#FB923C", "#F472B6", "#C084FC", "#66FF99", "#FFE666"];

/**
 * The freshness limit this surface declares. The board read is cached for at most a minute; anything older than six
 * hours is not "a quiet board", it is stale, and the stamp says so. The observatory capture used by the Coins panel has
 * its own, tighter test (two days) because it is a snapshot date rather than a request time.
 */
export const ARENA_STALE_AFTER_MS = 6 * 3_600_000;
export const ARENA_CAPTURE_STALE_AFTER_MS = 2 * 86_400_000;

const OWNING_PROPERTY = new URL(ARENA_HOST).host;

const HEAT_MEANING =
  "HOT is computed, not decorative: at least 2 settlements in the last hour and more than 3× this seller's own hourly " +
  "baseline from its 7-day count.";

function isStale(now: number, capturedOn?: string): boolean {
  if (!capturedOn) return false;
  const capturedAt = Date.parse(`${capturedOn}T00:00:00.000Z`);
  return Number.isFinite(capturedAt) && now - capturedAt > ARENA_CAPTURE_STALE_AFTER_MS;
}

/**
 * The as-of cell every panel and the live strip share.
 *
 * `data-arena-asof` is the clock the pulse rewrites; the surrounding `as of … · <window>` never moves, so a reader can
 * always tell which instant and which window the number belongs to. `data-window` makes that machine-checkable.
 */
export function AsOf({
  now,
  window,
  stale = false,
}: {
  now: number;
  window: string;
  stale?: boolean;
}) {
  return (
    <span
      className={`arena-asof${stale ? " is-stale" : ""}`}
      data-arena-asof-stamp
      data-window={window}
      data-stale={stale ? "true" : "false"}
      title={
        stale
          ? "The data behind this panel is older than its declared freshness limit; the time below is the render time."
          : "The time this panel's data was read, in New Zealand local time."
      }
    >
      {stale ? <b className="arena-asof-stale">STALE · </b> : null}
      as of <span className="arena-asof-clock" data-arena-asof>{nzClock(now)}</span> {nzZone(now)} · {window}
    </span>
  );
}

interface Tab {
  id: string;
  label: string;
}

/**
 * The reference's panel chrome: icon, title, tab row, collapse and kebab. Collapse works; the kebab is deliberately inert
 * and says so, because a menu that opens nothing is a worse lie than no menu.
 */
function PanelChrome({
  id,
  title,
  icon,
  tabs,
  activeTab,
  onTab,
  window,
  n,
  stale,
  className = "",
  foot,
  children,
}: {
  id: string;
  title: string;
  icon: string;
  tabs?: Tab[];
  activeTab?: string;
  onTab?: (id: string) => void;
  window: string;
  n: number | null;
  stale: boolean;
  className?: string;
  foot: ReactNode;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const bodyId = `${id}-body`;
  return (
    <section
      id={id}
      className={`arena-panel ${className}`}
      data-panel={id}
      data-window={window}
      data-arena-n={n === null ? "unknown" : String(n)}
      data-stale={stale ? "true" : "false"}
      aria-label={title}
    >
      <header className="arena-panel-head">
        <span className="arena-panel-icon" aria-hidden="true">
          {icon}
        </span>
        <h2 className="arena-panel-title">{title}</h2>
        <span className="arena-panel-window" data-window={window}>
          {window}
        </span>
        <span className="arena-panel-n" data-arena-n={n === null ? "unknown" : String(n)}>
          n {n === null ? "unknown" : n}
        </span>
        <div className="arena-panel-actions">
          <button
            type="button"
            className="arena-panel-btn"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            title={collapsed ? "Expand this panel" : "Collapse this panel"}
            onClick={() => setCollapsed((value) => !value)}
          >
            <span aria-hidden="true">{collapsed ? "▸" : "▾"}</span>
            <span className="arena-visually-hidden">{collapsed ? "Expand" : "Collapse"}</span>
          </button>
          <button
            type="button"
            className="arena-panel-btn arena-panel-kebab"
            aria-disabled="true"
            title="Pane options are inert in this slice — the control is a static affordance"
            data-inert="true"
            onClick={(event) => event.preventDefault()}
          >
            ⋯<span className="arena-visually-hidden">Pane options are not wired in this slice</span>
          </button>
        </div>
      </header>
      {tabs && tabs.length > 0 ? (
        <div className="arena-panel-tabs" role="tablist" aria-label={`${title} views`}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={bodyId}
              className={`arena-tab${activeTab === tab.id ? " arena-tab-active" : ""}`}
              onClick={() => onTab?.(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="arena-panel-body" id={bodyId} hidden={collapsed} key={activeTab ?? "static"}>
        {children}
      </div>
      <div className="arena-panel-foot">{foot}</div>
    </section>
  );
}

/** The read-only coin field: a real link only where the registry has a verified entry, an explicit absence otherwise. */
export function SellerCoinField({ host, registry }: { host: string | null; registry?: Record<string, SellerCoin> }) {
  const coin = coinFor(host, registry);
  if (!coin) {
    return (
      <span className="arena-notoken" title={NO_COIN_REASON}>
        no token
      </span>
    );
  }
  return (
    <a
      className="arena-coin"
      href={coin.url}
      target="_blank"
      rel="noopener noreferrer"
      title={`$${coin.ticker} on ${coin.chain} — ${COIN_PROVENANCE}, verified ${coin.verifiedOn}`}
    >
      ${coin.ticker} <span aria-hidden="true">↗</span>
    </a>
  );
}

function initials(host: string): string {
  const head = host.replace(/^https?:\/\//, "").split(".")[0] ?? host;
  return head.slice(0, 2).toUpperCase();
}

/**
 * The deck shell (#1098): 64 px top bar, the reference's nav slots mapped onto destinations we actually serve, a search
 * with a working ⌘K hint, and a sign-in affordance in our words. Perps, Predict and Packs are omitted — there is no route
 * behind them here, and a dead nav item is a worse copy than a shorter list.
 */
export function ArenaHeader({ now }: { now: number }) {
  return (
    <header className="arena-deck">
      <div className="arena-deck-topbar">
        <a className="arena-deck-logo" href="/" aria-label={`${ARENA_NAME} home`}>
          <span className="arena-deck-mark" aria-hidden="true">
            402
          </span>
          <span className="arena-wordmark">{ARENA_NAME}</span>
          <span className="arena-deck-season">{ARENA_SEASON}</span>
        </a>
        <nav className="arena-deck-nav" aria-label="Primary">
          <a href="/">Home</a>
          <a href="#coins">Coins</a>
          <a href="#leaderboard">Leaderboard</a>
          <a href="#tape">Ledger</a>
          <details className="arena-deck-more">
            <summary>More</summary>
            <div className="arena-deck-moremenu">
              <a href="#social">Social</a>
              <a href="/terms">Terms</a>
            </div>
          </details>
        </nav>
        <ArenaSearch />
        <a
          className="arena-signin arena-account"
          href="#social"
          data-account="join"
          aria-label="Account — join the season with a handle, no email required"
          title="Join the season: type a handle, no account or email required"
        >
          <span className="arena-account-mark" aria-hidden="true">
            ◍
          </span>
          <span className="arena-account-label">join with a handle</span>
        </a>
      </div>
      <ArenaLive />
      <span className="arena-visually-hidden" data-arena-rendered-at={nzStamp(now)} />
    </header>
  );
}

/**
 * The purpose band stays the page's first paragraph after the shell. The copy is the exported fixture string, so the
 * ten-second answer cannot drift between the page and the test.
 */
export function ArenaPurpose() {
  return (
    <section className="arena-purpose" aria-label="What this page is for" data-arena-purpose>
      <p className="arena-purpose-text">{ARENA_PURPOSE}</p>
    </section>
  );
}

type CoinView = "all" | "movers" | "unchanged";

function coinRows(cards: ArenaCard[], view: CoinView): ArenaCard[] {
  if (view === "movers") {
    return cards.filter((card) => card.deltaPct !== null).sort((a, b) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0));
  }
  if (view === "unchanged") return cards.filter((card) => card.deltaPct === null);
  return cards;
}

/**
 * The left column: one row per seller, 56 px, with a 36 px avatar slot, ticker/name stack, right-aligned mono figure, a
 * change cell and a watchlist slot. Our content replaces the reference's: the "ticker" is a seller host, the number is
 * the observatory's reported 7-day transfer count (not a price), the change is the two-capture delta, and the state is
 * the external / self-funded split. Points print `pts unknown` because no shipped rule derives them.
 */
export function CoinsPanel({
  cards,
  now,
  unavailable,
}: {
  cards: ArenaCard[];
  now: number;
  unavailable: boolean;
}) {
  const [view, setView] = useState<CoinView>("all");
  const visible = useMemo(() => coinRows(cards, view), [cards, view]);
  const slots = view === "all" ? Array.from({ length: 12 }, (_, i) => visible[i] ?? null) : visible;
  const stale = unavailable || isStale(now, ARENA_CAPTURE_DATES.to);
  return (
    <PanelChrome
      id="coins"
      title="Coins"
      icon="◎"
      window="7d"
      n={visible.length}
      stale={stale}
      className="arena-panel-coins"
      tabs={[
        { id: "all", label: "all" },
        { id: "movers", label: "movers" },
        { id: "unchanged", label: "unchanged" },
      ]}
      activeTab={view}
      onTab={(id) => setView(id as CoinView)}
      foot={<AsOf now={now} window="7d" stale={stale} />}
    >
      <p className="arena-panel-note">
        Endpoints, not tokens — one row per x402 seller. Counts are <b>{CARD_COUNT_UNIT}</b>; the change is the
        observatory&apos;s same 7-day count, <b>{ARENA_CAPTURE_DATES.from} → {ARENA_CAPTURE_DATES.to}</b>.{" "}
        <a href={BOARD_QUERY_SOURCE_URL} target="_blank" rel="noopener noreferrer">
          Source: board query →
        </a>{" "}
        {CARD_COUNT_PROVENANCE} {CARD_SPLIT_PROVENANCE}
      </p>
      {unavailable ? (
        <p className="arena-panel-alert">No seller read. Every slot below says unknown rather than zero.</p>
      ) : null}
      {view !== "all" && visible.length === 0 ? (
        <p className="arena-panel-empty">
          {view === "movers"
            ? "No seller has a count in both dated captures, so the movers view has nothing to rank. The all view still shows every row."
            : "Every seller in this read has a signed change; the unchanged view is empty."}
        </p>
      ) : (
        <ol className="arena-card-list" aria-label="Seller rows">
          {slots.map((card, index) => (
            <li
              className="arena-card"
              key={card ? card.host : `slot-${index}`}
              data-row-id={card ? `#${card.rank}` : "—"}
              data-card-host={card?.host ?? ""}
            >
              <button
                type="button"
                className="arena-row-watch"
                disabled
                aria-label="Watchlist is not enabled on this board"
                title="Watchlist slot — the signed-out reference keeps this at 0px; this slice shows it disabled rather than pretending"
              >
                ☆
              </button>
              <span
                className="arena-avatar"
                style={{ backgroundColor: TINTS[index % TINTS.length] }}
                aria-hidden="true"
              >
                {card ? initials(card.host) : ""}
              </span>
              <div className="arena-card-id">
                <span className="arena-card-host" title={card ? `${card.host} — ${OWNING_PROPERTY}` : undefined}>
                  {card ? card.host : "unranked slot"}
                </span>
                <span className="arena-card-meta">
                  <span className="arena-card-rowid">{card ? `#${card.rank}` : "#—"}</span>{" "}
                  <span className="arena-card-state" title="Every settlement is labelled external or self-funded">
                    {card ? splitLabel(card.split) : "external unknown / self-funded unknown"}
                  </span>{" "}
                  · pts unknown · <SellerCoinField host={card ? card.host : null} />
                </span>
              </div>
              <div className="arena-card-numbers">
                <span className="arena-card-figure">
                  <span
                    className="arena-card-value"
                    data-figure="seller-reported-transfers-7d"
                    data-window="7d"
                    data-arena-count
                  >
                    {card ? (card.settlements7d ?? "unknown") : "unknown"}
                  </span>
                  {card?.deltaPct !== null && card?.deltaPct !== undefined ? (
                    <span
                      className={`arena-card-delta ${deltaClass(card.deltaPct)}`}
                      data-figure="seller-delta"
                      data-window={`${ARENA_CAPTURE_DATES.from}→${ARENA_CAPTURE_DATES.to}`}
                      title={`${ARENA_CAPTURE_DEFINITION} ${ARENA_CAPTURE_DATES.from} → ${ARENA_CAPTURE_DATES.to}: ${formatDelta(card.deltaPct)}`}
                    >
                      {formatDelta(card.deltaPct)}
                    </span>
                  ) : (
                    <span
                      className="arena-card-delta arena-delta-flat"
                      title="No count for this host in both observatory captures; a change needs two, so the cell stays empty."
                    >
                      —
                    </span>
                  )}
                </span>
                <span className="arena-card-sub" data-window="7d">
                  {CARD_COUNT_UNIT} · {OWNING_PROPERTY}
                </span>
              </div>
              {card?.heat === "hot" ? (
                <span className="arena-hot" title={HEAT_MEANING} aria-label={`HOT — ${HEAT_MEANING}`}>
                  🔥 HOT
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </PanelChrome>
  );
}

function StandingRow({ row, index }: { row: Standing; index: number }) {
  return (
    <li className="arena-standing" data-row-id={`#${row.rank}`}>
      <span className="arena-rank">{row.rank}</span>
      <span className="arena-avatar arena-avatar-sm" style={{ backgroundColor: TINTS[index % TINTS.length] }} aria-hidden="true">
        {initials(row.host)}
      </span>
      <span className="arena-standing-host">{row.host}</span>
      <span
        className={
          row.deltaPct === null
            ? "arena-standing-delta"
            : `arena-standing-delta ${deltaClass(row.deltaPct)}`
        }
        data-figure="standing-delta"
        data-window={`${ARENA_CAPTURE_DATES.from}→${ARENA_CAPTURE_DATES.to}`}
        title={
          row.deltaPct === null
            ? "No count for this host in both observatory captures; a change needs two, so the slot stays empty."
            : `${ARENA_CAPTURE_DEFINITION} ${ARENA_CAPTURE_DATES.from} → ${ARENA_CAPTURE_DATES.to}: ${formatDelta(row.deltaPct)}`
        }
      >
        {row.deltaPct === null ? "—" : formatDelta(row.deltaPct)}
      </span>
      <span className="arena-standing-spark" aria-hidden="true" title="A sparkline needs a series; the series job is not shipped" />
      <span className="arena-standing-points" data-figure="points" data-window={ARENA_SEASON}>
        pts unknown
      </span>
    </li>
  );
}

/**
 * The centre column: the leaderboard as the page's state panel. Two views — the ladder and the rule that produces it.
 * The panel carries the adopted decorative layer (`boost-glow-pulse` + `boost-grad-flow`); a stale read removes the
 * glow by moving to the stale state, so the animation is bound to freshness rather than to a timer.
 */
export function StandingsPanel({
  standings,
  now,
  unavailable,
  ledger,
}: {
  standings: Standing[];
  now: number;
  unavailable: boolean;
  ledger?: ArenaLedger;
}) {
  const [view, setView] = useState<"ladder" | "rule">("ladder");
  const leader = standings[0] ?? null;
  const stale = unavailable;
  return (
    <PanelChrome
      id="leaderboard"
      title="Leaderboard"
      icon="♛"
      window="7d"
      n={standings.length}
      stale={stale}
      className={`arena-panel-boost${stale ? " is-stale" : ""}`}
      tabs={[
        { id: "ladder", label: "ladder" },
        { id: "rule", label: "how ranked" },
      ]}
      activeTab={view}
      onTab={(id) => setView(id as "ladder" | "rule")}
      foot={<AsOf now={now} window="7d" stale={stale} />}
    >
      {view === "ladder" ? (
        <>
          <div className="arena-stage">
            <span className="arena-stage-label">Leader · {ARENA_SEASON}</span>
            <span className="arena-stage-host">{leader ? leader.host : "unknown"}</span>
            <span className="arena-stage-split">
              {leader ? splitLabel(leader.split) : "external unknown / self-funded unknown"}
            </span>
          </div>
          <ol className="arena-standings" aria-label="Leaderboard rows">
            {standings.length === 0 ? (
              <>
                <li className="arena-standing arena-standing-empty">
                  <span>{unavailable ? "No standings read." : "No seller has a labelled settlement in the window."}</span>
                </li>
                {Array.from({ length: 12 }, (_, slot) => (
                  <li
                    className="arena-standing arena-standing-slot"
                    key={`standing-slot-${slot}`}
                    data-row-id="—"
                    aria-hidden="true"
                  >
                    <span className="arena-rank">#—</span>
                    <span className="arena-avatar arena-avatar-sm arena-avatar-empty" />
                    <span className="arena-standing-host">unread slot</span>
                    <span className="arena-standing-delta">—</span>
                    <span className="arena-standing-spark" />
                    <span className="arena-standing-points">unknown</span>
                  </li>
                ))}
              </>
            ) : (
              standings.map((row, index) => <StandingRow key={row.host} row={row} index={index} />)
            )}
          </ol>
          <p className="arena-panel-absent">
            sparkline: no series for this window — the dashed cell is an absence, not a painted line.
          </p>
          <p className="arena-panel-note" data-count-basis={LEADERBOARD_COUNTS}>
            {LEADERBOARD_BASIS}
          </p>
          <p className="arena-panel-note">
            {STANDINGS_SOURCE}{" "}
            <a href={ARENA_SOURCE_URL} target="_blank" rel="noopener noreferrer">
              How a row is derived →
            </a>
          </p>
          {ledger ? (
            <p className="arena-panel-meta" data-window="7d">
              n {standings.length} rows · {ledger.settlements === null ? "unknown" : ledger.settlements} settlements in the
              7-day window · points are not derived, so the column says unknown.
            </p>
          ) : null}
        </>
      ) : (
        <div className="arena-panel-copy">
          <p data-count-basis={LEADERBOARD_COUNTS}>{LEADERBOARD_BASIS}</p>
          <p>{STANDINGS_SOURCE}</p>
          <p>{SEASON_RULE}</p>
          <p>
            The points total is not shipped: no published rule turns a settlement into a point, so this panel prints
            <b> pts unknown</b> instead of a number the page cannot defend. The rule that will make it auditable must name
            the payout proof and the exploit log first.
          </p>
          <p>{SCORE_RULE}</p>
        </div>
      )}
      <p className="arena-panel-rule">{SEASON_RULE}</p>
    </PanelChrome>
  );
}

interface TapePayload {
  ok?: boolean;
  settlements?: number | null;
  tape?: ArenaLedger["tape"];
}

const TAPE_POLL_MS = 5_000;
const NEW_ROW_MS = 1_600;

/**
 * The tape is the right column's primary list. It polls `/arena/tape` (the same cached board read) and replaces rows only
 * when the response differs by transaction hash. A newly arrived row gets `callout-highlight-blink` for 1.6 s; the count
 * gets `value-flash-up`/`-down` only when it actually moved. No interval paints a value that did not change.
 */
function TapeList({
  initial,
  initialCount,
  unavailable,
}: {
  initial: ArenaLedger["tape"];
  initialCount: number | null;
  unavailable: boolean;
}) {
  const [rows, setRows] = useState(initial);
  const [count, setCount] = useState(initialCount);
  const [newTx, setNewTx] = useState<string | null>(null);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const countRef = useRef<number | null>(initialCount);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let newTimer: number | undefined;
    let flashTimer: number | undefined;
    const tick = async () => {
      try {
        const response = await fetch("/arena/tape", { cache: "no-store", headers: { accept: "application/json" } });
        if (!response.ok) throw new Error("tape unavailable");
        const data = (await response.json()) as TapePayload;
        if (stopped || data.ok !== true) return;
        const incoming = Array.isArray(data.tape) ? data.tape : [];
        const incomingTx = new Set(incoming.map((line) => line.tx));
        const newest = incoming.find((line) => !rows.some((row) => row.tx === line.tx));
        if (newest) {
          setNewTx(newest.tx);
          if (newTimer) window.clearTimeout(newTimer);
          newTimer = window.setTimeout(() => {
            if (!stopped) setNewTx(null);
          }, NEW_ROW_MS);
        }
        // Keep local rows that are still in the stream's window, then put the newest first.
        const merged = [...incoming, ...rows.filter((row) => !incomingTx.has(row.tx))].slice(0, 8);
        setRows(merged);
        const nextCount = typeof data.settlements === "number" ? data.settlements : null;
        if (nextCount !== null && countRef.current !== null && nextCount !== countRef.current) {
          setFlash(nextCount > countRef.current ? "up" : "down");
          if (flashTimer) window.clearTimeout(flashTimer);
          flashTimer = window.setTimeout(() => {
            if (!stopped) setFlash(null);
          }, 900);
        }
        countRef.current = nextCount;
        setCount(nextCount);
      } catch {
        // Leave the last good rows on screen; the as-of stamp keeps their age visible.
      }
      if (!stopped) timer = window.setTimeout(tick, TAPE_POLL_MS);
    };
    timer = window.setTimeout(tick, TAPE_POLL_MS);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      if (newTimer) window.clearTimeout(newTimer);
      if (flashTimer) window.clearTimeout(flashTimer);
    };
  }, [rows]);

  return (
    <>
      <p className="arena-panel-metric" data-window="7d">
        <span className="arena-panel-metric-label">settlements</span>{" "}
        <b
          className={`arena-num${flash === "up" ? " is-flash-up" : flash === "down" ? " is-flash-down" : ""}`}
          data-arena-tape-count
          data-figure="window-settlements"
          data-window="7d"
        >
          {count === null ? "unknown" : count}
        </b>{" "}
        <span className="arena-panel-metric-note">n · 7d · every row carries its tx</span>
      </p>
      {rows.length === 0 ? (
        <p className="arena-panel-empty">
          {unavailable ? "No tape to read." : "No settlement in the window."}
        </p>
      ) : (
        <ol className="arena-tape" aria-label="Recent settlements">
          {rows.map((line) => (
            <li
              className={`arena-tape-row${newTx === line.tx ? " is-new" : ""}`}
              key={`${line.at}-${line.payee}-${line.tx}`}
              data-window="7d"
            >
              <span className="arena-tape-time" title={`${nzStamp(line.at)} — settlement time`}>
                {nzClock(line.at)}
              </span>
              <span className="arena-tape-host">{line.host ?? "unattributed payee"}</span>
              <span className="arena-tape-amount" data-figure="settlement-usd" data-window="7d">
                {line.amountUsd.toFixed(2)} USDC
              </span>
              <span
                className={
                  line.provenance === "self-funded" ? "arena-tape-prov arena-tape-prov-self" : "arena-tape-prov"
                }
              >
                {line.provenance} ·{" "}
                <a className="arena-host" href={BASESCAN_TX(line.tx)} target="_blank" rel="noopener noreferrer">
                  tx {shortAddress(line.tx)}
                </a>
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/**
 * The right column: the market aggregate (each figure with its window and n) plus two list views — the settlement tape
 * and the chain listing sidebar. The aggregate is always visible; the tab only changes the list underneath it.
 */
export function LedgerPanel({
  ledger,
  now,
  unavailable,
  reason,
  chains,
  sellersTotal,
}: {
  ledger: ArenaLedger;
  now: number;
  unavailable: boolean;
  reason: string | null;
  chains?: ChainRow[];
  sellersTotal?: number | null;
}) {
  const [view, setView] = useState<"tape" | "chains">("tape");
  const stale = unavailable;
  const tabs: Tab[] = chains ? [
    { id: "tape", label: "tape" },
    { id: "chains", label: "chains" },
  ] : [{ id: "tape", label: "tape" }];
  return (
    <PanelChrome
      id="tape"
      title="Market"
      icon="≋"
      window="7d"
      n={ledger.settlements}
      stale={stale}
      className="arena-panel-ledger"
      tabs={tabs}
      activeTab={view}
      onTab={(id) => setView(id as "tape" | "chains")}
      foot={<AsOf now={now} window="7d" stale={stale} />}
    >
      <p className="arena-ledger-kicker">{LEDGER_HEADLINE}</p>
      <p className="arena-ledger">
        {ledger.grossUsd === null ? (
          <>Gross settlements. External unknown, self-funded unknown.</>
        ) : (
          <>
            Gross settlements.{" "}
            <b className="arena-ledger-gross" data-figure="gross-usd" data-window="7d">
              {usd(ledger.grossUsd)}
            </b>{" "}
            external{" "}
            <b className="arena-num" data-figure="external-usd" data-window="7d">
              {usd(ledger.externalUsd)}
            </b>
            , self-funded{" "}
            <b className="arena-num" data-figure="self-funded-usd" data-window="7d">
              {usd(ledger.selfFundedUsd)}
            </b>
            .{" "}
            {ledger.unknownUsd !== null && ledger.unknownUsd > 0 ? (
              <span>
                Payer unrecorded.{" "}
                <b className="arena-num" data-figure="unknown-usd" data-window="7d">
                  {usd(ledger.unknownUsd)}
                </b>{" "}
                is counted in neither side.
              </span>
            ) : null}
          </>
        )}
      </p>
      <p className="arena-panel-loss" aria-live="polite">
        <span className="arena-loss-dot" aria-hidden="true" />
        {unavailable || ledger.unknownUsd === null
          ? "Settlements we could not attribute: unknown while the index is unreadable."
          : `${usd(ledger.unknownUsd)} of ${usd(ledger.grossUsd)} could not be attributed to a seller — inside the total, never inside a score.`}
      </p>
      <p className="arena-ledger-rule">
        {SETTLEMENT_DEFINITION} {LEDGER_SOURCE} Every settlement figure is labelled external or self-funded.{" "}
        {EXTERNAL_DEFINITION} {SELF_FUNDED_DEFINITION}
      </p>
      {unavailable ? (
        <p className="arena-panel-alert">
          The settlement index is unreadable in this build{reason ? ` (${reason})` : ""}, so every figure above says unknown
          rather than zero.
        </p>
      ) : null}
      {view === "chains" && chains ? (
        <div className="arena-chain-wrap">
          <p className="arena-panel-metric" data-window="listings snapshot">
            <span className="arena-panel-metric-label">host listings</span>{" "}
            <b className="arena-num" data-figure="chain-sellers" data-window="listings snapshot">
              {typeof sellersTotal === "number" ? sellersTotal : "unknown"}
            </b>{" "}
            <span className="arena-panel-metric-note">n · listings snapshot · not a settlement count</span>
          </p>
          <ol className="arena-chain-list" aria-label="Chains">
            {chains.map((row) => (
              <li className="arena-chain" key={row.chain} data-window="listings snapshot">
                <span className="arena-chain-dot" aria-hidden="true" />
                <span className="arena-chain-name">{row.chain}</span>
                <span className="arena-chain-value" data-figure="chain-host-listings" data-window="listings snapshot">
                  {row.sellers === null ? "unknown" : row.sellers}
                </span>
              </li>
            ))}
          </ol>
          <p className="arena-panel-note">{CHAINS_SOURCE}</p>
        </div>
      ) : (
        <TapeList initial={ledger.tape} initialCount={ledger.settlements} unavailable={unavailable} />
      )}
      <p className="arena-panel-note">
        {SCORE_RULE}{" "}
        <a href={BOARD_QUERY_SOURCE_URL} target="_blank" rel="noopener noreferrer">
          The query →
        </a>{" "}
        <a href={ARENA_SOURCE_URL} target="_blank" rel="noopener noreferrer">
          The labels →
        </a>
      </p>
    </PanelChrome>
  );
}

/** The chain sidebar, kept as a standalone export for the surfaces that still render it directly. */
export function ChainsPanel({ chains, now }: { chains: ChainRow[]; now: number }) {
  return (
    <section className="arena-panel" data-panel="chains" data-window="listings snapshot" aria-label="Chains">
      <div className="arena-panel-head">
        <span className="arena-panel-icon" aria-hidden="true">
          ⛓
        </span>
        <h2 className="arena-panel-title">Chains</h2>
        <span className="arena-chip">host listings</span>
      </div>
      <ol className="arena-chain-list">
        {chains.map((row) => (
          <li className="arena-chain" key={row.chain} data-window="listings snapshot">
            <span className="arena-chain-dot" aria-hidden="true" />
            <span className="arena-chain-name">{row.chain}</span>
            <span className="arena-chain-value">{row.sellers === null ? "unknown" : row.sellers}</span>
          </li>
        ))}
      </ol>
      <p className="arena-panel-note">{CHAINS_SOURCE}</p>
      <div className="arena-panel-foot">
        <AsOf now={now} window="listings snapshot" stale={false} />
      </div>
    </section>
  );
}

/**
 * The right-hand information rail.
 *
 * The reference's fourth column is Perps, which returned a Cloudflare 403 and is unverified, so this rail is built
 * from the data this page actually has: the settlement states in the same 7-day window, the newest rows with their
 * timestamps, and the tx link each row came from. The social layer continues underneath it in the same scroll area,
 * so the application shell keeps three content columns and the rail carries the density without inventing a ticker.
 */
export function SettlementRail({
  ledger,
  now,
  children,
}: {
  ledger: ArenaLedger;
  now: number;
  children?: ReactNode;
}) {
  const stale = ledger.settlements === null;
  const states: Array<{ id: "external" | "self-funded" | "unknown"; label: string; amount: number | null }> = [
    { id: "external", label: "external", amount: ledger.externalUsd },
    { id: "self-funded", label: "self-funded", amount: ledger.selfFundedUsd },
    { id: "unknown", label: "unattributed", amount: ledger.unknownUsd },
  ];
  return (
    <aside
      className="arena-rail"
      data-panel="rail"
      data-window="7d"
      data-stale={stale ? "true" : "false"}
      data-arena-n={ledger.settlements === null ? "unknown" : String(ledger.settlements)}
      aria-label="Settlement information rail"
    >
      <header className="arena-rail-head">
        <span className="arena-panel-icon" aria-hidden="true">
          ≡
        </span>
        <h2 className="arena-panel-title">Settlements</h2>
        <span className="arena-panel-window">7d</span>
        <span className="arena-panel-n">n {ledger.settlements === null ? "unknown" : ledger.settlements}</span>
      </header>
      <div className="arena-rail-scroll">
        <section className="arena-rail-states" aria-label="Settlement states">
          <h3 className="arena-rail-kicker">state · window 7d</h3>
          <ul className="arena-rail-state-list">
            {states.map((state) => (
              <li className={`arena-rail-state arena-rail-state-${state.id}`} key={state.id}>
                <span className="arena-rail-dot" aria-hidden="true" />
                <span className="arena-rail-state-label">{state.label}</span>
                <b className="arena-rail-state-value" data-figure={`state-${state.id}`} data-window="7d">
                  {state.amount === null ? "unknown" : usd(state.amount)}
                </b>
              </li>
            ))}
          </ul>
          <p className="arena-rail-rule">
            Every settlement is labelled by the payer it recorded; a missing payer stays unattributed, never folded
            into either side.
          </p>
        </section>

        <section className="arena-rail-rows" aria-label="Newest settlements">
          <h3 className="arena-rail-kicker">
            newest rows · {ledger.tape.length === 0 ? "none" : ledger.tape.length} shown
          </h3>
          {ledger.tape.length === 0 ? (
            <>
              <p className="arena-rail-empty">
                {stale ? "No tape read; the rail says unknown rather than empty." : "No settlement in the window."} The
                slots below are placeholders, not rows.
              </p>
              <ol className="arena-rail-list" aria-hidden="true">
                {Array.from({ length: 8 }, (_, slot) => (
                  <li className="arena-rail-row arena-rail-row-slot" key={`rail-slot-${slot}`}>
                    <span className="arena-rail-time">—</span>
                    <span className="arena-rail-host">unread slot</span>
                    <span className="arena-rail-amount">unknown</span>
                    <span className="arena-rail-prov arena-rail-prov-unknown">unknown</span>
                    <span className="arena-rail-tx">—</span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <ol className="arena-rail-list">
              {ledger.tape.map((line) => (
                <li className="arena-rail-row" key={`${line.at}-${line.payee}-${line.tx}`} data-window="7d">
                  <time
                    className="arena-rail-time"
                    dateTime={new Date(line.at).toISOString()}
                    title={`${nzStamp(line.at)} — settlement time`}
                  >
                    {nzClock(line.at)}
                  </time>
                  <span className="arena-rail-host" title={line.host ?? line.payee}>
                    {line.host ?? "unattributed payee"}
                  </span>
                  <span className="arena-rail-amount" data-figure="settlement-usd" data-window="7d">
                    {line.amountUsd.toFixed(2)} USDC
                  </span>
                  <span className={`arena-rail-prov arena-rail-prov-${line.provenance}`}>{line.provenance}</span>
                  <a
                    className="arena-rail-tx"
                    href={BASESCAN_TX(line.tx)}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`${line.tx} — open on Basescan`}
                  >
                    tx {shortAddress(line.tx)} ↗
                  </a>
                </li>
              ))}
            </ol>
          )}
        </section>

        {children}
      </div>
      <div className="arena-rail-foot">
        <AsOf now={now} window="7d" stale={stale} />
      </div>
    </aside>
  );
}

export function ArenaFooter({ now }: { now: number }) {
  return (
    <footer className="arena-footer">
      <span>{ARENA_HOST}</span>
      <span>{ARENA_SEASON}</span>
      <span>score read from settlements, never from HTTP calls</span>
      <span className="arena-marker" title="conformance marker for the arena spec">
        data-arena
      </span>
      <span>read {nzStamp(now)}</span>
    </footer>
  );
}

export { nzClock, nzStamp, nzZone } from "@/lib/arena-time";

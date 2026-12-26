import type { ArenaLedger } from "@/lib/arena";
import type { LoopBoard } from "@/lib/arena-loop-contract";
import { nzClock, nzStamp } from "@/lib/arena-time";
import { basescanTx, topSettlementOf } from "@/lib/arena-ledger";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { DeckRow } from "./DeckRow";
import { TopSettlementLink } from "./TopSettlementLink";

/** The rail's header controls: the same measured set the other data panels carry. */
const CONTROLS: DeckControlId[] = ["filters", "split-down", "split-right", "expand", "close", "kebab"];

const TABS: DeckTab[] = [
  { id: "tape", label: "Tape" },
  { id: "networks", label: "Networks" },
];

/** A money figure the read did not give is `unknown`, never `0.00`: the same rule every other panel follows. */
function money(value: number | null): string {
  return value === null ? "unknown" : `${value.toFixed(2)} USDC`;
}

/** The LIVE state is a freshness fact, never a decoration: it is bound to the newest settlement's age. */
export const LIVE_WINDOW_MS = 10 * 60 * 1000;

export function isSettlementLive(newestAt: number | undefined, now: number): boolean {
  return newestAt !== undefined && now - newestAt < LIVE_WINDOW_MS;
}

export interface StocksColumnProps {
  ledger: ArenaLedger;
  now: number;
  unavailable: boolean;
  /** #1098: the loop's closures and refusals, newest first, on the right rail. */
  board?: LoopBoard | null;
  boardReason?: string | null;
}

/**
 * The verdict ticker: recent closures and refusals with their row ids and times, newest at the top.
 *
 * A verdict is a `loop.events` transition (`closed`, `failed`) or a refused `lane_spawn`, not a mood. An unreachable
 * board is a named absence and never an empty list, because a quiet ticker and an unread one are different facts.
 */
export function VerdictTicker({ board, reason, now }: { board: LoopBoard | null; reason: string | null; now: number }) {
  if (!board) {
    return (
      <section className="deck-verdicts" data-verdict-ticker="unavailable" aria-label="Recent closures and refusals">
        <p className="deck-verdicts-head">verdicts</p>
        <p className="deck-empty">{reason ?? "the loop board is unavailable — no verdicts to show, not a quiet loop"}</p>
      </section>
    );
  }
  if (board.ticker.length === 0) {
    return (
      <section className="deck-verdicts" data-verdict-ticker="empty" aria-label="Recent closures and refusals">
        <p className="deck-verdicts-head">verdicts</p>
        <p className="deck-empty">no closure or refusal recorded</p>
      </section>
    );
  }
  return (
    <section className="deck-verdicts" data-verdict-ticker="live" aria-label="Recent closures and refusals">
      <p className="deck-verdicts-head">
        verdicts <span>· newest first · n {board.ticker.length}</span>
      </p>
      <ol className="deck-verdict-list">
        {board.ticker.slice(0, 10).map((verdict) => (
          <li
            className="deck-verdict"
            key={`${verdict.id ?? verdict.at}-${verdict.rowId ?? "none"}`}
            data-verdict={verdict.verdict}
            data-row-id={verdict.rowId ?? undefined}
          >
            <span className={`deck-verdict-chip deck-verdict-chip--${verdict.verdict}`}>{verdict.verdict}</span>
            <span className="deck-verdict-row">{verdict.rowId === null ? "#—" : `#${verdict.rowId}`}</span>
            <span className="deck-verdict-time">{nzClock(Date.parse(verdict.at))}</span>
            <span className="deck-verdict-title" title={[verdict.title, verdict.reason].filter(Boolean).join(" — ") || undefined}>
              {verdict.title ?? verdict.reason ?? "—"}
            </span>
          </li>
        ))}
      </ol>
      <p className="deck-verdicts-foot">as of {nzStamp(now)}</p>
    </section>
  );
}

/**
 * Column 4 — LEDGER (the right-hand rail; the reference calls this slot Stocks).
 *
 * The reference's fourth panel, with the same chrome and our content: the settlement tape, newest first. Each row is a
 * real USDC settlement — amount, network and time — and the amount itself opens its BaseScan transaction. The rail
 * says `LIVE` only while the newest one is under ten minutes old. An unreadable read is an absence, not a zero: the
 * rows disappear and the rail says so.
 *
 * #1309: the column carries `id="ledger"` for the top bar's Ledger tab, leads with the largest settlement's BaseScan
 * link (the same transaction the seller column surfaces), and every tape row's amount is its own BaseScan anchor.
 *
 * #1098: the rail also carries the verdict ticker — recent closures and refusals with row ids and times, newest first.
 */
export function StocksColumn({ ledger, now, unavailable, board = null, boardReason = null }: StocksColumnProps) {
  const rows = ledger.tape.slice(0, 12);
  const newest = rows[0]?.at;
  const live = isSettlementLive(newest, now);
  const topSettlement = topSettlementOf(ledger);

  return (
    <DeckColumn
      id="stocks"
      anchorId="ledger"
      title="Ledger"
      controls={CONTROLS}
      tabs={TABS}
      defaultTab="tape"
      sample={false}
      aside={
        <>
          <span
            className={live ? "deck-live-chip" : "deck-stale-chip"}
            data-stocks-state={live ? "live" : newest === undefined ? "empty" : "stale"}
            title={
              newest === undefined
                ? "No settlement in the window"
                : `Newest settlement ${nzStamp(newest)} · ${live ? "under" : "over"} 10 minutes old`
            }
          >
            {live ? <span className="deck-live-dot" aria-hidden="true" /> : null}
            {live ? "LIVE" : "STALE"}
          </span>
          <span className="deck-count-chip" data-window="7d">
            n {ledger.settlements ?? "unknown"}
          </span>
        </>
      }
    >
      {topSettlement ? <TopSettlementLink settlement={topSettlement} /> : null}
      <VerdictTicker board={board} reason={boardReason} now={now} />
      {rows.length === 0 ? (
        <div className="deck-stocks-empty" data-stocks-empty={unavailable ? "unavailable" : "empty"}>
          <p className="deck-tape-end-label">{unavailable ? "Tape unavailable" : "No tape"}</p>
          <p className="deck-empty">
            {unavailable
              ? "the settlement read is unavailable — no tape to show, not an empty one"
              : "no USDC settlement in the window"}
          </p>
        </div>
      ) : (
        <>
          <ol className="deck-row-list" aria-label="Recent USDC settlements">
            {rows.map((line) => {
              const secondary = `Base · ${line.provenance}${line.host ? ` · ${line.host}` : ""}`;
              return (
                <DeckRow
                  key={line.tx}
                  href={basescanTx(line.tx)}
                  primaryHref={basescanTx(line.tx)}
                  external
                  avatar={line.host ?? line.payee}
                  shape="square"
                  mock={false}
                  primary={`${line.amountUsd.toFixed(2)} USDC`}
                  secondary={secondary}
                  secondaryTitle={secondary}
                  figures={[{ value: nzClock(line.at), figure: "settlement-time" }]}
                  label={`${line.amountUsd.toFixed(2)} USDC on Base${line.host ? ` for ${line.host}` : ""}, ${line.provenance}, settled ${nzStamp(line.at)}`}
                />
              );
            })}
          </ol>
          {/*
            The tape ends here, and the panel says so instead of leaving a void. A short tape (three settlements is a
            real week) used to leave ~600px of nothing beside three dense columns, which reads as a broken panel. This
            plate fills the remaining height with the window's own figures — the population the tape is the tail of —
            so the emptiness is an ending with a number in it, not an absence.
          */}
          <div className="deck-tape-tail" data-tape-tail>
            <div className="deck-tape-end">
              <p className="deck-tape-end-label">End of tape</p>
              <p className="deck-tape-end-line">
                {rows.length}
                {typeof ledger.settlements === "number" ? ` of ${ledger.settlements}` : ""} settlements ·{" "}
                {money(ledger.grossUsd)} gross
              </p>
              <p className="deck-tape-end-line deck-tape-end-split">
                external {money(ledger.externalUsd)} · self-funded {money(ledger.selfFundedUsd)}
              </p>
              <p className="deck-tape-end-note">newest first · Base mainnet · 7-day window</p>
            </div>
          </div>
        </>
      )}
    </DeckColumn>
  );
}

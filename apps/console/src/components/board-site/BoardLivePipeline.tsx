"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The board's live pipeline (#632): settlements arrive as cards, and **a card animates because it arrived, never on a timer**.
 *
 * This is the surface that uses `/api/board/settlements?since=` (the cursor API). The poll asks "what is new since X" and renders only what came back, so an
 * unchanged window renders nothing — no re-render of the same cards, no spinner pretending to work, no animation without a change behind it.
 *
 * **What it is honest about:** the cursor is over the committed snapshot, not the chain. The strip says `snapshot` and shows the capture time; the live chain
 * stream is #734's Durable Object. When the snapshot is old, the strip says how old rather than pulsing a green dot at a number that moved days ago.
 */
interface Card {
  at?: string;
  tx?: string;
  txHash?: string;
  seller?: string;
  sellerName?: string;
  host?: string;
  payTo?: string;
  buyer?: string;
  buyerCount?: number;
  amountUsdc?: number;
  usdc?: number;
  kind?: string;
  count?: number;
}

/** The five totals the committed snapshot already derives — the pipeline strip shows these, and no sixth. */
interface Totals {
  transfers1h: number;
  cards: number;
  usdc: number;
  addresses: number;
  buyers: number;
}

interface Payload {
  cursor: string;
  generatedAt: string;
  cards: Card[];
  totals: Totals;
  mode: string;
}

type LiveCard = Card & { key: string; fresh: boolean };

const POLL_MS = 5_000;
/** One flash per arrival, then ordinary. 620 ms is long enough to see and short enough not to strobe. */
const FLASH_MS = 620;
const CARD_LIMIT = 8;

/** An address is unreadable in full and a hash is longer; six and four characters are enough to tell two apart. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatUsdc(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function count(value: number): string {
  return value.toLocaleString("en-US");
}

/** How old the snapshot is, in words, so the strip never implies fresher data than it has. Exported for the test. */
export function ageLabelFor(generatedAt: string): string {
  const at = Date.parse(generatedAt);
  if (!Number.isFinite(at)) return "capture time unknown";
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 2) return "captured just now";
  if (minutes < 60) return `captured ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `captured ${hours}h ago` : `captured ${Math.round(hours / 24)}d ago`;
}

/** Do two snapshot totals describe the same five numbers? Used to decide whether a poll changed anything worth rendering. */
export function sameTotals(a: Totals | null, b: Totals | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.transfers1h === b.transfers1h && a.cards === b.cards && a.usdc === b.usdc && a.addresses === b.addresses && a.buyers === b.buyers;
}

/**
 * Does this poll carry new data? **This is the "no element loops without a data change" rule, in one function.**
 *
 * A five-second timer must not re-render the same cards, re-animate the same flash or repaint the same totals. When the cursor returns no cards, the snapshot
 * and its five totals are identical, and therefore the answer is `false` — the component returns before touching state. A new card, a new snapshot or a new
 * total is a real change and returns `true`.
 */
export function pollChanged(
  prev: { loaded: boolean; generatedAt: string | null; totals: Totals | null },
  body: Pick<Payload, "cards" | "generatedAt" | "totals">,
): boolean {
  if (!prev.loaded) return true;
  if (body.cards.length > 0) return true;
  return body.generatedAt !== prev.generatedAt || !sameTotals(prev.totals, body.totals);
}

export function BoardLivePipeline({ initial, onArrival }: { initial?: Payload | null; onArrival?: (at: number) => void }) {
  const [cards, setCards] = useState<LiveCard[]>([]);
  const [totals, setTotals] = useState<Totals | null>(initial?.totals ?? null);
  const [generatedAt, setGeneratedAt] = useState<string | null>(initial?.generatedAt ?? null);
  const [state, setState] = useState<"idle" | "live" | "failed">(initial ? "live" : "idle");
  const cursor = useRef<string | null>(initial?.cursor ?? null);
  const loaded = useRef<boolean>(initial !== null && initial !== undefined);
  const generatedRef = useRef<string | null>(initial?.generatedAt ?? null);
  const totalsRef = useRef<Totals | null>(initial?.totals ?? null);
  /**
   * #635: the Arena needs to know *when a card actually arrived* to run its ten-minute quiet rule. This is a callback
   * about the existing arrival path, not a second animation path — the flash below is still the only one, and a caller
   * that omits this prop (the Market tab) sees exactly the component it saw before.
   */
  const onArrivalRef = useRef(onArrival);
  onArrivalRef.current = onArrival;

  useEffect(() => {
    let stopped = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    const flashTimers = new Set<ReturnType<typeof setTimeout>>();

    const poll = async () => {
      try {
        const url = cursor.current ? `/api/board/settlements?since=${encodeURIComponent(cursor.current)}` : "/api/board/settlements";
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as Payload;
        if (stopped) return;

        /** The cursor advances on every successful poll, but state only moves when the payload carries something new. */
        cursor.current = body.cursor;
        if (
          pollChanged(
            { loaded: loaded.current, generatedAt: generatedRef.current, totals: totalsRef.current },
            body,
          )
        ) {
          loaded.current = true;
          generatedRef.current = body.generatedAt;
          totalsRef.current = body.totals;
          setGeneratedAt(body.generatedAt);
          setTotals(body.totals);
        }
        /** A recovered poll is a real status change; an already-live poll is not. React bails on the same string. */
        setState((prev) => (prev === "live" ? prev : "live"));

        if (body.cards.length > 0) {
          const arriving = body.cards.slice(0, CARD_LIMIT).map((card, index) => ({
            ...card,
            key: `${card.txHash ?? card.tx ?? "card"}:${card.at ?? ""}:${index}:${body.cursor}`,
            fresh: true,
          }));
          setCards((prev) => [...arriving, ...prev].slice(0, CARD_LIMIT));
          /**
           * The Arena's quiet clock runs on the **settlement's own time**, not the poll's: a snapshot card captured three
           * days ago must not reset a ten-minute rule just because the page fetched it now. When a card carries no
           * readable time, the poll time is the honest fallback.
           */
          const cardTimes = arriving
            .map((card) => (card.at ? Date.parse(card.at) : Number.NaN))
            .filter((at) => Number.isFinite(at));
          onArrivalRef.current?.(cardTimes.length > 0 ? Math.max(...cardTimes) : Date.now());
          /** The flash is removed after one beat: an animation that never ends is a decoration, not a signal. */
          const flash = setTimeout(() => {
            flashTimers.delete(flash);
            setCards((prev) => prev.map((card) => (card.fresh ? { ...card, fresh: false } : card)));
          }, FLASH_MS);
          flashTimers.add(flash);
        }
      } catch {
        if (!stopped) setState("failed");
      } finally {
        if (!stopped) pollTimer = setTimeout(poll, POLL_MS);
      }
    };

    void poll();
    return () => {
      stopped = true;
      if (pollTimer) clearTimeout(pollTimer);
      for (const timer of flashTimers) clearTimeout(timer);
      flashTimers.clear();
    };
  }, []);

  return (
    <section className="board-section board-pipeline" aria-live="polite" aria-label="Settlements as they land">
      <div className="board-section-head">
        <h2 id="pipeline-heading">Landing now</h2>
        <span className="board-section-sub">
          {state === "live" ? "polling every 5 s" : state === "failed" ? "the poll failed; showing the last cards" : "connecting"}
          {generatedAt ? ` · ${ageLabelFor(generatedAt)}` : ""}
        </span>
      </div>

      {totals ? (
        <dl className="board-pipeline-counts" aria-label="Snapshot totals in the pipeline window">
          <div>
            <dt>transfers</dt>
            <dd data-source="settlements-index" data-captured-at={generatedAt?.slice(0, 10)}>{count(totals.transfers1h)}</dd>
          </div>
          <div>
            <dt>cards</dt>
            <dd data-source="settlements-index" data-captured-at={generatedAt?.slice(0, 10)}>{count(totals.cards)}</dd>
          </div>
          <div>
            <dt>payees</dt>
            <dd data-source="settlements-index" data-captured-at={generatedAt?.slice(0, 10)}>{count(totals.addresses)}</dd>
          </div>
          <div>
            <dt>wallets</dt>
            <dd data-source="settlements-index" data-captured-at={generatedAt?.slice(0, 10)}>{count(totals.buyers)}</dd>
          </div>
          <div>
            <dt>USDC</dt>
            <dd data-source="settlements-index" data-captured-at={generatedAt?.slice(0, 10)}>{formatUsdc(totals.usdc)}</dd>
          </div>
        </dl>
      ) : null}

      {cards.length === 0 ? (
        <p className="board-section-note">
          {state === "failed"
            ? "The cursor could not be read, so nothing is claimed about movement."
            : "Watching for the next settlement. A card appears only when one arrives — nothing here animates on a timer."}
        </p>
      ) : (
        <ul className="board-pipeline-cards">
          {cards.map((card) => {
            const amount = card.amountUsdc ?? card.usdc;
            return (
              <li key={card.key} className={card.fresh ? "board-pipeline-card board-pipeline-card-fresh" : "board-pipeline-card"}>
                <span className="board-pipeline-amount" data-source="settlements-index" data-captured-at={card.at ? new Date(card.at).toISOString().slice(0, 10) : generatedAt?.slice(0, 10)}>{typeof amount === "number" ? formatUsdc(amount) : "amount unknown"}</span>
                <span className="board-pipeline-seller">
                  {card.sellerName ?? card.seller ?? card.host ?? "unattributed"}
                  {card.buyer || (typeof card.count === "number" && card.count > 1) ? (
                    <span className="board-pipeline-meta">
                      {card.buyer ? <span className="board-pipeline-buyer"> from {shortAddress(card.buyer)}</span> : null}
                      {typeof card.count === "number" && card.count > 1 ? (
                        <span className="board-pipeline-count" data-source="settlements-index"> · {card.count} payments</span>
                      ) : null}
                    </span>
                  ) : null}
                </span>
                <span className="board-pipeline-time">
                  {card.at ? new Date(card.at).toISOString().slice(11, 19) + " UTC" : "time unknown"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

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
  txHash?: string;
  seller?: string;
  host?: string;
  usdc?: number;
  kind?: string;
  count?: number;
}

interface Payload {
  cursor: string;
  generatedAt: string;
  cards: Card[];
  totals: { transfers: number; cards: number; usdc: number };
  mode: string;
}

const POLL_MS = 5_000;
/** One flash per arrival, then ordinary. 620 ms is long enough to see and short enough not to strobe. */
const FLASH_MS = 620;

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

export function BoardLivePipeline({ initial }: { initial?: Payload | null }) {
  const [cards, setCards] = useState<Array<Card & { key: string; fresh: boolean }>>([]);
  const [totals, setTotals] = useState<Payload["totals"] | null>(initial?.totals ?? null);
  const [generatedAt, setGeneratedAt] = useState<string | null>(initial?.generatedAt ?? null);
  const [state, setState] = useState<"idle" | "live" | "failed">("idle");
  const cursor = useRef<string | null>(initial?.cursor ?? null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const url = cursor.current ? `/api/board/settlements?since=${encodeURIComponent(cursor.current)}` : "/api/board/settlements";
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as Payload;
        if (stopped) return;

        cursor.current = body.cursor;
        setGeneratedAt(body.generatedAt);
        setTotals(body.totals);
        setState("live");

        if (body.cards.length > 0) {
          const arriving = body.cards.slice(0, 8).map((card, index) => ({
            ...card,
            key: `${card.txHash ?? "card"}:${card.at ?? ""}:${index}:${body.cursor}`,
            fresh: true,
          }));
          setCards((prev) => [...arriving, ...prev].slice(0, 8));
          /** The flash is removed after one beat: an animation that never ends is a decoration, not a signal. */
          setTimeout(() => setCards((prev) => prev.map((card) => (card.fresh ? { ...card, fresh: false } : card))), FLASH_MS);
        }
      } catch {
        if (!stopped) setState("failed");
      } finally {
        if (!stopped) timer = setTimeout(poll, POLL_MS);
      }
    };

    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  return (
    <section className="board-section board-pipeline" aria-live="polite" aria-label="Settlements as they land">
      <div className="board-section-head">
        <h2 id="pipeline-heading">Landing now</h2>
        <span className="board-section-sub">
          {state === "live" ? "polling every 5 s" : state === "failed" ? "the poll failed; showing the last cards" : "connecting"}
          {generatedAt ? ` · ${ageLabelFor(generatedAt)}` : ""}
          {totals ? ` · ${totals.cards.toLocaleString("en-US")} cards in the window` : ""}
        </span>
      </div>

      {cards.length === 0 ? (
        <p className="board-section-note">
          {state === "failed"
            ? "The cursor could not be read, so nothing is claimed about movement."
            : "Watching for the next settlement. A card appears only when one arrives — nothing here animates on a timer."}
        </p>
      ) : (
        <ul className="board-pipeline-cards">
          {cards.map((card) => (
            <li key={card.key} className={card.fresh ? "board-pipeline-card board-pipeline-card-fresh" : "board-pipeline-card"}>
              <span className="board-pipeline-amount">
                {typeof card.usdc === "number" ? `$${card.usdc.toFixed(2)}` : "amount unknown"}
              </span>
              <span className="board-pipeline-seller">{card.seller ?? card.host ?? "unattributed"}</span>
              <span className="board-pipeline-time">
                {card.at ? new Date(card.at).toISOString().slice(11, 19) + " UTC" : "time unknown"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

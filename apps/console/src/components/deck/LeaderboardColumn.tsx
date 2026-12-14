"use client";

import { useState, type FormEvent } from "react";

import { DeckColumn, type DeckTab } from "./DeckColumn";
import { JOIN_NOTICE, OPENING_RULE, type Split } from "@/lib/arena-social";
import { rankComposition } from "@/lib/arena";
import { DECK_WINDOW, compact, integer, splitCompact, type DeckTotals } from "@/lib/deck";

export interface LeaderboardRow {
  rank: number;
  handle: string;
  points: number | null;
  split: Split;
  /** True when the row is a seller host from the settlement standings with no point rule shipped yet. */
  pointsUnknown?: boolean;
}

const AVATAR_TINTS = ["#60A5FA", "#FB923C", "#F472B6", "#C084FC", "#66FF99", "#FFE666"];

function tintFor(handle: string): string {
  let hash = 0;
  for (let i = 0; i < handle.length; i += 1) hash = (hash * 31 + handle.charCodeAt(i)) >>> 0;
  return AVATAR_TINTS[hash % AVATAR_TINTS.length]!;
}

function initials(handle: string): string {
  const clean = handle.replace(/^@/, "").replace(/^lane\//, "");
  return clean.slice(0, 2).toUpperCase() || "—";
}

function JoinDialog({ onClose }: { onClose: () => void }) {
  const [handle, setHandle] = useState("");
  const [status, setStatus] = useState<string>("No account or email. The server sets and signs the opening points.");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = handle.trim();
    if (!value) {
      setStatus("type a handle first");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/arena/join", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle: value }),
        cache: "no-store",
      });
      const body = (await res.json()) as { ok?: boolean; error?: string; detail?: string; handle?: string; points?: number };
      if (!res.ok || !body.ok) {
        setStatus(body.detail ?? body.error ?? "the opening entry was not accepted");
      } else {
        setStatus(`${body.handle ?? value} joined with ${body.points ?? 0} opening points.`);
        try {
          window.localStorage.setItem("the402pump.handle", value);
        } catch {
          /* storage may be unavailable; the handle still reached the server */
        }
      }
    } catch {
      setStatus("the join request did not reach the server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="deck-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="deck-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Join the season with a handle"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="deck-modal-head">
          <h2 className="deck-modal-title">Join the season</h2>
          <button type="button" className="deck-control" aria-label="Close join dialog" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="deck-modal-note">{JOIN_NOTICE}</p>
        <p className="deck-modal-note">{OPENING_RULE}</p>
        <form className="deck-join-form" onSubmit={submit}>
          <label className="deck-sr-only" htmlFor="deck-handle">
            handle
          </label>
          <input
            id="deck-handle"
            className="deck-join-input"
            name="handle"
            value={handle}
            onChange={(event) => setHandle(event.target.value)}
            autoComplete="nickname"
            maxLength={32}
            minLength={2}
            pattern="[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]"
            placeholder="ada"
            required
          />
          <button className="deck-join-button" type="submit" disabled={busy}>
            {busy ? "joining…" : "Join with a handle"}
          </button>
        </form>
        <p className="deck-modal-status" aria-live="polite">
          {status}
        </p>
      </div>
    </div>
  );
}

export function LeaderboardColumn({
  rows,
  totals,
  seasonLabel,
  seasonPoints,
  unavailable,
  reason,
}: {
  rows: LeaderboardRow[];
  totals: DeckTotals;
  seasonLabel: string;
  seasonPoints: number | null;
  unavailable: boolean;
  reason?: string | null;
}) {
  const [tab, setTab] = useState<"traders" | "rewards">("traders");
  const [joinOpen, setJoinOpen] = useState(false);
  const live = totals.live && !unavailable;

  const tabs: DeckTab[] = [
    { id: "traders", label: "Traders", selected: tab === "traders", onSelect: () => setTab("traders") },
    { id: "rewards", label: "Rewards", selected: tab === "rewards", onSelect: () => setTab("rewards") },
  ];

  const countLabel = unavailable ? "unknown" : String(rows.length);

  return (
    <>
      <DeckColumn
        id="leaderboard"
        kind="leaderboard"
        ariaLabel="Leaderboard column"
        title="Leaderboard"
        tabs={tabs}
        freshness={unavailable || totals.stale ? "stale" : "fresh"}
        asOf={totals.asOf}
        asOfIso={totals.asOfIso}
        windowValue={DECK_WINDOW}
        n={countLabel}
        footer={
          <span>
            {rows.length > 0 && rows[0]?.pointsUnknown ? "ranked seller hosts" : "credited handles"} · capture{" "}
            {totals.captureDate}
          </span>
        }
      >
        <div key={tab}>
          {tab === "traders" ? (
            <>
              <section
                className="deck-comp"
                aria-label="Season points and live counters"
                data-arena-asof={totals.asOf}
                data-arena-n={countLabel}
                data-arena-window={DECK_WINDOW}
              >
                <span className={`deck-live-chip${live ? "" : " deck-live-chip--stale"}`}>
                  <span className={`deck-live-dot${live ? "" : " deck-live-dot--stale"}`} aria-hidden="true" />
                  {live ? "Live" : "Stale"}
                </span>
                <p className="deck-comp-headline" title="Season points total, from the signed beacon ledger">
                  {seasonPoints === null ? "unknown" : integer(seasonPoints)}
                </p>
                <p className="deck-comp-sub">
                  {seasonLabel} · {DECK_WINDOW} · n {countLabel} · as of {totals.asOf}
                </p>
                <div className="deck-counters" data-arena-asof={totals.asOf} data-window={DECK_WINDOW}>
                  <div className="deck-counter" data-figure="settlements" data-window={DECK_WINDOW} data-asof={totals.asOfIso} title={`settlements in ${DECK_WINDOW}: n ${integer(totals.settlements)}`}>
                    <span className="deck-counter-value" data-chars={compact(totals.settlements).length}>
                      {compact(totals.settlements)}
                    </span>
                    <span className="deck-counter-label">Settlements</span>
                  </div>
                  <div className="deck-counter" data-figure="sellers" data-window={DECK_WINDOW} data-asof={totals.asOfIso} title={`ranked sellers in the market snapshot: n ${integer(totals.sellers)}`}>
                    <span className="deck-counter-value" data-chars={compact(totals.sellers).length}>
                      {compact(totals.sellers)}
                    </span>
                    <span className="deck-counter-label">Sellers</span>
                  </div>
                  <div className="deck-counter" data-figure="agents" data-window={DECK_WINDOW} data-asof={totals.asOfIso} title={`distinct payer addresses in ${DECK_WINDOW}: n ${integer(totals.agents)}`}>
                    <span className="deck-counter-value" data-chars={compact(totals.agents).length}>
                      {compact(totals.agents)}
                    </span>
                    <span className="deck-counter-label">Agents</span>
                  </div>
                  <div className="deck-counter" data-figure="window" data-window={DECK_WINDOW} data-asof={totals.asOfIso} title="the settlement window the three counters cover">
                    <span className="deck-counter-value" data-chars={DECK_WINDOW.length}>
                      {DECK_WINDOW}
                    </span>
                    <span className="deck-counter-label">Window</span>
                  </div>
                </div>
                <button type="button" className="deck-cta" onClick={() => setJoinOpen(true)}>
                  Join with a handle
                </button>
                <p className="deck-tos">
                  Season 1 is points only — no cash pool, nothing bought or sold.{" "}
                  <a href="/terms">Terms</a>
                </p>
              </section>

              {unavailable ? (
                <p className="deck-empty" role="status">
                  No standings read{reason ? ` (${reason})` : ""}. The ladder is absent rather than zero.
                </p>
              ) : rows.length === 0 ? (
                <p className="deck-empty" role="status">
                  No handle has credited a beacon in this season yet. The ladder is empty, not zero.
                </p>
              ) : (
                <ol className="deck-standings">
                  {rows.map((row) => (
                    <li className="deck-standing" key={`${row.rank}-${row.handle}`}>
                      <span className="deck-rank" aria-label={`rank ${row.rank}`}>
                        {row.rank}
                      </span>
                      <span
                        className="deck-avatar"
                        style={{ backgroundColor: tintFor(row.handle) }}
                        aria-hidden="true"
                      >
                        <span className="deck-avatar-text">{initials(row.handle)}</span>
                      </span>
                      <span className="deck-standing-id">
                        <span className="deck-standing-handle">{row.handle}</span>
                        <span
                          className="deck-standing-sub"
                          title={rankComposition(row.rank, row.points ?? 0, row.split)}
                        >
                          {splitCompact(row.split)}
                        </span>
                      </span>
                      <span className="deck-standing-figures">
                        <span className={`deck-figure ${row.points === null || row.points === 0 ? "deck-flat" : "deck-up"}`}>
                          {row.points === null ? "pts unknown" : `+${integer(row.points)} pts`}
                        </span>
                        <span className="deck-rank-pill">#{row.rank}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </>
          ) : (
            <p className="deck-empty" role="status">
              Rewards are not shipped in season 1. The season scores points only: there is no cash pool and no
              purchase, so this tab has nothing to pay out.
            </p>
          )}
        </div>
      </DeckColumn>
      {joinOpen ? <JoinDialog onClose={() => setJoinOpen(false)} /> : null}
    </>
  );
}

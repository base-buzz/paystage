"use client";

import { useEffect, useState, type FormEvent } from "react";

import { JOIN_NOTICE, OPENING_RULE } from "@/lib/arena-social";

/**
 * #718: the live page's join control.
 *
 * It is deliberately small: one handle field, one button, and the rule beside them. The POST body carries the handle
 * and nothing else; the server chooses and signs the points, so a browser cannot name its own score. The last handle
 * is kept in `localStorage` so a reload looks the same player up through the GET path — which reads persisted rows,
 * not the cookie — and a season reset leaves the all-time rank in place.
 */

const STORAGE_KEY = "the402pump.handle";

interface Standing {
  handle: string;
  rank: number | null;
  points: number;
  seasonId: string;
  seasonRank: number | null;
}

type Status =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "standing"; standing: Standing }
  | { kind: "joined"; handle: string; points: number; signature: string; signer: string; standing: Standing | null }
  | { kind: "error"; message: string };

function rankLine(standing: Standing): string {
  const allTime = standing.rank === null ? "unranked" : `all-time #${standing.rank}`;
  const season = standing.seasonRank === null ? "no points this season yet" : `season #${standing.seasonRank}`;
  return `${standing.handle} · ${standing.points} pts · ${allTime} · ${season} (${standing.seasonId})`;
}

export function ArenaJoin() {
  const [handle, setHandle] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function lookup(value: string): Promise<void> {
    const res = await fetch(`/api/arena/join?handle=${encodeURIComponent(value)}`, { cache: "no-store" });
    const body = (await res.json()) as { ok?: boolean; error?: string; detail?: string } & Partial<Standing>;
    if (!res.ok || !body.ok) {
      setStatus({ kind: "error", message: body.detail ?? body.error ?? "the rank could not be read" });
      return;
    }
    setStatus({ kind: "standing", standing: body as Standing });
  }

  useEffect(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    setHandle(saved);
    void lookup(saved);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const value = handle.trim();
    if (value === "") {
      setStatus({ kind: "error", message: "type a handle first" });
      return;
    }
    setStatus({ kind: "busy" });
    try {
      const res = await fetch("/api/arena/join", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle: value }),
        cache: "no-store",
      });
      const body = (await res.json()) as {
        ok?: boolean;
        error?: string;
        detail?: string;
        handle?: string;
        points?: number;
        signature?: string;
        signer?: string;
      };
      if (!res.ok || !body.ok) {
        setStatus({ kind: "error", message: body.detail ?? body.error ?? "the opening entry was not accepted" });
        return;
      }
      window.localStorage.setItem(STORAGE_KEY, value);
      const standingRes = await fetch(`/api/arena/join?handle=${encodeURIComponent(value)}`, { cache: "no-store" });
      const standingBody = (await standingRes.json()) as { ok?: boolean } & Partial<Standing>;
      setStatus({
        kind: "joined",
        handle: body.handle ?? value,
        points: body.points ?? 0,
        signature: body.signature ?? "",
        signer: body.signer ?? "unknown",
        standing: standingBody.ok ? (standingBody as Standing) : null,
      });
    } catch {
      setStatus({ kind: "error", message: "the join request did not reach the server" });
    }
  }

  return (
    <section className="arena-join" id="join" aria-label="Join the season" data-arena-join>
      <p className="arena-social-note arena-social-join" role="note" data-arena-join-notice>
        {JOIN_NOTICE}
      </p>
      <p className="arena-social-note arena-join-rule" data-arena-opening-rule data-arena-points-rule>
        {OPENING_RULE}
      </p>
      <form className="arena-join-form" onSubmit={submit}>
        <label className="arena-join-label" htmlFor="arena-handle">
          handle
        </label>
        <input
          id="arena-handle"
          className="arena-join-input"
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
        <button className="arena-join-button" type="submit" disabled={status.kind === "busy"}>
          {status.kind === "busy" ? "joining…" : "join"}
        </button>
      </form>
      <p className="arena-join-status" aria-live="polite" data-arena-join-status>
        {status.kind === "joined" ? (
          <>
            opening entry credited: <b>{status.handle}</b> +{status.points} points · signature{" "}
            <code>{status.signature.slice(0, 16)}…</code> ({status.signer})
            {status.standing ? ` · ${rankLine(status.standing)}` : ""}
          </>
        ) : status.kind === "standing" ? (
          rankLine(status.standing)
        ) : status.kind === "error" ? (
          status.message
        ) : (
          "No account or email. The server sets and signs the points; a reload reads the same handle back."
        )}
      </p>
    </section>
  );
}

"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import {
  BASE_HTTP_ENDPOINTS,
  BASE_WS_ENDPOINTS,
  INITIAL_HEARTBEAT,
  POLL_INTERVAL_MS,
  heartbeatNote,
  heartbeatReducer,
  parseBlockNumber,
  parseHeadMessage,
  replayLabelFor,
  shouldReplay,
  type ReplaySelection,
} from "@/lib/board-arena";
import { BASESCAN_TX, formatUsd, shortAddress } from "@/lib/board-model";
import { SourceLegend } from "@/components/board-site/SourceLegend";
import { arenaSourceLegend } from "@/lib/board-source";

import { BoardLivePipeline } from "./BoardLivePipeline";

/**
 * The Arena tab (#635): a block counter that never stops, the settlement cards from #632 (flashed once on arrival, not
 * on a timer), and a labelled replay when nothing has landed for ten minutes.
 *
 * The block counter has exactly two honest mechanisms and no third: a `newHeads` subscription, or `eth_blockNumber`
 * polled every two seconds when every public WebSocket refuses. The note beside it names which one is running — a
 * polled height is still a real height, and a timer would not be.
 *
 * The Market tab does not import this component. Nothing here reads `deriveMarket()`, the listings snapshot or a market
 * sentence; the Arena's numbers are a block height and labelled past settlements.
 */
const HTTP_TIMEOUT_MS = 4_000;
/** A public socket that does not deliver a head inside this window is treated as a refusal, not a silent success. */
const WS_ATTEMPT_MS = 8_000;
/** Reconnect delay after a socket that had been delivering heads closes. */
const WS_RECONNECT_MS = 1_500;

/** `eth_subscribe newHeads`, one frame, no library. */
const SUBSCRIBE_FRAME = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_subscribe", params: ["newHeads"] });
const BLOCK_FRAME = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] });

/**
 * The live heartbeat. It is a hook rather than markup so the state transitions live in `heartbeatReducer()` where the
 * tests can pin them, and the effect only wires sockets, timers and `fetch`.
 */
function useBlockHeartbeat() {
  const [state, dispatch] = useReducer(heartbeatReducer, INITIAL_HEARTBEAT);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let attemptTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let polling = false;

    const clearTimers = () => {
      if (attemptTimer) clearTimeout(attemptTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (pollTimer) clearTimeout(pollTimer);
      attemptTimer = null;
      retryTimer = null;
      pollTimer = null;
    };

    const startPolling = () => {
      if (polling || stopped) return;
      polling = true;
      let endpointIndex = 0;

      const tick = async () => {
        if (stopped) return;
        const endpoint = BASE_HTTP_ENDPOINTS[endpointIndex % BASE_HTTP_ENDPOINTS.length];
        const controller = new AbortController();
        const abort = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: BLOCK_FRAME,
            cache: "no-store",
            signal: controller.signal,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
          const block = parseBlockNumber(body.result);
          if (block === null) throw new Error(body.error?.message ?? "no block number in the response");
          if (!stopped) dispatch({ type: "poll", block, at: Date.now(), endpoint });
        } catch (error) {
          if (!stopped) {
            dispatch({ type: "failed", reason: error instanceof Error ? error.message : "the poll failed" });
            endpointIndex += 1;
          }
        } finally {
          clearTimeout(abort);
          if (!stopped) pollTimer = setTimeout(tick, POLL_INTERVAL_MS);
        }
      };

      void tick();
    };

    const trySocket = (index: number) => {
      if (stopped) return;
      if (index >= BASE_WS_ENDPOINTS.length) {
        startPolling();
        return;
      }

      const endpoint = BASE_WS_ENDPOINTS[index];
      dispatch({ type: "connecting", endpoint });

      let gotHead = false;
      let finished = false;
      let current: WebSocket;
      try {
        current = new WebSocket(endpoint);
      } catch {
        trySocket(index + 1);
        return;
      }
      socket = current;

      const giveUp = () => {
        if (finished || stopped) return;
        finished = true;
        if (attemptTimer) clearTimeout(attemptTimer);
        attemptTimer = null;
        try {
          current.onclose = null;
          current.close();
        } catch {
          /* the socket is already gone */
        }
        if (socket === current) socket = null;
        trySocket(index + 1);
      };

      /** A socket that never answers is a refusal; the next endpoint gets the same window. */
      attemptTimer = setTimeout(giveUp, WS_ATTEMPT_MS);

      current.onopen = () => {
        try {
          current.send(SUBSCRIBE_FRAME);
        } catch {
          giveUp();
        }
      };

      current.onmessage = (event) => {
        if (stopped || socket !== current) return;
        const parsed = parseHeadMessage(String(event.data));
        if (parsed.kind === "head") {
          gotHead = true;
          if (attemptTimer) clearTimeout(attemptTimer);
          attemptTimer = null;
          dispatch({ type: "head", block: parsed.block, at: Date.now(), endpoint });
        } else if (parsed.kind === "error" && !gotHead) {
          giveUp();
        }
      };

      current.onerror = () => {
        if (!gotHead) giveUp();
      };

      current.onclose = () => {
        if (stopped || socket !== current) return;
        socket = null;
        if (attemptTimer) clearTimeout(attemptTimer);
        attemptTimer = null;
        if (gotHead) {
          /** A subscription that drops after working is a real interruption: say so, then reconnect. */
          dispatch({ type: "connecting", endpoint });
          retryTimer = setTimeout(() => trySocket(0), WS_RECONNECT_MS);
        } else if (!finished) {
          finished = true;
          trySocket(index + 1);
        }
      };
    };

    trySocket(0);

    return () => {
      stopped = true;
      clearTimers();
      if (socket) {
        socket.onclose = null;
        socket.onerror = null;
        socket.onmessage = null;
        try {
          socket.close();
        } catch {
          /* already closed */
        }
        socket = null;
      }
    };
  }, []);

  return state;
}

/**
 * The replay list. Every card carries `REPLAY <date>` in its own first column, and the block is a plain list rather
 * than a second animated feed: the replay is a labelled fact, not a second live surface.
 */
export function ReplayPanel({ selection }: { selection: ReplaySelection }) {
  const label = replayLabelFor(selection.date);
  return (
    <section className="board-section board-replay" aria-labelledby="replay-heading">
      <div className="board-section-head">
        <h2 id="replay-heading">Replay · {selection.date}</h2>
        <span className="board-section-sub">nothing has landed for ten minutes, so real past settlements replay</span>
      </div>
      <p className="board-replay-note">
        Every card below is labelled <strong>{label}</strong>. These settlements happened on Base; the label says they
        are not live now.
      </p>
      <ol className="board-pipeline-cards board-replay-cards">
        {selection.events.map((event) => (
          <li key={`${event.tx}:${event.at}`} className="board-pipeline-card board-replay-card">
            <span className="board-replay-label">{label}</span>
            <span
              className="board-pipeline-amount"
              data-source="settlements-index"
              data-captured-at={new Date(event.at).toISOString().slice(0, 10)}
            >
              {formatUsd(event.amountUsd)}
            </span>
            <span className="board-pipeline-seller">
              to {shortAddress(event.payee)}
              {event.payer ? <span className="board-pipeline-buyer"> from {shortAddress(event.payer)}</span> : null}
            </span>
            <span className="board-pipeline-time">{new Date(event.at).toISOString().slice(11, 19)} UTC</span>
            <a className="board-replay-tx" href={BASESCAN_TX(event.tx)} target="_blank" rel="noopener noreferrer">
              tx {shortAddress(event.tx)}
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function BoardArena({
  lastSettlementAt,
  replay,
}: {
  /** The newest settlement in the page's own read, or null when the index holds none. Starts the quiet clock. */
  lastSettlementAt: number | null;
  /** Real past settlements, selected on the server from the same read. The client decides whether they are due. */
  replay: ReplaySelection | null;
}) {
  const heartbeat = useBlockHeartbeat();
  const lastArrival = useRef<number | null>(lastSettlementAt);
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const onArrival = useCallback((at: number) => {
    // The clock only moves forward: a card that arrives late with an older timestamp must not make a quiet Arena look live.
    lastArrival.current = lastArrival.current === null ? at : Math.max(lastArrival.current, at);
    setNow(Date.now());
  }, []);

  const replayDue = now !== null && shouldReplay(lastArrival.current, now);

  return (
    <>
      <SourceLegend tab="arena" source="settlements-index" text={arenaSourceLegend()} />
      <section
        className="board-section board-heartbeat"
        aria-labelledby="arena-heartbeat-heading"
        data-heartbeat-status={heartbeat.status}
        data-heartbeat-transport={heartbeat.transport}
      >
        <div className="board-section-head">
          <h2 id="arena-heartbeat-heading">Base block heartbeat</h2>
          <span className="board-section-sub">a real height, subscribed or polled — never a timer</span>
        </div>
        <div className="board-heartbeat-strip">
          <span className="board-heartbeat-label">latest block</span>
          <span
            className="board-heartbeat-number"
            data-source="probe"
            data-captured-at={heartbeat.updatedAt ? new Date(heartbeat.updatedAt).toISOString().slice(0, 10) : undefined}
          >
            {heartbeat.block === null ? "—" : heartbeat.block.toLocaleString("en-US")}
          </span>
          <span className="board-heartbeat-heads" data-source="probe">
            {heartbeat.heads} head{heartbeat.heads === 1 ? "" : "s"} seen
          </span>
          {heartbeat.updatedAt ? (
            <span className="board-heartbeat-time">
              last {new Date(heartbeat.updatedAt).toISOString().slice(11, 19)} UTC
            </span>
          ) : null}
        </div>
        <p className="board-section-note board-heartbeat-note">{heartbeatNote(heartbeat)}</p>
      </section>

      {/* #632's pipeline, unchanged: a card flashes once because it arrived, never on a timer. */}
      <BoardLivePipeline onArrival={onArrival} />

      {replayDue ? (
        replay ? (
          <ReplayPanel selection={replay} />
        ) : (
          <section className="board-section board-replay" aria-labelledby="replay-heading">
            <div className="board-section-head">
              <h2 id="replay-heading">Nothing to replay yet</h2>
              <span className="board-section-sub">nothing has landed for ten minutes, and the index holds no past event</span>
            </div>
            <p className="board-section-note">
              A replay shows real settlements or it does not appear. There is no past event in this read to label, so
              this section says so rather than showing a placeholder card.
            </p>
          </section>
        )
      ) : null}
    </>
  );
}

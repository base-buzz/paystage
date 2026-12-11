"use client";

import { useEffect, useMemo, useState } from "react";

import { changedKeys, frameValues, newIds, type FlashValues } from "@/lib/arena-flash";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";
import {
  captureSummary,
  degradeLine,
  shortAddress,
  UNMAPPED_PAYEE_REASON,
  type CaptureSummary,
  type LiveSettlement,
} from "@/lib/arena-live";

/**
 * #734: the arena's live Base strip — block height plus the newest USDC settlements, from `/arena/stream`.
 *
 * **Motion is earned by data.** This component compares the frame it last rendered with the one the endpoint just
 * returned and flashes only the values that differ (`lib/arena-flash.ts`). A poll that changes nothing changes
 * nothing; there is no interval that animates for its own sake.
 *
 * **It degrades to the committed capture.** Two consecutive failed or slow polls switch the strip to
 * `arena-capture.generated.json` with its own date and numbers and a visible sentence saying it is not live. The page
 * never shows an empty arena and never claims a freshness it does not have.
 */
const POLL_MS = 3_000;
const FAIL_LIMIT = 2;
const REQUEST_TIMEOUT_MS = 3_500;
const FLASH_MS = 600;
const MAX_ROWS = 8;

type Mode = "connecting" | "live" | "snapshot";

interface StreamPayload {
  ok?: boolean;
  block?: number | null;
  cursor?: string | null;
  settlements?: LiveSettlement[];
}

export interface ArenaLiveViewProps {
  mode: Mode;
  block: number | null;
  rows: LiveSettlement[];
  flashBlock: boolean;
  flashIds: ReadonlySet<string>;
  summary: CaptureSummary;
}

/**
 * The presentational half, exported so a test can render the degraded state without a browser. It takes `flashIds`
 * rather than computing them, which is exactly why the class list can be asserted: only a changed id gets `is-flash`.
 */
export function ArenaLiveView({ mode, block, rows, flashBlock, flashIds, summary }: ArenaLiveViewProps) {
  return (
    <section className="arena-livebar" data-arena-live data-mode={mode} aria-label="Live Base stream">
      <div className="arena-livebar-head">
        <span className={`arena-live-dot${mode === "live" ? " is-live" : ""}`} aria-hidden="true" />
        <span className="arena-live-label">Base mainnet · live</span>
        <span
          className={`arena-live-block arena-live-num${flashBlock ? " is-flash" : ""}`}
          data-arena-live-block
          title="Block height read from eth_blockNumber, cached two seconds server-side"
        >
          block {block === null ? "—" : block.toLocaleString("en-US")}
        </span>
        <span className="arena-live-source">USDC Transfer logs · eth_getLogs</span>
      </div>

      {mode === "snapshot" ? (
        <div className="arena-live-degraded" data-arena-degraded>
          <p className="arena-live-degraded-line">{degradeLine(summary)}</p>
          <p className="arena-live-degraded-numbers">
            <span>
              capture date <b>{summary.capturedOn}</b>
            </span>
            <span>
              hosts <b>{summary.hosts.toLocaleString("en-US")}</b>
            </span>
            <span>
              {TRANSFERS_INDEX_LABEL} <b>{summary.reportedTransfers7d.toLocaleString("en-US")}</b>
            </span>
          </p>
        </div>
      ) : mode === "connecting" ? (
        <p className="arena-live-connecting" data-arena-live-connecting>
          Connecting to Base — no number is shown until the first read answers.
        </p>
      ) : rows.length === 0 ? (
        <p className="arena-live-empty" data-arena-live-empty>
          No new USDC transfer since the cursor. The block height above still advances when the chain does.
        </p>
      ) : (
        <ol className="arena-live-rows" data-arena-live-rows>
          {rows.map((row) => (
            <li
              className={`arena-live-row${flashIds.has(row.id) ? " is-flash" : ""}`}
              key={row.id}
              data-arena-live-row={row.id}
            >
              <span className="arena-live-amount arena-live-num">{row.amountUsdc} USDC</span>
              {row.seller && row.sellerUrl ? (
                <a className="arena-live-seller" href={row.sellerUrl} target="_blank" rel="noopener noreferrer">
                  {row.seller}
                </a>
              ) : (
                <span className="arena-live-unknown" title={UNMAPPED_PAYEE_REASON}>
                  unknown · {shortAddress(row.payee)}
                </span>
              )}
              <span className={`arena-live-prov arena-live-prov-${row.provenance}`}>{row.provenance}</span>
              <a
                className="arena-live-tx"
                href={`https://basescan.org/tx/${row.txHash}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                tx {shortAddress(row.txHash)} · block {row.block.toLocaleString("en-US")}
              </a>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function ArenaLive() {
  const [mode, setMode] = useState<Mode>("connecting");
  const [block, setBlock] = useState<number | null>(null);
  const [rows, setRows] = useState<LiveSettlement[]>([]);
  const [flashBlock, setFlashBlock] = useState(false);
  const [flashIds, setFlashIds] = useState<ReadonlySet<string>>(new Set());
  const summary = useMemo(() => captureSummary(), []);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let flashTimer: number | undefined;
    let cursor: string | null = null;
    let previous: FlashValues | null = null;
    let rowsNow: LiveSettlement[] = [];
    let failures = 0;

    const schedule = (ms: number) => {
      if (!stopped) timer = window.setTimeout(tick, ms);
    };

    const tick = async () => {
      let payload: StreamPayload | null = null;
      try {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
          const response = await fetch(`/arena/stream${cursor ? `?since=${encodeURIComponent(cursor)}` : ""}`, {
            cache: "no-store",
            headers: { accept: "application/json" },
            signal: controller.signal,
          });
          if (!response.ok) throw new Error("stream unavailable");
          const data = (await response.json()) as StreamPayload;
          if (data.ok !== true) throw new Error("stream unavailable");
          payload = data;
        } finally {
          window.clearTimeout(timeout);
        }
      } catch {
        payload = null;
      }
      if (stopped) return;

      if (!payload) {
        failures += 1;
        if (failures >= FAIL_LIMIT) setMode("snapshot");
        schedule(POLL_MS);
        return;
      }

      failures = 0;
      cursor = payload.cursor ?? cursor;
      const incoming = Array.isArray(payload.settlements) ? payload.settlements : [];
      const added = newIds(rowsNow, incoming);
      const nextRows = [
        ...incoming,
        ...rowsNow.filter((row) => !incoming.some((settlement) => settlement.id === row.id)),
      ].slice(0, MAX_ROWS);
      rowsNow = nextRows;

      const nextFrame = frameValues(payload.block ?? null, nextRows);
      const changed = new Set(changedKeys(previous, nextFrame));
      previous = nextFrame;

      setMode("live");
      setBlock(payload.block ?? null);
      setRows(nextRows);

      // Only a value that differed gets the class. The same poll twice leaves the DOM still.
      if (changed.has("block")) {
        setFlashBlock(true);
        window.setTimeout(() => {
          if (!stopped) setFlashBlock(false);
        }, FLASH_MS);
      }
      if (added.length > 0) {
        setFlashIds(new Set(added));
        if (flashTimer) window.clearTimeout(flashTimer);
        flashTimer = window.setTimeout(() => {
          if (!stopped) setFlashIds(new Set());
        }, FLASH_MS);
      }

      schedule(POLL_MS);
    };

    schedule(0);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      if (flashTimer) window.clearTimeout(flashTimer);
    };
  }, []);

  return (
    <ArenaLiveView
      mode={mode}
      block={block}
      rows={rows}
      flashBlock={flashBlock}
      flashIds={flashIds}
      summary={summary}
    />
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { LIVE_FEED } from "@/lib/live-feed";

/**
 * One line that moves when something happens on the endpoint.
 *
 * Every row is a real request; the label says who caused it. Provenance is a fact, not a judgement:
 * our loadgen, our probe, an operator's agent, or a payer we cannot attribute. The label exists so no
 * aggregate can quietly absorb one into another, not to grade whose money it was.
 */
type FeedRow = {
  id: string;
  tool: string;
  decision: string;
  source: string;
  created_at: string;
};

const LOOK: Record<string, { label: string; color: string }> = {
  "dev-loadgen": { label: "our loadgen", color: "#8bb4ff" },
  "our-probe": { label: "our probe", color: "#9aa0b0" },
  "operator-agent": { label: "operator agent", color: "#6ee7b7" },
  "unknown-agent": { label: "unknown agent", color: "#c9a86a" },
  // Kept for one release so an older row still renders a label instead of a blank chip. `real` was
  // the unlabelled default, so it is "unknown agent", never "not ours" or "settled".
  real: { label: "unknown agent", color: "#c9a86a" },
  "free-tier": { label: "unknown agent", color: "#c9a86a" },
  synthetic: { label: "our loadgen", color: "#8bb4ff" },
  test: { label: "our probe", color: "#9aa0b0" },
};

export function LiveFeed() {
  const [rows, setRows] = useState<FeedRow[]>([]);
  const [pulse, setPulse] = useState(false);
  // Three states, not two: a boolean renders "· OFFLINE" for the first second of every page load,
  // which makes a working feed look broken at exactly the moment someone is deciding whether it is.
  const [status, setStatus] = useState<"connecting" | "live" | "offline">("connecting");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const client = createClient(LIVE_FEED.url, LIVE_FEED.key, {
      realtime: { params: { eventsPerSecond: 5 } },
    });

    // Seed with the last few so the line is not empty before the first event, then stream.
    void client
      .from(LIVE_FEED.table)
      .select("id,tool,decision,source,created_at")
      .order("created_at", { ascending: false })
      .limit(4)
      // A failed read used to be indistinguishable from "no calls yet": the error was ignored, so a
      // broken query presented as a quiet product. The seed error now sets offline, which is true.
      .then(({ data, error }) => {
        if (error) { setStatus("offline"); return; }
        if (data) setRows(data as FeedRow[]);
      });

    const channel = client
      .channel("events_feed")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: LIVE_FEED.table },
        (payload) => {
          const row = payload.new as FeedRow;
          setRows((prev) => [row, ...prev].slice(0, 6));
          setPulse(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setPulse(false), 1400);
        },
      )
      .subscribe((channelStatus) => {
        setStatus(channelStatus === "SUBSCRIBED" ? "live" : channelStatus === "CHANNEL_ERROR" || channelStatus === "TIMED_OUT" ? "offline" : "connecting");
      });

    return () => {
      if (timer.current) clearTimeout(timer.current);
      void client.removeChannel(channel);
    };
  }, []);

  const latest = rows[0];

  return (
    <section className="lp-live" aria-label="Live activity">
      <div className="lp-wrap lp-live-inner">
        <div className="lp-live-head">
          <span
            className={`lp-live-dot${pulse ? " is-pulsing" : ""}${status === "live" ? "" : " is-offline"}`}
            aria-hidden="true"
          />
          <span className="lp-live-title">
            {latest ? "last call" : "waiting for the first call"}
            {status === "connecting" && " · connecting"}
            {status === "offline" && " · offline"}
          </span>
        </div>
        {latest ? (
          <p className="lp-live-row">
            <code>{latest.tool}</code>
            <span className="lp-live-decision">{latest.decision}</span>
            <span
              className="lp-live-source"
              style={{ color: LOOK[latest.source]?.color ?? "#9aa0b0" }}
            >
              {LOOK[latest.source]?.label ?? latest.source}
            </span>
            <span className="lp-live-ago">{new Date(latest.created_at).toISOString().slice(11, 19)}Z</span>
          </p>
        ) : (
          <p className="lp-live-row lp-live-empty">nothing yet — the feed shows every evaluation, labelled</p>
        )}
        <p className="lp-live-note">
          Every call, labelled by the source that caused it: our loadgen, our probe, an operator
          agent, or an unknown agent when no label arrived. A payment is <strong>settled</strong> once
          the chain has it. Nothing here is a customer count.
        </p>
      </div>
    </section>
  );
}

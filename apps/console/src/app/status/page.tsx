import type { Metadata } from "next";

import "../landing.css";
import { ConfidenceChecklist } from "@/components/ConfidenceChecklist";
import { EventFeed } from "@/components/EventFeed";
import { IncidentFeed } from "@/components/IncidentFeed";
import { IssueFlags } from "@/components/IssueFlags";
import { ProvenanceLedger } from "@/components/ProvenanceLedger";
import { StatusStrip } from "@/components/StatusStrip";
import { getMetrics } from "@/lib/metrics";
import {
  isOwnProvenance,
  PROVENANCE_LABELS,
} from "@/lib/provenance";

/**
 * `/status` — the public trust page.
 *
 * It answers the questions a person asks before trusting a payment gate: is it up, what has gone wrong, what is
 * flagged, and what does the event feed actually measure. The feed is printed whole, including 404 rows, because a feed
 * that hides a failed call is a feed that cannot be used to check the claim that follows it.
 *
 * The flight deck — call volume, release progress and the load wallets — is operator information and lives on the
 * admin host. This page keeps only what a stranger can act on.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Status",
  description:
    "PayStage uptime, incidents, issue flags and the live event feed, with the source of every call recorded and the meaning of a 404 row stated plainly.",
};

export default async function StatusPage() {
  const m = await getMetrics();

  const status = {
    ok: m.issuesOpen === 0,
    uptime_pct: m.uptimePct,
    flags: m.flags,
    updated_at: m.generatedAt,
  };

  // Not-ours first, then our own load; every row keeps its badge either way.
  const feed = [...m.events].sort((a, b) => {
    const rank = (source: string) => {
      const index = PROVENANCE_LABELS.indexOf(source as (typeof PROVENANCE_LABELS)[number]);
      const position = index === -1 ? PROVENANCE_LABELS.length : index;
      return (isOwnProvenance(source as (typeof PROVENANCE_LABELS)[number]) ? 10 : 0) + position;
    };
    return rank(a.source) - rank(b.source);
  });

  return (
    <main id="main" className="site-main status-page">
      <header className="status-hero">
        <p className="status-eyebrow">Trust · live</p>
        <h1 className="status-title">Status</h1>
        <p className="status-lede">
          Uptime, incidents and issue flags for the hosted API, plus the event feed behind every public number. Every
          row names the source that caused it. A missing number says so; it is never filled in with a zero.
        </p>
      </header>

      <StatusStrip status={status} />
      <IssueFlags flags={m.flags} />
      <IncidentFeed incidents={m.incidents} />

      <section className="panel status-feed" aria-labelledby="feed-heading">
        <h2 id="feed-heading" className="panel-title">
          What the event feed measures
        </h2>
        <p className="status-feed-copy">
          The feed is one row per call the hosted API answered: the source that caused it, the route, the status, the
          latency and the time. The four labels are not a ranking — they say <em>who</em> caused the call, so a figure
          built from the feed can state what it includes:
        </p>
        <ProvenanceLedger counts={m.provenanceCounts24h} />
        <p className="status-feed-copy" data-feed-404-note>
          <strong>A 404 row is kept, not filtered.</strong> It means a caller reached a route this service does not
          serve. That is a real thing to count: it says someone tried something, and it does not say the evaluator
          failed. Removing those rows would make the feed look cleaner and less true.
        </p>
        <EventFeed events={feed} />
      </section>

      <ConfidenceChecklist />

      <p className="status-footnote">
        Limits and known gaps are published in{" "}
        <a className="link" href="https://github.com/base-buzz/paystage/blob/main/docs/LIMITS.md">
          docs/LIMITS.md
        </a>
        . A public incident is opened here when it is confirmed; the feed above is the evidence beside this page, not a
        substitute for it.
      </p>
    </main>
  );
}

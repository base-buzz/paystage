import type { Metadata } from "next";
import { getMetrics } from "@/lib/metrics";
import {
  isOwnProvenance,
  PROVENANCE_COLORS,
  PROVENANCE_LABELS,
  PROVENANCE_TITLES,
} from "@/lib/provenance";
import { StatusStrip } from "@/components/StatusStrip";
import { IssueFlags } from "@/components/IssueFlags";
import { VolumeChart } from "@/components/VolumeChart";
import { EventFeed } from "@/components/EventFeed";
import { IncidentFeed } from "@/components/IncidentFeed";
import { ScenarioRunner } from "@/components/ScenarioRunner";
import { ProgressStrip } from "@/components/ProgressStrip";
import { SiweStub } from "@/components/SiweStub";
import { SyncPrefs } from "@/components/SyncPrefs";
import { SyntheticWallets } from "@/components/SyntheticWallets";
import { ConfidenceChecklist } from "@/components/ConfidenceChecklist";
import { DemandScope } from "@/components/DemandScope";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Console",
  description:
    "Public seatbelt console: run payment safety scenarios, see the live payment feed with the source of every call recorded, and read issue flags.",
};

export default async function Page() {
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

  // Resolved on the server and handed to the client component as a prop. Reading
  // it inside the client module instead makes the two renders disagree: the Worker
  // has process.env at request time, the browser bundle does not, so the server
  // rendered one branch and hydration rendered the other (React #418).
  const siweEnabled = process.env.NEXT_PUBLIC_SIWE_ENABLED === "1";

  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="site-header">
        <div className="brand">PayStage</div>
        <nav aria-label="External links" className="site-nav">
          <a href="/" className="link">
            paystage.xyz
          </a>
          <a
            href="https://github.com/base-buzz/paystage"
            className="link"
            rel="noopener noreferrer"
            target="_blank"
          >
            GitHub
          </a>
          <a
            href="https://www.npmjs.com/package/@paystage/mcp"
            className="link"
            rel="noopener noreferrer"
            target="_blank"
          >
            npm
          </a>
        </nav>
      </header>
      <main id="main" className="site-main">
        <h1 className="visually-hidden">PayStage console — live payment checks</h1>
        <section id="try-it" aria-label="Try it">
          <ScenarioRunner />
        </section>

        <StatusStrip status={status} />
        <IssueFlags flags={m.flags} />

        <div>
          <div
            style={{
              display: "flex",
              gap: 16,
              flexWrap: "wrap",
              alignItems: "baseline",
              fontSize: 13,
              marginBottom: 8,
              padding: "0 4px",
            }}
          >
            <span className="muted">calls / 24h by source —</span>
            {PROVENANCE_LABELS.map((label) => (
              <span key={label}>
                <strong style={{ color: PROVENANCE_COLORS[label] }}>
                  {m.provenanceCounts24h[label]}
                </strong>{" "}
                <code title={PROVENANCE_TITLES[label]}>{label}</code>
              </span>
            ))}
          </div>
          <DemandScope source="our event log (events), the last 24 hours" />
          <EventFeed events={feed} />
        </div>

        {/*
          * The backlog page is deliberately unlisted — it is not in the sitemap, `llms.txt` or any nav — but the operator should not have to remember a URL to read
          * his own queue (#659). One line here is the difference between unlisted and undiscoverable-by-its-owner.
          */}
        <p className="mt-6 text-sm text-ink/60">
          The queue this work comes from: <a className="text-deep hover:underline" href="/backlog">the backlog</a>
          {" "}— searchable, with gates, priority and what closed this week.
        </p>

        <ProgressStrip />
        <VolumeChart data={m.volume} />
        <IncidentFeed incidents={m.incidents} />
        <ConfidenceChecklist />
        <SyntheticWallets />
        <SiweStub enabled={siweEnabled} />

        <SyncPrefs />
      </main>
    </>
  );
}

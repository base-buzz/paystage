import type { Metadata } from "next";
import { getMetrics } from "@/lib/metrics";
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

  // Real is the headline; keep test/synth in feed with badges.
  const feed = [...m.events].sort((a, b) => {
    const rank = (s: string) => (s === "real" ? 0 : s === "synthetic" ? 1 : 2);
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
              fontSize: 13,
              marginBottom: 8,
              padding: "0 4px",
            }}
          >
            <span>
              <strong style={{ color: "var(--good)" }}>{m.realCount24h}</strong>{" "}
              <span className="muted">not our load / 24h</span>
            </span>
            <span>
              <strong style={{ color: "var(--synth)" }}>
                {m.syntheticCount24h}
              </strong>{" "}
              <span className="muted">our load</span>
            </span>
            <span>
              <strong style={{ color: "var(--warn)" }}>{m.testCount24h}</strong>{" "}
              <span className="muted">test</span>
            </span>
          </div>
          <EventFeed events={feed} />
        </div>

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

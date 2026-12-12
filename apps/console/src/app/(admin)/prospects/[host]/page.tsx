import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import "../../../landing.css";
import {
  CHASE_RULE,
  CHASE_WINDOW_DAYS,
  chaseConditionLabel,
  describeRequestCount,
  formatUtcTimestamp,
  hostDemandView,
  prospectByHost,
  readUnservedDemand,
} from "@/lib/prospects-query";

/**
 * One prospect, at its own URL.
 *
 * The row click and the keyboard path both land here (the standard: a detail view must be addressable). What a row carries is thin by nature —
 * a host, a category, a proxy demand — so the detail page adds **the demand log** (unserved requests with the chase rule applied), **the detection
 * evidence** (what the scan saw: form, bulk hint, API probe, when) and **the verdict**, where the research read the source. "Unreviewed" says so in
 * words, because the difference between scanned and read is the difference between a candidate and a judgement.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Prospect",
  robots: { index: false, follow: false },
};

function detectionRows(detection: Record<string, unknown> | null): { label: string; value: string }[] {
  if (!detection) return [];
  const rows: { label: string; value: string }[] = [];
  const add = (label: string, key: string) => {
    const v = detection[key];
    if (v === undefined || v === null || v === "") return;
    rows.push({ label, value: typeof v === "boolean" ? (v ? "yes" : "no") : String(v) });
  };
  add("Observed", "observedAt");
  add("HTTP status", "httpStatus");
  add("HTML form", "htmlForm");
  add("Bulk extract hint", "bulkHint");
  add("API probe", "apiProbe");
  add("Fresh check", "freshCheckAt");
  add("Fresh status", "freshHttpStatus");
  add("Note", "note");
  return rows;
}

export default async function ProspectDetailPage({ params }: { params: Promise<{ host: string }> }) {
  const { host } = await params;
  const target = await prospectByHost(decodeURIComponent(host));
  if (!target) notFound();
  const evidence = detectionRows(target.detection);
  const demand = await readUnservedDemand();
  const hostDemand = hostDemandView(demand, target.host);

  return (
    <main className="lp-wide">
      <p className="admin-meta" style={{ marginBottom: "var(--admin-gap-2)" }}>
        <Link href="/prospects">← Prospects</Link>
      </p>
      <h1 className="admin-title">{target.name}</h1>
      <p className="admin-lead">{target.dataset}</p>
      <p className="admin-meta">
        {target.category} · rank #{target.rank} · ease {target.ease ?? "—"} · snapshot {target.generated_on}
      </p>

      <section className="admin-card admin-card-pad" style={{ marginTop: "var(--admin-gap-4)" }}>
        <h2 className="admin-section" style={{ marginTop: 0 }}>
          Demand
        </h2>
        <dl className="admin-dl">
          <dt>Paying agents / 7d</dt>
          <dd>
            {target.domain_payers_7d ?? "—"}
            {target.hits_are_proxy && <span className="admin-meta"> · domain-level proxy, not a request log</span>}
          </dd>
          <dt>Upper bound / 7d</dt>
          <dd>{target.upper_bound_usd_7d != null ? `$${target.upper_bound_usd_7d}` : "—"}</dd>
          <dt>Unserved requests (14d)</dt>
          <dd>
            {demand.ok && hostDemand.requests !== null && hostDemand.chase_condition !== null
              ? describeRequestCount(hostDemand.requests, hostDemand.chase_condition)
              : "unread — not 0"}
          </dd>
          <dt>Last request (UTC)</dt>
          <dd>{demand.ok ? formatUtcTimestamp(hostDemand.last_seen) : "unknown — the log could not be read"}</dd>
          <dt>Chase rule</dt>
          <dd>
            <code>{CHASE_RULE}</code>
          </dd>
          <dt>Host meets</dt>
          <dd>
            {demand.ok && hostDemand.chase_condition !== null
              ? chaseConditionLabel(hostDemand.chase_condition)
              : "unknown — the unserved-request log could not be read"}
          </dd>
        </dl>
        <p className="admin-meta" style={{ marginTop: "var(--admin-gap-2)" }}>
          <strong>Requests, not callers.</strong> A refused request has no payer, so this population is requests naming the host, not people or
          wallets. Calls labelled <code>our-probe</code>, <code>dev-loadgen</code> or <code>operator-agent</code> are excluded. Counting is over the
          last {CHASE_WINDOW_DAYS} days, in UTC.
        </p>
        <p className="admin-meta" style={{ marginTop: "var(--admin-gap-2)" }}>
          The paying-agents figure above is a domain-level proxy; the unserved requests below it are rows from the events log, written when a known
          caller asked about a host the snapshot does not carry.
        </p>
      </section>

      <section className="admin-card admin-card-pad" style={{ marginTop: "var(--admin-gap-4)" }}>
        <h2 className="admin-section" style={{ marginTop: 0 }}>
          Detection evidence
        </h2>
        {evidence.length === 0 ? (
          <p className="admin-meta">No detection record survived into the table for this row.</p>
        ) : (
          <dl className="admin-dl">
            {evidence.map((row) => (
              <div key={row.label} style={{ display: "contents" }}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section className="admin-card admin-card-pad" style={{ marginTop: "var(--admin-gap-4)" }}>
        <h2 className="admin-section" style={{ marginTop: 0 }}>
          Verdict
        </h2>
        {target.verdict ? (
          <>
            <p style={{ margin: "0 0 var(--admin-gap-2)" }}>
              <span className="badge">{target.verdict}</span>
            </p>
            <p className="admin-lead" style={{ margin: 0 }}>
              {target.verdict_note}
            </p>
          </>
        ) : (
          <p className="admin-meta">
            Unreviewed — the list scanned this source and recorded what it saw; nobody has read the terms yet, so there is no verdict and the
            page does not invent one.
          </p>
        )}
        {target.landing && (
          <p className="admin-meta" style={{ marginTop: "var(--admin-gap-3)" }}>
            <a href={target.landing} rel="noreferrer noopener" target="_blank">
              {target.landing}
            </a>
          </p>
        )}
      </section>
    </main>
  );
}

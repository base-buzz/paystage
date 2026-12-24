import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import "../../../landing.css";
import { formatConversionTimestamp } from "@/lib/prospect-conversion-model";
import {
  CHASE_RULE_TEXT,
  UNSERVED_SOURCE_EXCLUSIONS,
  UNSERVED_WINDOW_DAYS,
  chaseConditions,
  unservedSentence,
} from "@/lib/prospect-unserved";
import { prospectByHost } from "@/lib/prospects-query";

/**
 * One prospect, at its own URL.
 *
 * The row click and the keyboard path both land here (the standard: a detail view must be addressable). What a row carries is thin by nature —
 * a host, a category, a proxy demand — so the detail page shows the two things a row cannot: **the detection evidence** (what the scan saw:
 * form, bulk hint, API probe, when) and **the verdict**, where the research read the source. "Unreviewed" says so in words, because the
 * difference between scanned and read is the difference between a candidate and a judgement.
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
        </dl>
        <p className="admin-meta" style={{ marginTop: "var(--admin-gap-2)" }}>
          The paying-agents column is a domain-level proxy from the researched snapshot. The unserved requests below are read
          from <code>events.demand_host</code>.
        </p>
      </section>

      <section
        className="admin-card admin-card-pad"
        data-unserved-demand
        aria-labelledby="unserved-demand-h"
        style={{ marginTop: "var(--admin-gap-4)" }}
      >
        <h2 id="unserved-demand-h" className="admin-section" style={{ marginTop: 0 }}>
          Unserved requests
        </h2>
        <p className="admin-meta" style={{ marginTop: 0 }}>
          Chase rule: <strong>{CHASE_RULE_TEXT}</strong>. A request is a refused lookup that named this host; the count is
          over requests, not callers, and excludes our own sources (
          {UNSERVED_SOURCE_EXCLUSIONS.map((source, index) => (
            <span key={source}>
              {index > 0 ? ", " : ""}
              <code>{source}</code>
            </span>
          ))}
          ).
        </p>
        {target.requests === null ? (
          <p className="admin-meta" data-unserved-unreadable>
            Unserved requests could not be read from <code>events</code>, so no count is shown. A source that did not answer is
            not zero.
          </p>
        ) : (
          <>
            <p style={{ margin: "0 0 var(--admin-gap-2)" }} data-unserved-summary>
              <strong>
                {unservedSentence({
                  requests: target.requests,
                  distinct_utc_days: target.distinct_utc_days ?? 0,
                  last_seen: target.last_seen,
                })}
              </strong>
            </p>
            <p className="admin-meta" style={{ margin: "0 0 var(--admin-gap-2)" }}>
              Last unserved request:{" "}
              {target.last_seen ? formatConversionTimestamp(target.last_seen) : `none in the last ${UNSERVED_WINDOW_DAYS} days`}.
            </p>
            <ul style={{ margin: 0, paddingLeft: "1.1rem" }} data-chase-conditions>
              {chaseConditions({
                requests: target.requests,
                distinct_utc_days: target.distinct_utc_days ?? 0,
              }).map((condition) => (
                <li key={condition.key} data-chase-condition={condition.key} data-met={condition.met ? "true" : "false"}>
                  {condition.label}: {condition.have} of {condition.need} required — {condition.met ? "met" : "not met"}
                </li>
              ))}
            </ul>
          </>
        )}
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

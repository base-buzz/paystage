import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import "../../../../landing.css";
import { prospectByHost } from "@/lib/prospects-query";

/**
 * One prospect, at its own URL.
 *
 * The row click and the keyboard path both land here (the standard: a detail view must be addressable, not a panel that only exists after a
 * click). The page shows the detection evidence the list carried and the verdict where the research read the source, because the difference
 * between "scanned" and "read" is the difference between a candidate and a judgement.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Prospect",
  robots: { index: false, follow: false },
};

export default async function ProspectDetailPage({ params }: { params: Promise<{ host: string }> }) {
  const { host } = await params;
  const target = await prospectByHost(decodeURIComponent(host));
  if (!target) notFound();

  return (
    <main className="lp-wide">
      <p className="lp-note" style={{ marginBottom: 4 }}>
        <Link href="/sift/prospects">← Prospects</Link>
      </p>
      <h1>{target.name}</h1>
      <p className="lp-lead">{target.dataset}</p>

      <dl className="panel" style={{ padding: 16, display: "grid", gridTemplateColumns: "10rem 1fr", gap: "8px 16px", fontSize: 14 }}>
        <dt style={{ color: "var(--muted)" }}>Host</dt>
        <dd style={{ margin: 0 }}>{target.host}</dd>
        <dt style={{ color: "var(--muted)" }}>Rank</dt>
        <dd style={{ margin: 0 }}>#{target.rank}</dd>
        <dt style={{ color: "var(--muted)" }}>Category</dt>
        <dd style={{ margin: 0 }}>{target.category}</dd>
        <dt style={{ color: "var(--muted)" }}>Ease</dt>
        <dd style={{ margin: 0 }}>{target.ease ?? "—"}</dd>
        <dt style={{ color: "var(--muted)" }}>Demand</dt>
        <dd style={{ margin: 0 }}>
          {target.domain_payers_7d ?? "—"} paying agents / 7d
          {target.hits_are_proxy && (
            <span className="badge" style={{ marginLeft: 8 }}>
              domain proxy, not a request log
            </span>
          )}
        </dd>
        <dt style={{ color: "var(--muted)" }}>Snapshot</dt>
        <dd style={{ margin: 0 }}>{target.generated_on}</dd>
        {target.landing && (
          <>
            <dt style={{ color: "var(--muted)" }}>Landing</dt>
            <dd style={{ margin: 0 }}>
              <a href={target.landing} rel="noreferrer noopener" target="_blank">
                {target.landing}
              </a>
            </dd>
          </>
        )}
        <dt style={{ color: "var(--muted)" }}>Verdict</dt>
        <dd style={{ margin: 0 }}>
          {target.verdict ? (
            <>
              <span className="badge">{target.verdict}</span>
              <div style={{ marginTop: 4 }}>{target.verdict_note}</div>
            </>
          ) : (
            "unreviewed — the list scanned this source, nobody has read it"
          )}
        </dd>
      </dl>
    </main>
  );
}

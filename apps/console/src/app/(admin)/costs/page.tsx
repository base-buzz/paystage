import type { Metadata } from "next";

import "../../landing.css";
import {
  formatBytes,
  formatCount,
  percentOfLimit,
  readCosts,
  type CostMetric,
  type CostSection,
} from "@/lib/sift-costs";

/**
 * `sift402.com/costs` — usage against the free-tier limits (#668).
 *
 * The page's job is to be useful when it cannot measure. A missing usage credential renders
 * `unknown` and names the missing variable; it never renders a cached, derived or estimated number
 * in a measured-looking slot. Every limit is printed with the plan name, the value and the page/date
 * it was read from, so a reader can tell a measured figure from a remembered one.
 *
 * No billing surface, no upgrade link, no plan change. Free tiers only.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Sift — Costs",
  description: "Private free-tier usage for the Sift operator.",
  robots: { index: false, follow: false, nocache: true },
};

function measured(metric: CostMetric): string {
  if (metric.usage.state !== "measured") return "unknown";
  return metric.usage.unit === "bytes" ? formatBytes(metric.usage.value) : formatCount(metric.usage.value);
}

function limitText(metric: CostMetric): string {
  const unit = metric.usage.state === "measured" ? metric.usage.unit : metric.id.includes("operations") ? "requests" : "bytes";
  return unit === "bytes" ? `${metric.limitLabel} (${formatBytes(metric.limit)})` : metric.limitLabel;
}

function UsageCell({ metric, compact = false }: { metric: CostMetric; compact?: boolean }) {
  if (metric.usage.state === "unknown") {
    return (
      <div data-sift-cost-unknown={metric.id}>
        <strong>unknown</strong>
        {!compact ? (
          <>
            <div className="lp-note" style={{ margin: 0 }}>
              {metric.usage.reason}
            </div>
            {metric.usage.missing.length > 0 ? (
              <div className="lp-note" style={{ margin: 0 }}>
                Missing: <code>{metric.usage.missing.join(", ")}</code>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    );
  }

  const percent = percentOfLimit(metric.usage.value, metric.limit);
  return (
    <div data-sift-cost-measured={metric.id}>
      <strong>{measured(metric)}</strong> of {limitText(metric)} ({percent.toFixed(2)}%)
      <div className="lp-note" style={{ margin: 0 }}>
        read {metric.usage.observedAt.slice(0, 16).replace("T", " ")} UTC
      </div>
      {metric.note ? (
        <div className="lp-note" style={{ margin: 0 }}>
          {metric.note}
        </div>
      ) : null}
    </div>
  );
}

function ProviderTable({ section }: { section: CostSection }) {
  return (
    <section style={{ marginBottom: 28 }} data-sift-cost-provider={section.provider}>
      <h2>{section.provider}</h2>
      <p className="lp-note">
        Plan: <strong>{section.plan}</strong> · limit source read {section.readOn} from{" "}
        <a href={section.sourceUrl} rel="noopener noreferrer" target="_blank">
          {section.sourceUrl}
        </a>
        . Section: <strong>{section.state}</strong>.
      </p>
      {section.reason ? (
        <div className="lp-note" role="status" data-sift-cost-reason={section.provider}>
          {section.reason}
        </div>
      ) : null}
      <table className="admin-table-stack" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <caption className="visually-hidden">{section.provider} usage against free-tier limits</caption>
        <thead>
          <tr>
            {["Metric", "Usage against limit", "Limit source"].map((heading) => (
              <th key={heading} scope="col" style={{ textAlign: "left", padding: "8px 10px", borderBottom: "1px solid #ddd" }}>
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.metrics.map((metric) => (
            <tr key={metric.id} data-sift-cost-metric={metric.id}>
              <td data-label="Metric" style={{ padding: "8px 10px", borderBottom: "1px solid #eee", verticalAlign: "top" }}>{metric.label}</td>
              <td data-label="Usage against limit" style={{ padding: "8px 10px", borderBottom: "1px solid #eee", verticalAlign: "top" }}>
                <UsageCell metric={metric} compact={Boolean(section.reason)} />
              </td>
              <td data-label="Limit source" style={{ padding: "8px 10px", borderBottom: "1px solid #eee", verticalAlign: "top" }}>
                {metric.limitLabel}
                <div className="lp-note" style={{ margin: 0 }}>
                  {metric.limitSource}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default async function CostsPage() {
  const report = await readCosts();
  const unknown = [report.supabase, report.r2].filter((section) => section.state !== "measured");

  return (
    <main className="lp-wide">
      <div className="lp-wide-head">
        <p className="lp-note" style={{ marginBottom: 4 }}>
          Sift · private dashboard
        </p>
        <h1>Costs</h1>
        <p className="lp-lead">
          Supabase and Cloudflare R2 usage against their free-tier limits. A figure is either measured or the word <code>unknown</code> with
          the missing credential named — this page does not estimate, cache or borrow a number.
        </p>
        <p className="lp-note">
          Read {report.readAt.slice(0, 16).replace("T", " ")} UTC. Free tiers only: there is no billing page, no upgrade path and no plan
          change on this surface.
        </p>
        <nav aria-label="Sift pages" className="lp-note">
          <a href="/prospects">Prospects</a> · <a href="/costs">Costs</a>
        </nav>
      </div>

      {unknown.length > 0 ? (
        <div className="lp-note" role="alert" data-sift-costs-unknown={unknown.map((section) => section.provider).join(",")}>
          <strong>{unknown.length} provider{unknown.length === 1 ? " is" : "s are"} unknown.</strong> The page says which credential is missing
          below; it does not substitute a number. An unknown here is a deployment fact, not a zero-usage reading.
        </div>
      ) : null}

      <ProviderTable section={report.supabase} />
      <ProviderTable section={report.r2} />

      <p className="lp-note">
        The limit sentences are third-party facts and were read on {report.supabase.readOn} from the two pages linked above. If either provider
        changes its free tier, this page is the first thing that should change — a correct implementation of a stale limit is still wrong.
      </p>
    </main>
  );
}

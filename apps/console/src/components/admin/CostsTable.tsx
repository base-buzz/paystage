"use client";

/**
 * The two free-tier usage tables on `/costs`, rendered by the shared `AdminTable`.
 *
 * The page's job is unchanged: a missing usage credential renders `unknown` with the missing variable
 * named; it never shows a cached, derived or estimated number in a measured-looking slot. Each limit
 * is printed with the plan, the value and the page/date it was read from, so a reader can tell a
 * measured figure from a remembered one. The inline table padding and borders are gone; the shared
 * table owns the cells.
 */
import { AdminTable, type Col } from "@/components/admin/AdminTable";
import {
  formatBytes,
  formatCount,
  percentOfLimit,
  type CostMetric,
  type CostSection,
} from "@/lib/sift-costs";

function measured(metric: CostMetric): string {
  if (metric.usage.state !== "measured") return "unknown";
  return metric.usage.unit === "bytes" ? formatBytes(metric.usage.value) : formatCount(metric.usage.value);
}

function limitText(metric: CostMetric): string {
  const unit = metric.usage.state === "measured" ? metric.usage.unit : metric.id.includes("operations") ? "requests" : "bytes";
  return unit === "bytes" ? `${metric.limitLabel} (${formatBytes(metric.limit)})` : metric.limitLabel;
}

function UsageCell({ metric }: { metric: CostMetric }) {
  if (metric.usage.state === "unknown") {
    return (
      <div data-sift-cost-unknown={metric.id}>
        <strong>unknown</strong>
        <div className="admin-cell-sub">{metric.usage.reason}</div>
        {metric.usage.missing.length > 0 ? (
          <div className="admin-cell-sub">
            Missing: <code>{metric.usage.missing.join(", ")}</code>
          </div>
        ) : null}
      </div>
    );
  }

  const percent = percentOfLimit(metric.usage.value, metric.limit);
  return (
    <div data-sift-cost-measured={metric.id}>
      <strong>{measured(metric)}</strong> of {limitText(metric)} ({percent.toFixed(2)}%)
      <div className="admin-cell-sub">
        read {metric.usage.observedAt.slice(0, 16).replace("T", " ")} UTC
      </div>
      {metric.note ? <div className="admin-cell-sub">{metric.note}</div> : null}
    </div>
  );
}

const COLUMNS: Col<CostMetric>[] = [
  {
    key: "metric",
    header: "Metric",
    render: (metric) => metric.label,
  },
  {
    key: "usage",
    header: "Usage against limit",
    render: (metric) => <UsageCell metric={metric} />,
  },
  {
    key: "source",
    header: "Limit source",
    render: (metric) => (
      <>
        {metric.limitLabel}
        <div className="admin-cell-sub">{metric.limitSource}</div>
      </>
    ),
  },
];

export function CostsTable({ section }: { section: CostSection }) {
  return (
    <section data-sift-cost-provider={section.provider}>
      <h2 className="admin-section">{section.provider}</h2>
      <p className="admin-meta">
        Plan: <strong>{section.plan}</strong> · limit source read {section.readOn} from{" "}
        <a href={section.sourceUrl} rel="noopener noreferrer" target="_blank">
          {section.sourceUrl}
        </a>
        . Section: <strong>{section.state}</strong>.
      </p>
      {section.reason ? (
        <div className="admin-meta" role="status" data-sift-cost-reason={section.provider}>
          {section.reason}
        </div>
      ) : null}
      <AdminTable
        rows={section.metrics}
        columns={COLUMNS}
        rowKey={(metric) => metric.id}
        rowAttrs={(metric) => ({ "data-sift-cost-metric": metric.id })}
        caption={`${section.provider} usage against free-tier limits`}
        source={section.sourceUrl}
        emptyReason="this provider reports no metrics — the read is empty, not a zero-usage reading"
      />
    </section>
  );
}

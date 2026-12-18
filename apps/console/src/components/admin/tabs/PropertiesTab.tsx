import { AbsenceBanner, Panel, PanelGrid } from "@/components/admin/tabs/parts";
import { formatNzt } from "@/lib/admin-format";
import { adminFixtureMode, fixturePropertyPerformance } from "@/lib/admin-fixtures";
import {
  assertPropertyRowsCarryAsOf,
  propertyAbsenceBanners,
  readPropertyPerformance,
  type PropertyPerformanceData,
  type PropertyPerformanceRow,
} from "@/lib/property-performance";

/**
 * `?tab=properties` — property performance (#1175).
 *
 * One row per property, the key numbers that property's own instruments can answer, the as-of of
 * each row, and **one link** to the property's own screen. It is deliberately not six mini
 * dashboards: the row is the unit, and the detail lives on the property itself.
 *
 * The two words a reader must never confuse:
 *   - `not measured` is a field no source answers for, with the reason beside it;
 *   - `no measurement` is a property with no measured number at all — never a `0`.
 *
 * The coverage line names what it counts: a property is instrumented when at least one **numeric**
 * metric has a measured value. A state string (season state, profile state) is shown as a fact but
 * is not a number and does not count by itself.
 */

function MetricBlock({
  metric,
  rowAsOf,
}: {
  metric: PropertyPerformanceRow["metrics"][number];
  rowAsOf: string;
}) {
  if (metric.state === "measured") {
    return (
      <div
        className="admin-property-metric"
        data-metric={metric.id}
        data-metric-state="measured"
        data-metric-numeric={metric.numeric ? "true" : "false"}
      >
        <span className="admin-label">{metric.label}</span>
        <strong className="admin-property-value">{metric.value}</strong>
        <span className="admin-cell-sub">{metric.note}</span>
        {metric.asOf && metric.asOf !== rowAsOf ? (
          <span className="admin-cell-sub admin-nowrap">as of {formatNzt(metric.asOf)}</span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="admin-property-metric" data-metric={metric.id} data-metric-state="not_measured">
      <span className="admin-label">{metric.label}</span>
      <strong className="admin-property-value admin-property-missing" data-not-measured>
        not measured
      </strong>
      <span className="admin-cell-sub">{metric.note}</span>
    </div>
  );
}

function PropertyRow({ row }: { row: PropertyPerformanceRow }) {
  return (
    <li
      className="admin-property-row"
      data-property={row.domain}
      data-as-of={row.asOf}
      data-instrumented={row.instrumented ? "true" : "false"}
    >
      <div className="admin-property-head">
        <a
          className="admin-property-domain"
          href={row.href}
          rel="noreferrer noopener"
          target="_blank"
          aria-label={`${row.domain} — open the property's own screen`}
        >
          {row.domain} ↗
        </a>
        {row.instrumented ? null : (
          <span className="admin-chip" data-property-status="no_measurement">
            no measurement
          </span>
        )}
      </div>

      <div className="admin-property-metrics">
        {row.metrics.map((metric) => (
          <MetricBlock key={metric.id} metric={metric} rowAsOf={row.asOf} />
        ))}
      </div>

      <div className="admin-property-asof">
        <span className="admin-label">as of</span>
        <span className="admin-nowrap" data-row-as-of>
          {formatNzt(row.asOf)}
        </span>
      </div>
    </li>
  );
}

export function PropertiesView({ data }: { data: PropertyPerformanceData }) {
  // A row without an as-of is a contract violation, not a cosmetic gap: refuse to render it.
  assertPropertyRowsCarryAsOf(data.rows);
  const banners = propertyAbsenceBanners(data.rows);

  return (
    <>
      {banners.map((banner) => (
        <AbsenceBanner key={banner.source} source={banner.source} what={banner.what} />
      ))}
      <PanelGrid>
        <Panel
          id="property-performance"
          wide
          title="Property performance"
          meaning="Every property's key numbers in one screen — one row per property, its as-of, and one link to the property's own screen. A field with no instrumentation says not measured; a property with no measured number says no measurement, never 0."
          source="committed sweeps · events · npm · Supabase tables"
          meta={{
            asOf: data.readAt,
            window: "current read",
            n: data.rows.length,
            nLabel: "properties",
          }}
          note={`${data.measuredNumbers} measured numbers · ${data.notMeasuredFields} not measured · state facts do not count`}
        >
          <p className="admin-property-coverage" data-property-coverage={`${data.instrumented}/${data.total}`}>
            <strong>{data.coverageLine}</strong>
            <span className="admin-cell-sub">
              {data.total - data.instrumented} with no measurement · measured numbers only
            </span>
          </p>

          <ul className="admin-property-list">
            {data.rows.map((row) => (
              <PropertyRow key={row.domain} row={row} />
            ))}
          </ul>
        </Panel>
      </PanelGrid>
    </>
  );
}

export async function PropertiesTab() {
  if (adminFixtureMode()) return <PropertiesView data={fixturePropertyPerformance()} />;
  return <PropertiesView data={await readPropertyPerformance()} />;
}

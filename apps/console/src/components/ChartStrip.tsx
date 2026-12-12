"use client";

import { useEffect, useState } from "react";
import {
  emptyProvenanceCounts,
  PROVENANCE_COLORS,
  PROVENANCE_LABELS,
  type ProvenanceLabel,
} from "@/lib/provenance";
import { DemandScope } from "@/components/DemandScope";

/**
 * The activity strip as charts rather than counters.
 *
 * A number says how much. A shape says whether it is growing, whether it stopped, and whether the
 * growth is us. Both series carry the caveat they need: installs include our own CI, and the request
 * bars are split by all four provenance labels, so our own loadgen and probes are visible instead of
 * being folded into a "not ours" claim the stored values cannot support.
 */
type NpmWeek = { week: string; installs: number };
type RequestDay = { day: string } & Record<ProvenanceLabel, number>;

export function ChartStrip() {
  const [npm, setNpm] = useState<NpmWeek[] | null>(null);
  const [requests, setRequests] = useState<RequestDay[] | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/charts", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        setNpm(j?.npm ?? null);
        setRequests(j?.requests ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!npm && !requests) return null;

  return (
    <section className="lp-charts" aria-label="Project activity over time">
      {npm && <NpmChart weeks={npm} />}
      {requests && <RequestChart days={requests} />}
    </section>
  );
}

function NpmChart({ weeks }: { weeks: NpmWeek[] }) {
  const max = Math.max(...weeks.map((w) => w.installs), 1);
  const total = weeks.reduce((s, w) => s + w.installs, 0);
  const thisWeek = weeks.at(-1)?.installs ?? 0;

  return (
    <figure className="lp-chart">
      <figcaption className="lp-chart-head">
        <span>npm installs, 12 weeks</span>
        <span className="lp-chart-note">includes our own CI and mirrors · {total.toLocaleString("en-US")} total</span>
      </figcaption>
      <div className="lp-chart-bars" role="img" aria-label={`npm installs per week for 12 weeks, ${thisWeek} this week`}>
        {weeks.map((w, i) => (
          <span
            key={w.week}
            className={`lp-chart-bar${i === weeks.length - 1 ? " is-current" : ""}`}
            style={{ height: `${Math.max((w.installs / max) * 100, w.installs > 0 ? 3 : 1)}%` }}
            title={`week ending ${w.week}: ${w.installs.toLocaleString("en-US")}`}
          />
        ))}
      </div>
      <div className="lp-chart-axis">
        <span>{weeks[0]?.week.slice(5)}</span>
        <span>this week: {thisWeek.toLocaleString("en-US")}</span>
        <span>{weeks.at(-1)?.week.slice(5)}</span>
      </div>
    </figure>
  );
}

function RequestChart({ days }: { days: RequestDay[] }) {
  const totals = emptyProvenanceCounts();
  for (const day of days) {
    for (const label of PROVENANCE_LABELS) totals[label] += day[label];
  }
  const all = PROVENANCE_LABELS.reduce((sum, label) => sum + totals[label], 0);
  const max = Math.max(
    ...days.map((day) => PROVENANCE_LABELS.reduce((sum, label) => sum + day[label], 0)),
    1,
  );
  const breakdown = PROVENANCE_LABELS.map(
    (label) => `${label} ${totals[label].toLocaleString("en-US")}`,
  ).join(" · ");

  return (
    <figure className="lp-chart">
      <figcaption className="lp-chart-head">
        <span>requests per day, 30 days</span>
        <span className="lp-chart-note">
          {all.toLocaleString("en-US")} total · {breakdown}
        </span>
      </figcaption>
      <DemandScope source="our event log (events), requests per day over the last 30 days" />
      <div
        className="lp-chart-bars"
        role="img"
        aria-label={`requests per day for 30 days, ${all} total by provenance: ${breakdown}`}
      >
        {days.map((d) => {
          const total = PROVENANCE_LABELS.reduce((sum, label) => sum + d[label], 0);
          return (
            <span
              key={d.day}
              className="lp-chart-bar is-stacked"
              style={{ height: `${Math.max((total / max) * 100, total > 0 ? 3 : 1)}%` }}
              title={`${d.day}: ${PROVENANCE_LABELS.map((label) => `${d[label]} ${label}`).join(", ")}`}
            >
              {PROVENANCE_LABELS.map((label) => (
                <span
                  key={label}
                  style={{
                    width: "100%",
                    height: `${total === 0 ? 0 : (d[label] / total) * 100}%`,
                    background: PROVENANCE_COLORS[label],
                    opacity: 0.8,
                  }}
                />
              ))}
            </span>
          );
        })}
      </div>
      <div className="lp-chart-axis">
        <span>{days[0]?.day.slice(5)}</span>
        <span>all four labels counted</span>
        <span>today</span>
      </div>
    </figure>
  );
}

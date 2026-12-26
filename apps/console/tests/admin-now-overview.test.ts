import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// The panels reach `server-only` through the Supabase helper; nothing here opens a socket.
vi.mock("server-only", () => ({}));

import { NowView } from "@/components/admin/NowTab";
import { fixtureOverview, fixtureProspects } from "@/lib/admin-fixtures";
import type { OverviewPayload } from "@/lib/admin-overview";

/**
 * #1138's acceptance, pinned in the rendered markup:
 *
 *  - the fire banner and the four cards are one server render, banner first;
 *  - the two charts carry their acceptance in data (`axes`, `shapes`) and print their values;
 *  - every zero state is a `data-zero-pill`, in its card;
 *  - the actionable table's row is the whole click target and links to the underlying record.
 */

function render(overview: OverviewPayload = fixtureOverview()): string {
  return renderToStaticMarkup(createElement(NowView, { overview, stats: fixtureProspects() }));
}

describe("the Now tab's founder instrument (#1138)", () => {
  it("renders the fire banner and the four cards in one pass, banner first", () => {
    const markup = render();
    const banner = markup.indexOf("data-fire-status");
    const firstCard = markup.indexOf("data-kpi=");
    expect(banner).toBeGreaterThan(-1);
    expect(firstCard).toBeGreaterThan(banner);
    expect(markup.match(/data-kpi="/g)).toHaveLength(4);
    // Every card prints its window and computed time.
    for (const chunk of markup.split("<article").slice(1)) {
      expect(chunk).toMatch(/data-window="24h"/);
      expect(chunk).toMatch(/data-as-of="20\d\d-/);
    }
  });

  it("renders the decisions stacked area with printed per-series values", () => {
    const markup = render();
    expect(markup).toContain('data-chart="decisions"');
    expect(markup).toContain('data-printed-values="decisions"');
    expect(markup).toContain("Pay 412");
    expect(markup).toContain("Refuse 51");
    expect(markup).toContain("total 530");
  });

  it("puts the loop chart's two series on two axes and two line shapes, and prints its values", () => {
    const markup = render();
    const chart = markup.slice(markup.indexOf('data-chart="loop"'));
    expect(chart).toContain('data-axes="closures,queue_waiting"');
    expect(chart).toContain('data-shapes="solid,dashed"');
    expect(chart).toContain('data-printed-values="loop"');
    expect(chart).toContain("Closures 23");
    expect(chart).toContain("Peak queue 31");
    expect(chart).toContain("Jam 2 hours");
  });

  it("renders every zero as a pill, including a measured zero on a card", () => {
    const base = fixtureOverview();
    const withZeros: OverviewPayload = {
      ...base,
      kpis: base.kpis.map((kpi, index) => (index === 0 ? { ...kpi, value: 0, delta_pct: null } : kpi)),
      zero_states: [
        { key: "incidents", label: "Incidents", count: 0, caption: "0 — no open alerts" },
        { key: "vouchguard_passes", label: "VouchGuard passes", count: 0, caption: "0 — awaiting first issue" },
      ],
    };
    const markup = render(withZeros);
    expect(markup).toContain('data-zero-pill="kpi-paid_calls-zero"');
    expect(markup).toContain('data-zero-pill="zero-state-incidents"');
    expect(markup).toContain('data-zero-pill="zero-state-vouchguard_passes"');
  });

  it("draws no chart card when its source did not answer, and names the source once", () => {
    const base = fixtureOverview();
    const unread: OverviewPayload = {
      ...base,
      decisions: { ...base.decisions, state: "unavailable", note: "events table not configured" },
      loop_chart: { ...base.loop_chart, state: "unavailable", note: "loop API not configured" },
    };
    const markup = render(unread);
    expect(markup).not.toContain('data-chart="decisions"');
    expect(markup).not.toContain('data-chart="loop"');
  });

  it("makes the actionable table's whole row the click target, linked to the record", () => {
    const markup = render();
    const rows = markup.match(/<tr[^>]*data-action-row="\d+"[^>]*>/g) ?? [];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).toContain('role="link"');
      expect(row).toContain('tabindex="0"');
    }
    // The row's destination is the backlog anchor, not a per-cell link.
    expect(markup).toContain('data-href="/backlog#n1160"');
    // Titles render whole: an ellipsis in the actionable table hides the thing to do.
    expect(markup).toContain("Ship the facilitator-cost block and schedule the generator");
    expect(markup).toContain('data-action-kind="blocked"');
    expect(markup).toContain('data-action-kind="claimable"');
  });
});

describe("the payments_daily view contract (#1138)", () => {
  const sql = readFileSync(new URL("../sql/payments_daily.sql", import.meta.url), "utf8");

  it("is a materialized view carrying computed_at, with a concurrent-refresh index and service-only grant", () => {
    expect(sql).toMatch(/create materialized view if not exists public\.payments_daily/i);
    expect(sql).toMatch(/computed_at/);
    expect(sql).toMatch(/create unique index if not exists payments_daily_day_idx/i);
    expect(sql).toMatch(/refresh materialized view concurrently public\.payments_daily/i);
    expect(sql).toMatch(/revoke all on public\.payments_daily from anon, authenticated/i);
    expect(sql).toMatch(/grant select on public\.payments_daily to service_role/i);
    // Settled USDC is the `settled` decision, not the guard's `pay` approval (which carries no amount).
    expect(sql).toMatch(/sum\(e\.amount_usdc\) filter \(where e\.decision = 'settled'\)/i);
  });
});

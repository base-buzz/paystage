import { TABS, type TabId } from "@/lib/tabs";

/**
 * What each unbuilt tab will hold, quoted verbatim from the plan's §6 table (insight-catalog.md).
 *
 * A placeholder must not look like an empty chart: it has no axes, no zero value and no "no data" label,
 * because those read as a measurement that happens to be empty. It says plainly that the tab is not built yet.
 */
type PlaceholderCopy = {
  /** Hero row: the shape the tab is for. */
  hero: string;
  /** Supporting tiles. */
  tiles: string;
  /** The one table. */
  table: string;
};

const PLACEHOLDERS: Record<Exclude<TabId, "now">, PlaceholderCopy> = {
  machine: {
    hero: "lane utilisation (trend)",
    tiles: "jam hours · merge p50 · bounce rate",
    table: "sessions, by last activity",
  },
  queue: {
    hero: "backlog by state (trend)",
    tiles: "open age p50 · stale · closed/24h",
    table: "open rows, sortable by blocked-by",
  },
  research: {
    hero: "research→row conversion (rate)",
    tiles: "queue depth by lever · findings/week",
    table: "subjects with their rows",
  },
  market: {
    hero: "prospect funnel (funnel)",
    tiles: "verdict mix · evidence freshness",
    table: "prospects, by ease×payoff",
  },
  money: {
    hero: "calls & refusals (trend)",
    tiles: "latency p50 · payer concentration · client mix",
    table: "recent refusals with reason codes",
  },
};

export function TabPlaceholder({ tab }: { tab: TabId }) {
  if (tab === "now") return null;
  const label = TABS.find((item) => item.id === tab)?.label ?? tab;
  const copy = PLACEHOLDERS[tab];

  return (
    <section className="admin-card admin-card-pad" data-tab-placeholder={tab}>
      <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-3)", flexWrap: "wrap" }}>
        <h2 className="admin-section" style={{ margin: 0 }}>
          {label}
        </h2>
        <span className="admin-chip" style={{ margin: 0 }}>
          not built yet
        </span>
      </div>
      <p style={{ margin: "var(--admin-gap-3) 0 0" }}>
        {copy.hero} — supporting tiles: {copy.tiles}; table: {copy.table}.
      </p>
      <p className="admin-meta" style={{ margin: "var(--admin-gap-2) 0 0" }}>
        <strong>Not built yet</strong>: this tab renders no query, chart or table, so there is no empty
        chart to mistake for a measured zero.
      </p>
    </section>
  );
}

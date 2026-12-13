import { SignInModal } from "@/components/admin/SignInModal";
import { PanelGrid } from "@/components/admin/tabs/parts";
import { TABS, type TabId } from "@/lib/tabs";

/**
 * The signed-out frame for every tab.
 *
 * The dashboard must not query until a session exists, so this component is the whole page when
 * `sessionOk()` is false: it draws the same cards with the same **names** and no `data-figure`, no
 * `data-panel` meta and no source line. A reader sees what the tab measures; a scraper sees no
 * numbers, because none were read.
 *
 * The panel names are the tab's contract, not copy decoration: they are what each tab ships when
 * signed in, so the signed-out page and the signed-in page cannot describe different instruments.
 */
const PANELS: Record<Exclude<TabId, "now">, readonly string[]> = {
  traffic: ["External traffic", "Calls by source (all four labels)", "Calls by channel", "npm downloads above the CI floor"],
  queue: ["Open items by state", "Blocked by gate", "Closures per day", "Time to merge p50", "Five oldest claimable rows"],
  machine: ["Recent CI runs", "Deploy sha", "Canary version", "Loop scheduler"],
  research: ["Subjects by status", "Subjects opened per week", "Subjects closed per week", "Findings with rows vs rows filed", "Oldest open subject"],
  market: ["Sellers measured", "Hosts serving a 402", "Median price", "Settlement coverage", "Capture dates"],
  money: ["Settlements in the window", "Unique payers", "Per-network split", "What the aggregate includes", "Last five settlements"],
  spend: ["Spend today", "Last 7 days, day by day", "By model", "What the total includes"],
  properties: ["Property performance"],
  competitors: ["Last seven days of changes", "Snapshot store", "Rail pressure and safety coverage"],
};

export function SignedOutTab({ tab }: { tab: TabId }) {
  if (tab === "now") return null;
  const label = TABS.find((item) => item.id === tab)?.label ?? tab;
  const panels = PANELS[tab];

  return (
    <>
      <section className="admin-card admin-card-pad" data-signed-out={tab} style={{ marginBottom: "var(--admin-gap-4)" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "var(--admin-gap-3)", flexWrap: "wrap" }}>
          <span className="admin-label">{label}</span>
          <strong style={{ fontSize: "var(--admin-fs-body)" }}>Sign in to load this tab&apos;s measurements.</strong>
        </div>
        <p className="admin-meta" style={{ margin: "var(--admin-gap-2) 0 0" }}>
          Nothing on this tab is read until the operator session exists. No figure, no source line and no
          empty chart is drawn behind the dialog.
        </p>
      </section>

      <PanelGrid>
        {panels.map((title) => (
          <section key={title} className="admin-card admin-card-pad">
            <h2 className="admin-section" style={{ marginTop: 0 }}>
              {title}
            </h2>
            <ul aria-hidden style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
              {[70, 52, 38].map((width) => (
                <li key={width} style={{ height: 12, width: `${width}%`, background: "var(--panel-2)", borderRadius: 3 }} />
              ))}
            </ul>
            <p className="admin-meta" style={{ marginBottom: 0 }}>
              Hidden until you sign in.
            </p>
          </section>
        ))}
      </PanelGrid>

      <SignInModal />
    </>
  );
}

/** Every tab id the signed-out frame can draw, exported for the coverage test. */
export const SIGNED_OUT_TABS = Object.keys(PANELS) as Exclude<TabId, "now">[];

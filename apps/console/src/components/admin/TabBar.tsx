import Link from "next/link";

import { TABS, tabHref, type TabId } from "@/lib/tabs";

/** Badge values keyed by each tab's `badgeKey`; a missing key means no badge. */
export type TabBadges = Partial<Record<string, string | number>>;

/**
 * The six dashboard tabs, as a server component: real `<Link>`s, no client JavaScript.
 *
 * Keyboard access is the browser's own link behaviour — Tab to move, Enter to open — which is why this is
 * a `<nav>` of anchor elements rather than a roving-tabindex widget. The active tab carries
 * `aria-current="page"`, the same contract the window picker uses.
 */
export function TabBar({
  active,
  window,
  badges = {},
}: {
  active: TabId;
  window: string;
  badges?: TabBadges;
}) {
  return (
    <nav
      aria-label="Dashboard tabs"
      className="admin-chips"
      style={{ margin: "0 0 var(--admin-gap-4)", rowGap: "var(--admin-gap-2)" }}
    >
      {TABS.map((tab) => {
        const badge = tab.badgeKey ? badges[tab.badgeKey] : undefined;
        const current = tab.id === active;
        return (
          <Link
            key={tab.id}
            href={tabHref(tab, window)}
            className="admin-chip"
            data-tab={tab.id}
            aria-current={current ? "page" : undefined}
            style={current ? { borderColor: "var(--admin-ring)", color: "var(--text)" } : undefined}
          >
            <span>{tab.label}</span>
            {badge !== undefined && badge !== "" && (
              <span
                data-tab-badge={String(badge)}
                style={{
                  marginLeft: 6,
                  padding: "0 6px",
                  borderRadius: 999,
                  background: "var(--admin-active)",
                  border: "1px solid var(--admin-ring)",
                  color: "var(--text)",
                  fontSize: "var(--admin-fs-label)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

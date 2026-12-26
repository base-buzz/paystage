/**
 * The dashboard tabs (insight-catalog plan §6, decided 2026-12-12; Spend added 2026-12-14
 * because the model spend ledger is a number the operator watches, not a chat line;
 * Competitors added by #1182).
 *
 * A tab is a **router**, not decoration: the id lives in the URL (`?tab=machine`), so a tab is linkable,
 * survives refresh, and can be pasted into a message. The id is a stable string and never an index —
 * reordering the bar must not silently change what `?tab=3` means.
 *
 * `href` is deliberately relative (`?tab=…`) rather than `/dashboard?tab=…`: the admin host is rewritten
 * from `/` to this page by middleware, and a relative query keeps the tab working at both addresses.
 * The window is appended by `tabHref`, so switching tab preserves the reader's chosen window.
 *
 * `badgeKey` is the semantic key into `TabBar`'s badge map. A tab without news simply has no key.
 */

export const TAB_IDS = ["now", "traffic", "machine", "queue", "research", "market", "money", "spend", "properties", "competitors"] as const;

export type TabId = (typeof TAB_IDS)[number];

export const DEFAULT_TAB: TabId = "now";

export interface Tab {
  readonly id: TabId;
  readonly label: string;
  /** Relative href carrying the tab and nothing else; `tabHref` adds the window. */
  readonly href: string;
  /** Optional key for a badge value supplied to `TabBar`; absent means this tab has no badge. */
  readonly badgeKey?: string;
}

export const TABS: readonly Tab[] = [
  { id: "now", label: "Now", href: "?tab=now" },
  { id: "traffic", label: "Traffic", href: "?tab=traffic" },
  { id: "machine", label: "Machine", href: "?tab=machine" },
  { id: "queue", label: "Queue", href: "?tab=queue", badgeKey: "queue_open" },
  { id: "research", label: "Research", href: "?tab=research" },
  { id: "market", label: "Market", href: "?tab=market" },
  { id: "money", label: "Money", href: "?tab=money" },
  { id: "spend", label: "Spend", href: "?tab=spend" },
  { id: "properties", label: "Properties", href: "?tab=properties" },
  { id: "competitors", label: "Competitors", href: "?tab=competitors" },
];

/**
 * Unknown, absent and array-valued params all mean the default. The URL is a control a person can edit,
 * so a typo must render the dashboard rather than throw or 404.
 */
export function parseTab(raw: string | string[] | null | undefined): TabId {
  if (typeof raw !== "string") return DEFAULT_TAB;
  return (TAB_IDS as readonly string[]).includes(raw) ? (raw as TabId) : DEFAULT_TAB;
}

/** The shareable address for one tab at one window. `window` is already validated by the caller. */
export function tabHref(tab: Pick<Tab, "href">, window: string): string {
  return `${tab.href}&window=${encodeURIComponent(window)}`;
}

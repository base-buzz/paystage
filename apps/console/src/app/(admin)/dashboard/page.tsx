import type { Metadata } from "next";
import Link from "next/link";
import { headers, cookies } from "next/headers";

import "../../landing.css";
import { NowSignedOut, NowTab } from "@/components/admin/NowTab";
import { TabBar, type TabBadges } from "@/components/admin/TabBar";
import { CompetitorsTab } from "@/components/admin/tabs/CompetitorsTab";
import { MachineTab } from "@/components/admin/tabs/MachineTab";
import { MarketTab } from "@/components/admin/tabs/MarketTab";
import { MoneyTab } from "@/components/admin/tabs/MoneyTab";
import { QueueTab } from "@/components/admin/tabs/QueueTab";
import { ResearchTab } from "@/components/admin/tabs/ResearchTab";
import { SpendTab } from "@/components/admin/tabs/SpendTab";
import { PropertiesTab } from "@/components/admin/tabs/PropertiesTab";
import { TrafficTab } from "@/components/admin/tabs/TrafficTab";
import { SignedOutTab } from "@/components/admin/tabs/SignedOutTab";
import { OVERVIEW_WINDOWS, resolveDashboardWindow, type OverviewWindow } from "@/lib/admin-overview";
import { readQueueOpenCount } from "@/lib/admin-queue";
import { authorizeSiftRequest } from "@/lib/sift-auth";
import { TABS, parseTab, type TabId } from "@/lib/tabs";
import { adminFixtureMode } from "@/lib/admin-fixtures";

/**
 * The dashboard shell: one page, ten URL-addressable tabs (insight-catalog plan §6, plus Spend,
 * Properties and Competitors from #1182).
 *
 * The tab is in the URL (`?tab=machine&window=24h`), so it is linkable, survives refresh and can be pasted
 * into a message. The window picker sits above the tabs and persists across them because a window is a
 * property of the reader, not of the tab.
 *
 * **Only the active tab queries its panels.** The server parses `searchParams`, then renders exactly one
 * tab; the five inactive tabs cost no aggregate read. Signed out, none of the tab readers is called at
 * all and the page draws the same frame with a sign-in dialog — no figure, no source line, nothing to
 * read out of the page source.
 *
 * **The one read the shell itself makes is the tab bar's badge** (`queue_open`, from `backlog_rows`),
 * and only while signed in. It is a `HEAD` count, not a panel read; a failure simply omits the badge
 * rather than printing a zero. That exception is named here so "only the active tab queries" stays a
 * true statement about data panels.
 *
 * It lives at `/dashboard` rather than a route-group `/` because a group cannot own a path: `app/page.tsx`
 * is the public landing page, so `(admin)/page.tsx` was dead code and `admin.paystage.xyz/` was quietly
 * serving the marketing page for the whole of 2026-12-11. The middleware rewrites the admin host's `/`
 * to this route, so both addresses reach this shell.
 */
export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

async function sessionOk(): Promise<boolean> {
  // Local screenshot mode only: a production build cannot set this flag (see admin-fixtures).
  if (adminFixtureMode()) return true;
  const h = await headers();
  const jar = await cookies();
  const auth = await authorizeSiftRequest(
    new Request("https://admin.local/", { headers: { cookie: jar.toString(), host: h.get("host") ?? "" } }),
  );
  return auth.ok;
}

/** Preserve every other query parameter; the window is one control on a page that may grow others. */
function hrefForWindow(next: OverviewWindow, params: SearchParams): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key === "window" || value === undefined) continue;
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else query.append(key, value);
  }
  query.set("window", next);
  return `?${query.toString()}`;
}

function WindowSwitcher({ current, params }: { current: OverviewWindow; params: SearchParams }) {
  return (
    <nav aria-label="Time window" className="admin-chips" style={{ margin: 0 }}>
      {OVERVIEW_WINDOWS.map((window) => (
        <Link
          key={window}
          href={hrefForWindow(window, params)}
          className="admin-chip"
          aria-current={window === current ? "page" : undefined}
          style={window === current ? { borderColor: "var(--admin-ring)", color: "var(--text)" } : undefined}
        >
          {window}
        </Link>
      ))}
    </nav>
  );
}

/** The active tab's panel component. Exactly one branch runs per request, so the others cost no read. */
function TabPanels({ tab, window }: { tab: TabId; window: OverviewWindow }) {
  switch (tab) {
    case "now":
      return <NowTab window={window} />;
    case "traffic":
      return <TrafficTab window={window} />;
    case "queue":
      return <QueueTab window={window} />;
    case "machine":
      return <MachineTab window={window} />;
    case "research":
      return <ResearchTab window={window} />;
    case "market":
      return <MarketTab />;
    case "money":
      return <MoneyTab window={window} />;
    case "spend":
      return <SpendTab />;
    case "properties":
      return <PropertiesTab />;
    case "competitors":
      return <CompetitorsTab />;
    default:
      return null;
  }
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  // Both controls are validated: `?tab=bogus&window=bogus` renders now/24h instead of throwing.
  const active = parseTab(params.tab);
  const window = resolveDashboardWindow(active, params.window);
  const activeLabel = TABS.find((tab) => tab.id === active)?.label ?? active;

  const signedIn = await sessionOk();
  // Signed out: no badge read either. A failed count omits the badge rather than showing 0.
  const badges: TabBadges = {};
  if (signedIn) {
    const open = adminFixtureMode() ? 84 : await readQueueOpenCount();
    if (open !== null) badges.queue_open = open;
  }

  return (
    <main>
      <div style={{ marginBottom: "var(--admin-gap-4)" }}>
        <h1 className="admin-title">
          Dashboard <span className="admin-title-note">{activeLabel}</span>
        </h1>
        <p className="admin-lead">
          What is on fire, what moved, and the researched targets behind it. <Link href="/prospects">Open the table</Link>.
        </p>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--admin-gap-3)",
          flexWrap: "wrap",
          marginBottom: "var(--admin-gap-3)",
        }}
      >
        <span className="admin-label">Window</span>
        <WindowSwitcher current={window} params={params} />
        <span className="admin-meta" style={{ margin: 0 }}>
          applies to every tab
        </span>
      </div>

      <TabBar active={active} window={window} badges={badges} />

      {signedIn ? (
        <TabPanels tab={active} window={window} />
      ) : active === "now" ? (
        <NowSignedOut />
      ) : (
        <SignedOutTab tab={active} />
      )}
    </main>
  );
}

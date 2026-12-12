import type { Metadata } from "next";
import Link from "next/link";
import { headers, cookies } from "next/headers";

import "../../landing.css";
import { NowSignedOut, NowTab } from "@/components/admin/NowTab";
import { TabBar } from "@/components/admin/TabBar";
import { TabPlaceholder } from "@/components/admin/TabPlaceholder";
import { OVERVIEW_WINDOWS, parseWindow, type OverviewWindow } from "@/lib/admin-overview";
import { authorizeSiftRequest } from "@/lib/sift-auth";
import { TABS, parseTab } from "@/lib/tabs";

/**
 * The dashboard shell: one page, six URL-addressable tabs (insight-catalog plan §6).
 *
 * The tab is in the URL (`?tab=machine&window=24h`), so it is linkable, survives refresh and can be pasted
 * into a message. The window picker sits above the tabs and persists across them because a window is a
 * property of the reader, not of the tab.
 *
 * **Only the active tab queries.** The server parses `searchParams`, then renders exactly one tab. The five
 * unbuilt tabs render a placeholder card and make no read at all; the `now` tab is the existing overview,
 * extracted to `NowTab.tsx` so this shell stays a router rather than a wall of data access.
 *
 * It lives at `/dashboard` rather than a route-group `/` because a group cannot own a path: `app/page.tsx`
 * is the public landing page, so `(admin)/page.tsx` was dead code and `admin.paystage.xyz/` was quietly
 * serving the marketing page for the whole of 2026-12-11. The middleware rewrites the admin host's `/`
 * to this route, so both addresses reach this shell. Signed out, the `now` tab draws the same frame with
 * empty panels and a sign-in dialog over it — `readOverview()` is not called at all until the session
 * exists: no query, no numbers in the HTML, nothing to read out of the page source.
 */
export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

async function sessionOk(): Promise<boolean> {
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

export default async function DashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  // Both controls are validated: `?tab=bogus&window=bogus` renders now/24h instead of throwing.
  const window = parseWindow(typeof params.window === "string" ? params.window : null);
  const active = parseTab(params.tab);
  const activeLabel = TABS.find((tab) => tab.id === active)?.label ?? active;

  const signedIn = await sessionOk();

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

      <TabBar active={active} window={window} />

      {active === "now" ? (
        signedIn ? (
          <NowTab window={window} />
        ) : (
          <NowSignedOut />
        )
      ) : (
        <TabPlaceholder tab={active} />
      )}
    </main>
  );
}

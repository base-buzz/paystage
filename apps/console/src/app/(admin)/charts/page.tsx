import type { Metadata } from "next";
import Link from "next/link";
import { headers, cookies } from "next/headers";

import "../../landing.css";
import { SignInModal } from "@/components/admin/SignInModal";
import { TabBar } from "@/components/admin/TabBar";
import { ChartsSignedOut, ChartsTab } from "@/components/admin/tabs/ChartsTab";
import { resolveDashboardWindow, OVERVIEW_WINDOWS, type OverviewWindow } from "@/lib/admin-overview";
import {
  moneyCharts,
  trafficCharts,
  machineCharts,
  queueCharts,
  researchCharts,
  marketCharts,
  nowCharts,
  spendCharts,
  propertiesCharts,
  competitorsCharts,
  type TabCharts,
} from "@/lib/admin-charts";
import {
  adminFixtureMode,
  fixtureAdminDaily,
  fixtureCompetitors,
  fixtureMachine,
  fixtureMarket,
  fixtureMoney,
  fixtureOverview,
  fixturePropertyPerformance,
  fixtureQueue,
  fixtureResearch,
  fixtureSpend,
  fixtureTraffic,
} from "@/lib/admin-fixtures";
import { readAdminDaily } from "@/lib/admin-daily";
import { readCompetitors } from "@/lib/competitors-read";
import { readMachine } from "@/lib/admin-machine";
import { readMarket } from "@/lib/admin-market";
import { readMoney } from "@/lib/admin-money";
import { readOverview } from "@/lib/admin-overview";
import { readPropertyPerformance } from "@/lib/property-performance";
import { readQueue } from "@/lib/admin-queue";
import { readResearch } from "@/lib/admin-research";
import { readSpend } from "@/lib/admin-spend";
import { readTraffic } from "@/lib/admin-traffic";
import { authorizeSiftRequest } from "@/lib/sift-auth";
import { TABS, parseTab, type TabId } from "@/lib/tabs";

/**
 * `/charts` — the same ten tabs as the dashboard, with a scorecard strip and a chart grid.
 *
 * **The same readers, not a second measurement.** Each tab calls the reader its dashboard tab calls and
 * passes the result to `lib/admin-charts.ts`; the chart's headline value is the card's own number. Only the
 * active tab is read, and signed out no reader (and no figure) is touched.
 */

export const metadata: Metadata = {
  title: "Charts",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

async function sessionOk(): Promise<boolean> {
  if (adminFixtureMode()) return true;
  const h = await headers();
  const jar = await cookies();
  const auth = await authorizeSiftRequest(
    new Request("https://admin.local/", { headers: { cookie: jar.toString(), host: h.get("host") ?? "" } }),
  );
  return auth.ok;
}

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

/** Call exactly the active tab's reader, then derive its charts from that same result. */
async function readTabCharts(tab: TabId, window: OverviewWindow): Promise<TabCharts> {
  if (adminFixtureMode()) {
    switch (tab) {
      case "now":
        return nowCharts(fixtureOverview());
      case "traffic":
        return trafficCharts(fixtureTraffic(window));
      case "machine":
        return machineCharts(fixtureMachine());
      case "queue":
        return queueCharts(fixtureQueue(window), fixtureAdminDaily(window));
      case "research":
        return researchCharts(fixtureResearch(window));
      case "market":
        return marketCharts(fixtureMarket());
      case "money":
        return moneyCharts(fixtureMoney(window));
      case "spend":
        return spendCharts(fixtureSpend());
      case "properties":
        return propertiesCharts(fixturePropertyPerformance(), fixtureAdminDaily(window));
      case "competitors":
        return competitorsCharts(fixtureCompetitors());
    }
  }
  switch (tab) {
    case "now":
      return nowCharts(await readOverview(window));
    case "traffic":
      return trafficCharts(await readTraffic(window));
    case "machine":
      return machineCharts(await readMachine());
    case "queue":
      return queueCharts(await readQueue(window), await readAdminDaily(window));
    case "research":
      return researchCharts(await readResearch(window));
    case "market":
      return marketCharts(await readMarket());
    case "money":
      return moneyCharts(await readMoney(window));
    case "spend":
      return spendCharts(await readSpend());
    case "properties":
      return propertiesCharts(await readPropertyPerformance(), await readAdminDaily(window));
    case "competitors":
      return competitorsCharts(await readCompetitors(new Date()));
  }
}

export default async function ChartsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const active = parseTab(params.tab);
  const window = resolveDashboardWindow(active, params.window);
  const activeLabel = TABS.find((tab) => tab.id === active)?.label ?? active;
  const signedIn = await sessionOk();

  return (
    <main>
      <div style={{ marginBottom: "var(--admin-gap-4)" }}>
        <h1 className="admin-title">
          Charts <span className="admin-title-note">{activeLabel}</span>
        </h1>
        <p className="admin-lead">
          The same ten tabs as the dashboard, as scorecards and charts. <Link href="/dashboard">Open the dashboard</Link>.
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

      {signedIn ? (
        <ChartsTab charts={await readTabCharts(active, window)} />
      ) : (
        <>
          <ChartsSignedOut label={activeLabel} />
          <SignInModal />
        </>
      )}
    </main>
  );
}

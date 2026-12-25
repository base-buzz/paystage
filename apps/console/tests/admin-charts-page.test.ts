import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const readers = vi.hoisted(() => ({
  readQueueOpenCount: vi.fn(async () => 12),
  readQueue: vi.fn(),
  readMachine: vi.fn(),
  readResearch: vi.fn(),
  readMarket: vi.fn(),
  readMoney: vi.fn(),
  readTraffic: vi.fn(),
  readSpend: vi.fn(),
  readCompetitors: vi.fn(),
  readOverview: vi.fn(),
  readPropertyPerformance: vi.fn(),
  authorize: vi.fn(async () => ({ ok: false })),
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (key: string) => (key === "host" ? "admin.paystage.xyz" : null) }),
  cookies: async () => ({ toString: () => "" }),
}));

vi.mock("@/lib/sift-auth", () => ({ authorizeSiftRequest: readers.authorize }));
vi.mock("@/lib/admin-queue", () => ({
  readQueueOpenCount: readers.readQueueOpenCount,
  readQueue: readers.readQueue,
  loopFailureSentence: () => "loop API not configured",
}));
vi.mock("@/lib/admin-machine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-machine")>();
  return { ...actual, readMachine: readers.readMachine };
});
vi.mock("@/lib/admin-research", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-research")>();
  return { ...actual, readResearch: readers.readResearch };
});
vi.mock("@/lib/admin-market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-market")>();
  return { ...actual, readMarket: readers.readMarket };
});
vi.mock("@/lib/admin-money", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-money")>();
  return { ...actual, readMoney: readers.readMoney };
});
vi.mock("@/lib/admin-traffic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-traffic")>();
  return { ...actual, readTraffic: readers.readTraffic };
});
vi.mock("@/lib/admin-spend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-spend")>();
  return { ...actual, readSpend: readers.readSpend };
});
vi.mock("@/lib/competitors-read", () => ({ readCompetitors: readers.readCompetitors }));
vi.mock("@/lib/admin-overview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-overview")>();
  return { ...actual, readOverview: readers.readOverview };
});
vi.mock("@/lib/property-performance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/property-performance")>();
  return { ...actual, readPropertyPerformance: readers.readPropertyPerformance };
});

import ChartsPage from "@/app/(admin)/charts/page";
import { TABS } from "@/lib/tabs";
import { resolveDashboardWindow } from "@/lib/admin-overview";

function resetReaders(): void {
  for (const reader of Object.values(readers)) reader.mockClear();
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("signed out, no chart or tab reader runs", () => {
  it("does not call any reader for any of the ten tabs and renders no figure", async () => {
    vi.stubEnv("ADMIN_FIXTURES", "");
    for (const tab of TABS.map((entry) => entry.id)) {
      resetReaders();
      const markup = renderToStaticMarkup(
        await ChartsPage({ searchParams: Promise.resolve({ tab, window: "7d" }) }),
      );
      for (const [name, reader] of Object.entries(readers)) {
        if (name === "authorize") continue;
        expect(reader, `${name} ran signed out on ?tab=${tab}`).not.toHaveBeenCalled();
      }
      expect(markup, `?tab=${tab}`).not.toContain("data-figure");
      expect(markup, `?tab=${tab}`).not.toContain("data-scorecard=");
      expect(markup, `?tab=${tab}`).not.toContain("data-chart=");
      expect(markup).toContain("Sign in to load the scorecards and charts.");
    }
  });
});

describe("signed in fixture mode, every tab renders from fixtures", () => {
  it("renders all ten tabs from fixtures, and ?tab=money&window=7d shows Money's scorecards and per-day series", async () => {
    vi.stubEnv("ADMIN_FIXTURES", "1");
    for (const tab of TABS.map((entry) => entry.id)) {
      const markup = renderToStaticMarkup(
        await ChartsPage({ searchParams: Promise.resolve({ tab, window: "7d" }) }),
      );
      expect(markup, tab).toContain(`data-scorecards="${tab}"`);
      expect(markup, tab).toContain("data-chart=");
      expect(markup, tab).toContain('aria-label="Dashboard tabs"');
      expect(markup, tab).toContain('aria-current="page"');
    }
    const money = renderToStaticMarkup(
      await ChartsPage({ searchParams: Promise.resolve({ tab: "money", window: "7d" }) }),
    );
    expect(money).toContain("Settled (window)");
    expect(money).toContain("USDC settled (window)");
    expect(money).toContain("Paid calls (window)");
    expect(money).toContain("Provenance split");
    expect(money).toContain("Settlements / day");
    expect(money).toContain("Paid calls / day by provenance");
    expect(money).toContain('data-chart="money-settlements-day"');
    expect(money).toContain('data-chart="money-paid-calls-day"');
    expect(money).toContain('data-chart-latest="5"');
    expect(money).toContain('data-chart-latest="312"');
    expect(money).toContain("data-chart-svg");
    expect(money).toContain("window 7d");
  });

  it("an empty source renders gaps with no zero line", async () => {
    vi.stubEnv("ADMIN_FIXTURES", "1");
    vi.stubEnv("ADMIN_FIXTURES_MISSING", "supabase,loop,npm,mint,backlog");
    const machine = renderToStaticMarkup(
      await ChartsPage({ searchParams: Promise.resolve({ tab: "machine", window: "7d" }) }),
    );
    expect(machine).toContain("no series yet — recording since");
    expect(machine).not.toContain("data-chart-svg");
    const money = renderToStaticMarkup(
      await ChartsPage({ searchParams: Promise.resolve({ tab: "money", window: "7d" }) }),
    );
    expect(money).toContain("no series yet — recording since");
    expect(money).not.toContain("data-chart-svg");
  });
});

describe("the page uses the existing tab shell and window contract", () => {
  it("imports the shared TABS/TabBar and every dashboard reader", () => {
    const page = readFileSync(new URL("../src/app/(admin)/charts/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("TabBar");
    expect(page).toContain("parseTab");
    expect(page).toContain("resolveDashboardWindow");
    for (const name of [
      "readOverview",
      "readTraffic",
      "readMachine",
      "readQueue",
      "readResearch",
      "readMarket",
      "readMoney",
      "readSpend",
      "readPropertyPerformance",
      "readCompetitors",
    ]) {
      expect(page, `${name} is not wired into /charts`).toContain(name);
    }
    expect(resolveDashboardWindow("money", "7d")).toBe("7d");
  });

  it("the admin host allows /charts and the nav links to it", () => {
    const middleware = readFileSync(new URL("../src/middleware.ts", import.meta.url), "utf8");
    expect(middleware).toContain('"/charts"');
    const nav = readFileSync(new URL("../src/components/admin/AdminNav.tsx", import.meta.url), "utf8");
    expect(nav).toContain('href: "/charts"');
  });
});

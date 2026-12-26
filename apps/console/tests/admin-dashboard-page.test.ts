import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * Signed out, the page must still not query — for every tab, including the one that would read the
 * queue badge. This test proves the *call sites*: each reader is a mock, and none of them may have
 * run. The rendered HTML is asserted separately to carry no `data-figure`.
 */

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
  prospectStats: vi.fn(),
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
vi.mock("@/lib/admin-machine", () => ({ readMachine: readers.readMachine }));
vi.mock("@/lib/admin-research", () => ({ readResearch: readers.readResearch, buildResearch: vi.fn() }));
vi.mock("@/lib/admin-market", () => ({
  readMarket: readers.readMarket,
  buildMarket: vi.fn(),
  sellerSourceLine: () => "",
}));
vi.mock("@/lib/admin-money", () => ({ readMoney: readers.readMoney, summariseMoney: vi.fn() }));
vi.mock("@/lib/admin-traffic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-traffic")>();
  return { ...actual, readTraffic: readers.readTraffic };
});
vi.mock("@/lib/admin-spend", () => ({ readSpend: readers.readSpend, summariseSpend: vi.fn() }));
vi.mock("@/lib/competitors-read", () => ({ readCompetitors: readers.readCompetitors }));
vi.mock("@/lib/admin-overview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin-overview")>();
  return { ...actual, readOverview: readers.readOverview };
});
vi.mock("@/lib/prospects-query", () => ({ prospectStats: readers.prospectStats }));

import DashboardPage from "@/app/(admin)/dashboard/page";
import { resolveDashboardWindow } from "@/lib/admin-overview";

async function render(tab: string): Promise<string> {
  return renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({ tab, window: "7d" }) }));
}

function resetReaders(): void {
  for (const reader of Object.values(readers)) reader.mockClear();
}

describe("signed out, no tab queries", () => {
  it("does not call any tab reader or the queue badge, for any of the ten tabs", async () => {
    for (const tab of ["now", "traffic", "queue", "machine", "research", "market", "money", "spend", "properties", "competitors"]) {
      resetReaders();
      const markup = await render(tab);
      for (const [name, reader] of Object.entries(readers)) {
        if (name === "authorize") continue;
        expect(reader, `${name} ran signed out on ?tab=${tab}`).not.toHaveBeenCalled();
      }
      expect(markup, `?tab=${tab}`).not.toContain("data-figure");
      expect(markup, `?tab=${tab}`).not.toContain("data-as-of");
    }
  });

  it("draws the frame and the sign-in dialog for a data tab", async () => {
    resetReaders();
    const markup = await render("queue");
    expect(markup).toContain('data-signed-out="queue"');
    expect(markup).toContain("Operator sign-in");
    expect(markup).toContain("Open items by state");
  });

  it("draws the now frame with the real KPI names, not generic slots", async () => {
    resetReaders();
    const markup = await render("now");
    expect(markup).toContain("Paid calls");
    expect(markup).toContain("USDC settled");
    expect(markup).toContain("Loop closures");
    expect(markup).toContain("Guard refusals");
    expect(markup).not.toMatch(/>KPI</);
  });
});

describe("Traffic and Money default to the founder's 7d window", () => {
  it("uses 7d only when the URL does not carry a window, and validates a supplied one", () => {
    expect(resolveDashboardWindow("traffic", undefined)).toBe("7d");
    expect(resolveDashboardWindow("money", null)).toBe("7d");
    expect(resolveDashboardWindow("now", undefined)).toBe("24h");
    expect(resolveDashboardWindow("traffic", "30d")).toBe("30d");
    expect(resolveDashboardWindow("money", "bogus")).toBe("24h");
  });
});

describe("the queue badge is a real read, wired into the tab bar", () => {
  it("the shell counts open rows and passes the badge, signed in only", () => {
    const page = readFileSync(new URL("../src/app/(admin)/dashboard/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("readQueueOpenCount");
    expect(page).toContain("badges");
    // The read sits behind the session check, which is what keeps a signed-out request query-free.
    expect(page.indexOf("if (signedIn)")).toBeLessThan(page.indexOf("readQueueOpenCount()"));
  });
});

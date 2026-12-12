import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// `admin-overview` reaches `server-only` through the Supabase helper; `parseWindow` is a pure function.
vi.mock("server-only", () => ({}));

import { TabBar } from "@/components/admin/TabBar";
import { TabPlaceholder } from "@/components/admin/TabPlaceholder";
import { parseWindow } from "@/lib/admin-overview";
import { DEFAULT_TAB, TABS, TAB_IDS, parseTab, tabHref } from "@/lib/tabs";

/**
 * The tab shell's contract: the id is a stable string in the URL, garbage falls back to the default, and
 * each unbuilt tab says so instead of drawing an empty chart.
 */

describe("the six tab ids are stable strings", () => {
  it("names the six tabs in plan order, never as indices", () => {
    expect(TAB_IDS).toEqual(["now", "machine", "queue", "research", "market", "money"]);
    expect(TABS.map((tab) => tab.id)).toEqual([...TAB_IDS]);
    expect(new Set(TAB_IDS).size).toBe(6);
    for (const tab of TABS) {
      expect(typeof tab.id).toBe("string");
      expect(tab.href).toBe(`?tab=${tab.id}`);
    }
  });

  it("carries a badge key only where a tab has news", () => {
    const withBadge = TABS.filter((tab) => tab.badgeKey !== undefined);
    expect(withBadge.map((tab) => [tab.id, tab.badgeKey])).toEqual([["queue", "queue_open"]]);
  });
});

describe("param validation treats garbage as the default", () => {
  it("defaults the tab for missing, unknown, wrong-case and array values", () => {
    expect(DEFAULT_TAB).toBe("now");
    for (const raw of [null, undefined, "", "bogus", "NOW", "0", "3"]) {
      expect(parseTab(raw)).toBe("now");
    }
    expect(parseTab(["now"])).toBe("now");
    expect(parseTab(["bogus"])).toBe("now");
    expect(parseTab("market")).toBe("market");
    expect(parseTab("money")).toBe("money");
  });

  it("defaults both controls for the URL `?tab=bogus&window=bogus`", () => {
    const params = { tab: "bogus", window: "bogus" } as { tab?: string; window?: string };
    const window = parseWindow(typeof params.window === "string" ? params.window : null);
    expect([parseTab(params.tab), window]).toEqual(["now", "24h"]);
  });
});

describe("the tab bar is links, not client state", () => {
  const markup = renderToStaticMarkup(
    createElement(TabBar, { active: "machine", window: "7d", badges: { queue_open: 20 } }),
  );

  it("renders six anchors, each preserving the window", () => {
    expect(markup.match(/<a /g)).toHaveLength(6);
    expect(markup).toContain('href="?tab=now&amp;window=7d"');
    expect(markup).toContain('href="?tab=machine&amp;window=7d"');
    expect(markup).toContain('href="?tab=money&amp;window=7d"');
  });

  it("marks exactly the active tab with aria-current=page", () => {
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(markup).toMatch(/data-tab="machine"[^>]*aria-current="page"/);
    expect(markup).not.toMatch(/data-tab="queue"[^>]*aria-current="page"/);
  });

  it("shows the badge when given one, and nothing when not", () => {
    expect(markup).toContain('data-tab-badge="20"');
    expect(markup.match(/data-tab-badge=/g)).toHaveLength(1);
  });

  it("builds a shareable href with the window", () => {
    expect(tabHref(TABS[2], "30d")).toBe("?tab=queue&window=30d");
  });
});

describe("unbuilt tabs say so explicitly", () => {
  const cases = [
    ["machine", "lane utilisation (trend)", "jam hours · merge p50 · bounce rate", "sessions, by last activity"],
    ["queue", "backlog by state (trend)", "open age p50 · stale · closed/24h", "open rows, sortable by blocked-by"],
    ["research", "research→row conversion (rate)", "queue depth by lever · findings/week", "subjects with their rows"],
    ["market", "prospect funnel (funnel)", "verdict mix · evidence freshness", "prospects, by ease×payoff"],
    ["money", "calls & refusals (trend)", "latency p50 · payer concentration · client mix", "recent refusals with reason codes"],
  ] as const;

  const html = (text: string) => text.replace(/&/g, "&amp;");

  for (const [tab, hero, tiles, table] of cases) {
    it(`${tab} quotes the plan and is not an empty chart`, () => {
      const markup = renderToStaticMarkup(createElement(TabPlaceholder, { tab }));
      expect(markup).toContain(`data-tab-placeholder="${tab}"`);
      expect(markup).toContain(html(hero));
      expect(markup).toContain(html(tiles));
      expect(markup).toContain(html(table));
      expect(markup.toLowerCase()).toContain("not built yet");
      expect(markup).not.toContain("<svg");
      expect(markup).not.toContain("No rows");
    });
  }
});

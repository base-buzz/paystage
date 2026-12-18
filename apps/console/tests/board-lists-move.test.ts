import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import nextConfig from "../next.config";
import boardSite from "@/lib/board-site.json";

/**
 * #1157: the deny-list page belongs on paystage.xyz, the board keeps one job.
 *
 * The board host fell through the middleware to PayStage's `/lists` route and answered 200 with a 225 KB PageStage page.
 * These assertions keep the old URL a permanent redirect, keep the board's inventory/nav/sitemap free of it, and keep the
 * destination page pointing back to the board.
 */
describe("deny lists moved off the board host (#1157)", () => {
  it("permanently redirects 402board.com/lists to https://paystage.xyz/lists", async () => {
    const redirects = await nextConfig.redirects!();
    const rule = redirects.find((entry) => entry.source === "/lists");
    expect(rule).toMatchObject({
      destination: "https://paystage.xyz/lists",
      statusCode: 301,
      has: [{ type: "host", value: "402board.com" }],
    });
  });

  it("does not advertise /lists in the board's page inventory, nav or sitemap source", () => {
    expect(boardSite.pages.map((page) => page.path)).not.toContain("/lists");
    expect(boardSite.pages.filter((page) => page.navLabel).map((page) => page.navLabel?.toLowerCase())).not.toContain("lists");
    const sitemap = readFileSync(join(import.meta.dirname, "../src/app/board-site/sitemap.xml/route.ts"), "utf8");
    expect(sitemap).toContain("BOARD_PAGES");
    expect(sitemap).not.toMatch(/["']\/lists["']/);
  });

  it("the destination page links back to the board", () => {
    const page = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
    expect(page).toMatch(/href="https:\/\/402board\.com\/?"/);
  });
});

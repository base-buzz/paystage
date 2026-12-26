import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/mint" }));
// The header's controls are not this check's subject; the nav is.
vi.mock("@/components/WalletChip", () => ({ WalletChip: () => null }));
vi.mock("@/components/CreateKeyButton", () => ({
  CreateKeyButton: ({ property }: { property: string }) => createElement("span", { "data-create-key": property }),
}));

import { SiteHeader } from "@/components/SiteHeader";
import {
  SITE_NAV,
  SITE_HOSTS,
  crossHostNavLinks,
  navPropertyForHost,
  type SiteNav,
} from "@/lib/site-nav";

const CONSOLE = join(import.meta.dirname, "..");
const MIDDLEWARE = join(CONSOLE, "src", "middleware.ts");

/** Every host the middleware names, so the check reads the real host map rather than a copy of it. */
function middlewareHosts(): string[] {
  const source = readFileSync(MIDDLEWARE, "utf8");
  return [...new Set([...source.matchAll(/"([a-z0-9]+(?:[.-][a-z0-9]+)*\.(?:xyz|com|fun|dev))"/g)].map((m) => m[1]))];
}

describe("#1259 mint402's nav names its own surfaces and no nav link leaves the host", () => {
  it("gives mint402 five same-host links — how to mint, what it costs, the minted list, the console, the dashboard — and one PayStage attribution", () => {
    const nav = SITE_NAV.mint402;
    expect(nav.brand).toBe("mint402");
    expect(nav.home).toBe("/mint");
    // #1633 adds the account dashboard; it is the same Next app, so the link stays same-host.
    expect(nav.links.map((l) => l.label)).toEqual(["How to mint", "What it costs", "Minted list", "Console", "Dashboard"]);
    expect(nav.links.map((l) => l.href)).toEqual(["/mint", "/mint#price", "/operators", "/console", "/developers/dashboard"]);
    expect(nav.attribution).toEqual({ label: "PayStage", href: "https://paystage.xyz" });
  });

  it("fails the old mint402 nav — 7 of 7 links cross-host — so the check has been seen to fail", () => {
    // The nav that shipped before #1259, as measured on 2026-12-14: the seven PayStage links rewritten to
    // https://paystage.xyz… on the mint host (not one pointed at mint402's own funnel).
    const measured = ["/#how", "/#why", "/#agents", "/lists", "/glossary", "/console", "/verify"];
    const oldMintNav: SiteNav = {
      brand: "mint402",
      home: "/",
      links: measured.map((href) => ({ label: href, href: `https://paystage.xyz${href}` })),
      attribution: null,
    };
    const problems = crossHostNavLinks("mint402.xyz", oldMintNav);
    expect(problems).toHaveLength(7);
    for (const problem of problems) expect(problem.href.startsWith("https://paystage.xyz")).toBe(true);
  });

  it("accepts the attribution link and nothing else that leaves the host", () => {
    expect(crossHostNavLinks("mint402.xyz", SITE_NAV.mint402)).toEqual([]);
    expect(crossHostNavLinks("paystage.xyz", SITE_NAV.paystage)).toEqual([]);
    // An absolute href added to a primary nav is caught unless it is the attribution.
    const withLeak: SiteNav = {
      ...SITE_NAV.mint402,
      links: [...SITE_NAV.mint402.links, { label: "Docs", href: "https://paystage.xyz/docs" }],
    };
    expect(crossHostNavLinks("mint402.xyz", withLeak)).toEqual([{ label: "Docs", href: "https://paystage.xyz/docs" }]);
  });

  it("checks every host in the middleware host map: each either has no nav or a same-host one", () => {
    const hosts = middlewareHosts();
    expect(hosts).toContain("mint402.xyz");
    expect(hosts).toContain("paystage.xyz");
    expect(hosts).toContain("402board.com");
    expect(hosts).toContain("the402pump.fun");
    for (const host of hosts) {
      const property = navPropertyForHost(host);
      if (property === null) continue;
      expect({ host, problems: crossHostNavLinks(host, SITE_NAV[property]) }).toEqual({ host, problems: [] });
      const absolute = SITE_NAV[property].links.filter((l) => /^https?:\/\//i.test(l.href));
      expect(absolute).toEqual([]);
    }
  });

  it("opts in explicitly: a host not named in SITE_HOSTS serves no shared nav", () => {
    expect(SITE_HOSTS["mint402.xyz"]).toBe("mint402");
    expect(SITE_HOSTS["paystage.xyz"]).toBe("paystage");
    expect(navPropertyForHost("mint402.xyz")).toBe("mint402");
    expect(navPropertyForHost("www.mint402.xyz")).toBe("mint402");
    expect(navPropertyForHost("paystage.xyz")).toBe("paystage");
    expect(navPropertyForHost("402board.com")).toBeNull();
    expect(navPropertyForHost("the402pump.fun")).toBeNull();
    expect(navPropertyForHost("brand-new-property.xyz")).toBeNull();
    expect(navPropertyForHost("localhost:3000")).toBe("paystage");
  });
});

describe("#1259 the rendered mint402 header carries mint402's links, not PayStage's", () => {
  const render = (property: "paystage" | "mint402" | null) =>
    renderToStaticMarkup(createElement(SiteHeader, { property }));

  it("renders the four own links and the PayStage attribution, and none of PayStage's nav", () => {
    const html = render("mint402");
    for (const href of ["/mint", "/mint#price", "/operators", "/console"]) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).toContain('data-nav-attribution="true"');
    expect(html).toContain('href="https://paystage.xyz"');
    expect(html).toContain(">PayStage<");
    expect(html).not.toContain("paystage.xyz/#");
    expect(html).not.toContain("paystage.xyz/lists");
    expect(html).not.toContain("paystage.xyz/console");
    expect(html).not.toContain("paystage.xyz/verify");
    expect(html).not.toContain(">How it works<");
    expect(html).not.toContain(">Lists<");
  });

  it("renders no header for a host that has not opted in", () => {
    expect(render(null)).toBe("");
  });

  it("keeps the paystage nav for paystage", () => {
    const html = render("paystage");
    expect(html).toContain('href="/#how"');
    expect(html).toContain('href="/lists"');
    expect(html).toContain('href="/console"');
    expect(html).toContain('href="/status"');
    expect(html).not.toContain('data-nav-attribution="true"');
  });
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Both pages transitively import `server-only` and the metrics reader. The reader is mocked; no socket is opened.
vi.mock("server-only", () => ({}));

const METRICS = vi.hoisted(() => ({
  configured: true,
  provenanceCounts24h: {
    "unknown-agent": 2,
    "operator-agent": 1,
    "our-probe": 3,
    "dev-loadgen": 0,
  },
  uniquePayers24h: 0,
  issuesOpen: 0,
  uptimePct: 99.98,
  flags: [],
  volume: [],
  events: [],
  incidents: [],
  generatedAt: "2026-12-14T00:00:00.000Z",
}));

vi.mock("@/lib/metrics", () => ({
  getMetrics: vi.fn(async () => METRICS),
}));

import ConsolePage from "@/app/console/page";
import StatusPage, { metadata as statusMetadata } from "@/app/status/page";
import { middleware } from "@/middleware";
import { SIWE_SESSION_COOKIE, seal } from "@/lib/siwe/session";

/**
 * #1088 — one page was serving four audiences.
 *
 * These tests pin the split rather than the styling:
 *   1. `/console` has exactly one primary call to action, and it is in the above-fold section;
 *   2. `/console` imports no trust, ops or wallet component — every component on it serves the try-it job;
 *   3. `/status` exists, renders the trust content and the 404-row explanation, and answers 200 without a session;
 *   4. Status is in the global nav;
 *   5. the ops components are imported by the admin ops page and no other page;
 *   6. no page renders its own site header;
 *   7. `/ops` is a 404 on the public host and a gated admin-host page.
 */

const APP = join(import.meta.dirname, "..", "src", "app");
const COMPONENTS = join(import.meta.dirname, "..", "src", "components");
const LIB = join(import.meta.dirname, "..", "src", "lib");

const OPERATOR = "0x1111111111111111111111111111111111111111";
const SECRET = "console-surfaces-test-secret";

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function pages(): string[] {
  return walk(APP).filter((file) => file.endsWith("/page.tsx"));
}

function request(path: string, host = "paystage.xyz", cookie?: string): NextRequest {
  const headers: Record<string, string> = { host };
  if (cookie) headers.cookie = `${SIWE_SESSION_COOKIE}=${cookie}`;
  return new NextRequest(`https://${host}${path}`, { headers });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/console is the try-it surface", () => {
  it("has exactly one primary call to action, and it is above the fold marker", () => {
    const html = renderToStaticMarkup(createElement(ConsolePage));

    const ctas = html.match(/data-cta="try-it"/g) ?? [];
    expect(ctas).toHaveLength(1);

    const cta = html.indexOf('data-cta="try-it"');
    const below = html.indexOf('data-fold="below"');
    expect(cta).toBeGreaterThan(-1);
    expect(below).toBeGreaterThan(cta);
  });

  it("imports only the two try-it components, not the trust, ops or wallet ones", () => {
    const source = readFileSync(join(APP, "console", "page.tsx"), "utf8");
    expect(source).toContain("@/components/TryItConsole");
    expect(source).toContain("@/components/McpConfigCopy");

    for (const component of [
      "StatusStrip",
      "IssueFlags",
      "IncidentFeed",
      "ConfidenceChecklist",
      "EventFeed",
      "VolumeChart",
      "ProgressStrip",
      "SyntheticWallets",
      "SiweStub",
      "SyncPrefs",
    ]) {
      expect(source, `${component} is not part of the try-it job`).not.toContain(component);
    }
  });
});

describe("/status is the public trust page", () => {
  it("renders the trust content and says what a 404 row in the feed means", async () => {
    const html = renderToStaticMarkup(await StatusPage());

    expect(html).toContain("Status");
    expect(html).toContain("Uptime");
    expect(html).toContain("Issue flags");
    expect(html).toContain("Incidents");
    expect(html).toContain("What the event feed measures");
    expect(html).toContain("data-feed-404-note");
    expect(html).toMatch(/404 row is kept, not filtered/i);
    expect(html).toContain("unknown-agent");
    expect(html).not.toContain("Call volume"); // the flight deck is not public
  });

  it("answers 200 without a session, and is linked from the global nav", async () => {
    const res = await middleware(request("/status"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");

    // #1259: the nav links live in the per-property config; SiteHeader renders them for the opted-in host.
    const nav = readFileSync(join(COMPONENTS, "SiteHeader.tsx"), "utf8");
    const navConfig = readFileSync(join(LIB, "site-nav.ts"), "utf8");
    expect(nav).toContain("SITE_NAV");
    expect(navConfig).toContain('href: "/status"');
    expect(statusMetadata.title).toBe("Status");
  });
});

describe("ops and wallet components live where they belong", () => {
  it("imports the flight-deck components on the admin ops page and no other page", () => {
    const opsPage = join("(admin)", "ops", "page.tsx");
    const all = pages();

    for (const component of ["VolumeChart", "ProgressStrip", "SyntheticWallets"]) {
      const importPath = `@/components/${component}`;
      for (const file of all) {
        const source = readFileSync(file, "utf8");
        const relative = file.slice(APP.length + 1).replaceAll("\\", "/");
        if (relative === opsPage.replaceAll("\\", "/")) {
          expect(source, `${relative} must import ${component}`).toContain(importPath);
        } else {
          expect(source, `${relative} must not import ${component}`).not.toContain(importPath);
        }
      }
    }
  });

  it("puts the wallet and device panels on /wallet, not /console", () => {
    const wallet = readFileSync(join(APP, "wallet", "page.tsx"), "utf8");
    const consolePage = readFileSync(join(APP, "console", "page.tsx"), "utf8");

    expect(wallet).toContain("@/components/SiweStub");
    expect(wallet).toContain("@/components/SyncPrefs");
    expect(consolePage).not.toContain("SiweStub");
    expect(consolePage).not.toContain("SyncPrefs");
  });

  it("has no page rendering its own site header", () => {
    const offenders = pages().filter((file) =>
      readFileSync(file, "utf8").includes('className="site-header"'),
    );
    expect(offenders).toEqual([]);
  });
});

describe("/ops is the admin host's page and nowhere else", () => {
  it("404s on the public host before any session gate", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    for (const host of ["paystage.xyz", "www.paystage.xyz"]) {
      const res = await middleware(request("/ops", host));
      expect(res.status, host).toBe(404);
    }
  });

  it("refuses an unauthenticated admin request and lets an allowlisted session through", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const refused = await middleware(request("/ops", "admin.paystage.xyz"));
    expect(refused.status).toBe(401);
    expect(await refused.text()).toContain("Sift is private");

    const token = await seal(OPERATOR, 3600);
    const allowed = await middleware(request("/ops", "admin.paystage.xyz", token));
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("the global header is the only site header", () => {
  it("carries the public surfaces in its nav", () => {
    const source = readFileSync(join(COMPONENTS, "SiteHeader.tsx"), "utf8");
    const navConfig = readFileSync(join(LIB, "site-nav.ts"), "utf8");
    expect(navConfig).toContain('href: "/console"');
    expect(navConfig).toContain('href: "/status"');
    expect(source).toContain('href="/wallet"');
  });
});

describe("/mcp on the PayStage hosts is the endpoint, not an HTML page (#1857)", () => {
  it("permanently redirects paystage.xyz/mcp to the API endpoint", async () => {
    for (const host of ["paystage.xyz", "www.paystage.xyz"]) {
      const res = await middleware(request("/mcp", host));
      expect(res.status, host).toBe(308);
      expect(res.headers.get("location"), host).toBe("https://api.paystage.xyz/mcp");
    }
  });

  it("keeps the board's own /mcp page on 402board.com", async () => {
    const res = await middleware(request("/mcp", "402board.com"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("serves the manifest page at its own address", async () => {
    const res = await middleware(request("/mcp-manifest", "paystage.xyz"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isDevSurfacePath } from "@/lib/dev-surface";
import { seal, SIWE_SESSION_COOKIE } from "@/lib/siwe/session";
import { middleware } from "@/middleware";

/**
 * #682: the dev surface is private, and a new dev page is private without a list edit.
 *
 * The failures pinned here are the ones that matter:
 *   1. every dev page and every console internal data route refuses an unauthenticated request
 *      with a 401 before it renders, and carries `noindex`;
 *   2. the same request with a live allowlisted session is let through;
 *   3. a route-tree walk proves the *prefix rule* covers every dev route that exists, and a
 *      synthesised page under each prefix is covered without touching a constant;
 *   4. the gate carries no address or secret literal; only the environment names are named.
 */

const OPERATOR = "0x1111111111111111111111111111111111111111";
const STRANGER = "0x2222222222222222222222222222222222222222";
const SECRET = "dev-surface-test-signing-secret";
const HERE = dirname(fileURLToPath(import.meta.url));

/** Every path the plan names, including a nested page that does not exist yet. */
const GATED_PATHS = [
  "/backlog",
  "/backlog/new-row",
  "/manifest",
  "/manifest/new-seed",
  "/mocks",
  "/mocks/1-setup",
  "/mocks/2-works",
  "/mocks/3-adjust",
  "/mocks/4-stops",
  "/mocks/5-checks",
  "/mocks/6-fails",
  "/mocks/index.json",
  "/lab/accrual",
  "/lab/accrual.json",
  "/lab/accrual/export",
  "/lab/mesh",
  "/lab/refusals",
  "/lab/refusals/export",
  "/lab/a-new-panel",
  "/console/an-internal",
  "/api/scenarios",
  "/api/auth-scan",
  "/api/prefs",
] as const;

/** Paths that are public roots inside the dev prefixes, with their reason in the plan. */
const PUBLIC_PATHS = ["/lab", "/console", "/api/metrics", "/api/seeds", "/api/build", "/"] as const;

/** Every public API surface, so a new `/api` route must be classified deliberately. */
const PUBLIC_API_PREFIXES = [
  "/api/siwe",
  "/api/seeds",
  "/api/build",
  "/api/metrics",
  "/api/pageview",
  "/api/charts",
  "/api/settled",
  "/api/index-transfers",
  "/api/try",
  "/api/hosted",
  /** #923: the mint funnel's inspect and mint endpoints are the public page's own backend. */
  "/api/mint",
  "/api/board",
  /** #1172: the marketplace listing submission — public by design, gated on a live 402, never on an account. */
  "/api/market",
  "/api/arena",
  "/api/sift",
  /** #774: the provider record the price index links from — public data, generated and committed. */
  "/api/provider-resources",
  /** #691: the committed weekly per-chain split, served beside the public /market/chain-split page. */
  "/api/market/chain-split",
  /** #1178: the committed append-only shape curve, served for the board sparklines. */
  "/api/market/shape",
  /** #669: the public served record — a dated snapshot row with its snapshot_id, alongside /history. */
  "/api/history",
  /** #960: the seller-facing endpoint registry — a public write path and its public schema. */
  "/api/endpoints",
  /** #1171: developer program join, membership status and the caller's own app records. */
  "/api/developers",
  /** #1202: the public weekly reliability-vs-throughput series that /loop and the board read. */
  "/api/loop-series",
  /** #1268: the free liveness document behind the RFC 9727 catalogs' `status` links. */
  "/api/health",
  /** #1806: the social sign-in routes beside SIWE, and the signed-in probe for the session cookie they mint. */
  "/api/auth",
  /**
   * #1635: the per-property offers read and the click/conversion writer. Public in the routing sense only
   * — the route itself requires a key-holder (`Bearer psk_…`) or a SIWE member session and refuses the
   * rest, and a key sees its own property's offers alone. It is not under a dev prefix, so it is named
   * here deliberately rather than left to fail the route-tree test.
   */
  "/api/offers",
  /** #1099: the scheduled conversion producers' server-to-server endpoint; it authenticates PROPERTY_CONVERSION_TOKEN itself. */
  "/api/property-sync",
] as const;

function request(path: string, cookie?: string, host = "paystage.xyz"): NextRequest {
  const headers: Record<string, string> = { host };
  if (cookie) headers.cookie = `${SIWE_SESSION_COOKIE}=${cookie}`;
  return new NextRequest(`https://${host}${path}`, { headers });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Route paths under `src/app`, derived the way Next does: groups vanish, `[id]` becomes `:id`. */
function routeTree(): string[] {
  const app = join(HERE, "..", "src", "app");
  const paths: string[] = [];

  const walk = (dir: string, segments: string[]) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        // Route groups and parallel slots are not URL segments.
        if (/^\(.+\)$/.test(entry.name) || entry.name.startsWith("@")) {
          walk(full, segments);
        } else {
          walk(full, [...segments, entry.name]);
        }
        continue;
      }
      if (!/^(page|route)\.(tsx|ts)$/.test(entry.name)) continue;
      const url = segments
        .map((segment) => segment.replace(/^\[\.\.\.[^\]]+\]$/, "*").replace(/^\[([^\]]+)\]$/, ":$1"))
        .join("/");
      paths.push(`/${url}`);
    }
  };

  walk(app, []);
  return paths;
}

/** The independent statement of the rule: dev routes are the prefixes, not an enumerated route list. */
function expectedDev(path: string): boolean {
  for (const root of ["/backlog", "/manifest", "/mocks"]) {
    if (path === root || path.startsWith(`${root}/`)) return true;
  }
  for (const root of ["/lab", "/console"]) {
    if (path.startsWith(`${root}/`)) return true;
  }
  return ["/api/scenarios", "/api/auth-scan", "/api/prefs"].some(
    (route) => path === route || path.startsWith(`${route}/`),
  );
}

describe("the dev-surface path rule", () => {
  it("gates every dev route that exists in the route tree", () => {
    const routes = routeTree();
    expect(routes.length).toBeGreaterThan(40);
    const devRoutes = routes.filter(expectedDev);
    // A sanity floor: if the walk silently found nothing, the rest of the assertion is vacuous.
    expect(devRoutes).toEqual(
      expect.arrayContaining([
        "/backlog",
        "/manifest",
        "/mocks",
        "/mocks/1-setup",
        "/lab/accrual",
        "/lab/mesh",
        "/lab/refusals",
        "/api/scenarios",
        "/api/auth-scan",
        "/api/prefs",
      ]),
    );
    for (const route of devRoutes) {
      expect(isDevSurfacePath(route), `${route} is a dev route but is not gated`).toBe(true);
    }

    /**
     * The `/api` tree has no dev namespace, so every route must be either gated or named public
     * above. A new console data route therefore fails here until someone classifies it; it cannot
     * be added as an un-gated internal by forgetting a list.
     */
    for (const route of routes.filter((candidate) => candidate.startsWith("/api/"))) {
      const isPublic = PUBLIC_API_PREFIXES.some(
        (prefix) => route === prefix || route.startsWith(`${prefix}/`),
      );
      expect(isPublic || isDevSurfacePath(route), `${route} is neither gated nor named public`).toBe(true);
    }
  });

  it("leaves the public roots inside those prefixes alone", () => {
    for (const path of PUBLIC_PATHS) expect(isDevSurfacePath(path), path).toBe(false);
  });

  it("inherits the gate for a page that does not exist yet", () => {
    for (const path of [
      "/backlog/brand-new",
      "/manifest/brand-new",
      "/mocks/7-brand-new",
      "/lab/brand-new-panel",
      "/console/brand-new-internal",
    ]) {
      expect(isDevSurfacePath(path), path).toBe(true);
    }
  });

  it("does not gate lookalike prefixes", () => {
    expect(isDevSurfacePath("/backlogged")).toBe(false);
    expect(isDevSurfacePath("/labour")).toBe(false);
    expect(isDevSurfacePath("/consoleish")).toBe(false);
    expect(isDevSurfacePath("/manifests")).toBe(false);
  });
});

describe("the middleware refuses before the page or data route renders", () => {
  it.each(GATED_PATHS)("refuses an unauthenticated %s", async (path) => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const res = await middleware(request(path));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const body = await res.text();
    expect(body).toContain("This page is private.");
    expect(body).toContain("/signin");
    expect(body).not.toMatch(/<html|<body/i);
  });

  it.each(GATED_PATHS)("lets an allowlisted session through to %s", async (path) => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(OPERATOR, 3600);

    const res = await middleware(request(path, token));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("refuses a signed-in wallet that is not on the allowlist", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(STRANGER, 3600);

    const res = await middleware(request("/backlog", token));
    expect(res.status).toBe(401);
    expect(await res.text()).toContain("SIFT_OPERATOR_ADDRESSES");
  });

  it("fails closed when the allowlist is missing", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", "");

    const res = await middleware(request("/manifest"));
    expect(res.status).toBe(401);
    expect(await res.text()).toContain("SIFT_OPERATOR_ADDRESSES");
  });

  it("fails closed when the signing secret is missing", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(OPERATOR, 3600);
    vi.stubEnv("SIWE_SESSION_SECRET", "");

    const res = await middleware(request("/mocks", token));
    expect(res.status).toBe(401);
    expect(await res.text()).toContain("SIWE_SESSION_SECRET");
  });

  it("still lets the public console and lab roots through", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    for (const path of ["/console", "/lab"]) {
      const res = await middleware(request(path));
      expect(res.status, path).toBe(200);
      expect(res.headers.get("x-middleware-next"), path).toBe("1");
    }
  });
});

describe("the only configuration is a name", () => {
  /**
   * **The gate doc is private now (MOAT.md §2, 2026-12-12).** `docs/plan/` left the public tree wholesale, so a clean checkout has no
   * `docs/plan/dev-surface-gate.md` and this assertion threw ENOENT — a red that said nothing about the code, and it took the console deploy down with it.
   * The source checks below still run everywhere; the plan-text check runs where the private doc exists.
   */
  const gateDoc = join(HERE, "..", "..", "..", "docs", "plan", "dev-surface-gate.md");
  const hasGateDoc = existsSync(gateDoc);
  it("names the session variables without carrying an address or a secret (requires the private gate doc)", { skip: !hasGateDoc }, () => {
    const plan = readFileSync(gateDoc, "utf8");
    expect(plan).toContain("SIFT_OPERATOR_ADDRESSES");
    expect(plan).toContain("PAYSTAGE_SIWE_SESSION");

    // The gate reads these from the environment; a 40-hex operator address or a literal secret
    // in the source would be the thing this row forbids.
    for (const file of ["middleware.ts", "lib/dev-surface.ts", "lib/sift-auth.ts"]) {
      const source = readFileSync(join(HERE, "..", "src", file), "utf8");
      expect(source, file).not.toMatch(/0x[0-9a-fA-F]{40}/);
      expect(source, file).not.toMatch(/SIWE_SESSION_SECRET\s*=\s*["'][^"']+["']/);
      expect(source, file).not.toMatch(/SIFT_OPERATOR_ADDRESSES\s*=\s*["'][^"']+["']/);
    }
  });
});

/**
 * The dev-surface gate (#682).
 *
 * The operator's decision, 2026-12-02: the dev pages are not public now. This module is the
 * path rule; `middleware.ts` is the one place it is applied and `sift-auth.ts` is the session
 * check it reuses. There is no second login and no second allowlist.
 *
 * The important property is **default-deny by prefix**: `isDevSurfacePath` returns true for a
 * path because it lives under a dev prefix, not because someone remembered to add it to a
 * route list. A new page at `/backlog/anything`, `/lab/another-panel` or `/console/an-internal`
 * is private the moment it exists. A new console data route is the one deliberate list: the
 * `/api` tree has no dev namespace, so `CONSOLE_INTERNAL_ROUTES` names the routes the console
 * calls, and the route-tree test fails when a route there is not covered.
 *
 * Two roots inside the prefixes stay public on purpose:
 *   - `/lab` — the published probe-trend page, in `llms.txt` and the live-pages check;
 *   - `/console` — the public console and the existing SIWE sign-in surface the 401 sends an
 *     operator to. Its internals (`/console/*`) are gated.
 */

/** Pages that are entirely private, including their root. */
export const DEV_ROOTS = ["/backlog", "/manifest", "/mocks"] as const;

/**
 * Prefixes whose root is public but whose nested paths are private. `/lab` publishes the
 * probe trends; its panels are ours. `/console` is the sign-in surface; its internals are ours.
 */
export const DEV_NESTED_ROOTS = ["/lab", "/console"] as const;

/**
 * Console data routes, enumerated from `apps/console/src/app/api` by what the console page's
 * components fetch and by what they expose. This is intentionally small: `/api/metrics` is the
 * landing page's public feed, `/api/seeds` is the manifest's deliberately public read half, and
 * `/api/build` is the deploy stamp a release check reads. Those are named in
 * `docs/plan/dev-surface-gate.md` rather than gated by accident.
 */
export const CONSOLE_INTERNAL_ROUTES = [
  "/api/scenarios",
  "/api/auth-scan",
  "/api/prefs",
  /**
   * The admin read API behind `/sift/*` (2026-12-11): operator data, same session and allowlist as the pages. Listed here rather than gated
   * twice — `isDevSurfacePath` is the one rule the middleware applies, and a route that is gated by a second mechanism is a route that can
   * drift out of the first.
   */
  "/api/prospects",
  "/api/sellers",
  /**
   * The dashboard overview (2026-12-12): the single BFF payload behind the fire banner and the four cards. It reads
   * with the service key and the loop bearer token, so it is operator-only like the pages it feeds.
   */
  "/api/admin",
  /**
   * The conversion writer and windowed read (#1008). An operator write, gated here by the same session and allowlist
   * the route itself calls — listed rather than left to the route's own check, so the prefix rule and the guard test
   * see it too.
   */
  "/api/property",
] as const;

function normalise(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "");
  return pathname;
}

function under(pathname: string, root: string): boolean {
  return pathname === root || pathname.startsWith(`${root}/`);
}

/** True when a request path belongs to the private dev surface. Pure and cheap: middleware calls it per request. */
export function isDevSurfacePath(pathname: string): boolean {
  const path = normalise(pathname);
  if (DEV_ROOTS.some((root) => under(path, root))) return true;
  if (DEV_NESTED_ROOTS.some((root) => path.startsWith(`${root}/`))) return true;
  return CONSOLE_INTERNAL_ROUTES.some((route) => under(path, route));
}

/**
 * The 401 for a refused dev page. `x-robots-tag` is not the access control — the 401 is — but a
 * crawler that reaches the URL must not index the refusal either. `no-store` keeps a shared
 * cache from serving a 401 to the operator who has just signed in.
 */
export function devUnauthorized(auth: { message: string }): {
  status: 401;
  headers: Record<string, string>;
  body: string;
} {
  return {
    status: 401,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
    body: `This page is private.\n\n${auth.message}\n`,
  };
}

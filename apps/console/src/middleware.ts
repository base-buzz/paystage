import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { devUnauthorized, isDevSurfacePath, isMovedDevSurfacePath } from "@/lib/dev-surface";
import { wantsListsJson } from "@/lib/lists-negotiation";
import { authorizeSiftRequest, isSiftPath, siftUnauthorized } from "@/lib/sift-auth";

/**
 * `/.well-known/paystage.json` is the conventional discovery path for agents.
 * The App Router ignores dot-prefixed segments, so the manifest lives at
 * `/agent-manifest.json` and this rewrite gives it the well-known spelling too.
 */
const WELL_KNOWN_MANIFEST = "/.well-known/paystage.json";

/**
 * `/.well-known/x402` on the apex, for directory discovery.
 *
 * x402scan's register form checks the domain you type — and it checks `paystage.xyz`, not
 * `api.paystage.xyz`, where the document actually lives. Serving it only on the API host meant the
 * check answered "No discovery document found" while the document was one subdomain away.
 *
 * The rewrite targets a route handler so the list stays derived from one constant instead of a static
 * file that drifts.
 */
const WELL_KNOWN_X402 = "/.well-known/x402";

/**
 * `/.well-known/agent-registration.json` on the apex, the same document the API host publishes.
 *
 * A crawler that only looks at the apex found a 404 here while the file was one subdomain away. The
 * rewrite targets a route handler for the same reason as `x402`: one JSON shape, not a static copy.
 */
const WELL_KNOWN_AGENT_REGISTRATION = "/.well-known/agent-registration.json";

/**
 * `Accept: text/markdown` on `/` is the one landing-page change that reduces an agent's token cost.
 *
 * The HTML stays canonical; a caller that says it reads markdown gets the same facts from `/index.md`.
 * No content negotiation is attempted for other types — a browser sends `text/html`, so it never
 * reaches this branch, and a cache must key on `Accept` because the response body differs.
 */
const INDEX_MD = "/index.md";

/** The hosts that serve 402board (#562). Their routes are host-scoped rewrites in `next.config.ts`. */
const BOARD_HOSTS = new Set(["402board.com", "www.402board.com", "402board.xyz", "www.402board.xyz"]);

/**
 * The game's host. `/arena` is the402pump, and it lives here and nowhere else (decision, 2026-12-02): 402board.com is a
 * separate business, so a game reachable at `402board.com/arena` would put a ranked, for-fun surface inside the domain a
 * seller is pointed at when they want their numbers corrected. This guard is what makes that split true rather than
 * documented.
 */
const PUMP_HOSTS = new Set(["the402pump.fun", "www.the402pump.fun"]);

/** The seller funnel's host (#923). Its apex is rewritten to `/mint` in `next.config.ts`. */
const MINT_HOSTS = new Set(["mint402.xyz", "www.mint402.xyz"]);

/** Every host this Worker answers on except the game's own. A game path on one of these is a 404, not a page. */
const FOREIGN_HOSTS = new Set(["paystage.xyz", "www.paystage.xyz", ...BOARD_HOSTS, ...MINT_HOSTS]);

/**
 * Every known host on this Worker except the admin site (#1068). On these, the moved dev roots answer 404 — not 401 — so a
 * marketing, board, game or intel host never announces that an operator instrument exists there. Unknown hosts
 * (localhost, a workers.dev preview) fall through to the gate so the build stays checkable before DNS exists.
 */
const NON_ADMIN_HOSTS = new Set([
  "paystage.xyz",
  "www.paystage.xyz",
  "intel402.xyz",
  "sift402.com",
  "www.sift402.com",
  ...BOARD_HOSTS,
  ...PUMP_HOSTS,
  ...MINT_HOSTS,
]);

/** The pages the game owns. `/arena/tape` is under the same prefix, so one check covers the route and its feed. */
const ARENA_PREFIX = "/arena";

/**
 * The admin host is the operator dashboard (Sift pages, the sign-in surface and the ops flight deck), nothing else.
 *
 * `admin.paystage.xyz` is a custom domain on the same Worker, so without a rule it would mirror the whole public site on a second
 * name. Two behaviours, both deliberate: `/` goes to `/sift` (an operator opening the admin name wants the dashboard, not the market),
 * and every other path that is not Sift or the SIWE endpoints answers an empty 404, so the admin name cannot be used as a mirror.
 */
const ADMIN_HOST = "admin.paystage.xyz";
/**
 * Admin serves the operator surfaces, not the market: Sift, the SIWE endpoints, and every dev surface — which are already gated by
 * the same session and allowlist, so "the backlog on the admin name" needs no second gate, only this rule saying it is allowed there.
 */
/**
 * **The admin host serves the dashboard and its own door, and nothing from the public site.** `/console` and the dev surfaces are part of
 * `paystage.xyz` — reachable there, deliberately absent here. Sign-in is `/signin`, a page that exists only to run the SIWE handshake and
 * redirect into the dashboard, so the two hosts share a session cookie and not a navigation (operator, 2026-12-10).
 */
const ADMIN_ALLOWED_PREFIXES = ["/dashboard", "/charts", "/properties", "/documents", "/plan", "/prospects", "/products", "/sellers", "/costs", "/ops", "/improvements", "/distribution", "/admin/packages", "/api/siwe", "/api/auth", "/api/prospects", "/api/sellers", "/api/admin", "/signin", "/favicon.svg", "/favicon.ico", "/backlog", "/manifest", "/mocks"];

/**
 * Static files the admin shell itself needs (the logo, the install icons the root metadata names). They are
 * public files, so serving them on the admin name leaks nothing; without this the sidebar logo is a broken
 * image because the host rule below answers 404 for every path it does not list (#1068).
 */
const ADMIN_STATIC_ASSETS = new Set([
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png",
  "/og.png",
  "/wordmark.svg",
  "/mark-lockup.svg",
  "/mark-lockup-inverse.svg",
  "/avatar-512.png",
]);
function acceptsMarkdown(request: NextRequest): boolean {
  const accept = request.headers.get("accept") ?? "";
  return /\btext\/markdown\b/i.test(accept);
}

export async function middleware(request: NextRequest) {
  const host = (request.headers.get("host") || "").split(":")[0].toLowerCase();

  /**
   * The Sift dashboard is private on every host (#668). This is the middleware fallback from the dev-page gate
   * discussion: the session is the existing SIWE cookie, the allowlist is `SIFT_OPERATOR_ADDRESSES`, and a refused
   * request gets 401 before any page component or database read runs. Unknown hosts still reach the app routes so
   * the build can be checked on localhost, but they do not get past the gate either.
   */
  /**
   * The ops flight deck is an admin-host page and nothing else (#1088).
   *
   * It lives at `/ops` so the admin host can address it beside `/prospects` and `/costs`, but the route group alone would also answer on
   * paystage.xyz. This guard is the "nowhere else": the public site 404s the path before the session gate can turn it into a 401 that
   * advertises a private page. On the admin host the ordinary dashboard gate below still applies.
   */
  if (request.nextUrl.pathname === "/ops" && host !== ADMIN_HOST) {
    return new NextResponse(null, { status: 404 });
  }

  /**
   * The admin host, first — before the dev-surface gate and before any rewrite. It is first because it is a *host* rule: on this name the
   * only things that exist are the dashboard and its door, so `/backlog` must 404 rather than reach the dev gate and answer 401 (which
   * would be an invitation to a page this host does not serve). `/` is the dashboard.
   */
  if (host === ADMIN_HOST) {
    const path = request.nextUrl.pathname;
    // The old `sift` URLs are permanent redirects, not 404s: they were shared, and a link that used to work should keep working.
    if (path === "/sift" || path.startsWith("/sift/")) {
      return NextResponse.redirect(new URL(`/${path.slice("/sift/".length)}`, request.url), 308);
    }
    /**
     * **`/` is the dashboard, and it has to be rewritten rather than passed through (2026-12-12).** A route group cannot own a path, so
     * `(admin)/page.tsx` was dead code and the admin name was serving the public landing page at its root — a 200, which is why nothing looked
     * broken. The rewrite keeps the URL `/` and gives the dashboard a real route (`/dashboard`) to render.
     */
    if (path === "/") return NextResponse.rewrite(new URL("/dashboard", request.url));
    const allowed = ADMIN_ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
    if (!allowed && !ADMIN_STATIC_ASSETS.has(path)) return new NextResponse(null, { status: 404 });
  }

  /**
   * 402board's own `/sellers` list is public, while the Sift dashboard's `/sellers` is private (#1165).
   * The host-scoped rewrite in `next.config.ts` serves the board page on 402board.com; the Sift gate below
   * must not catch it first. Other hosts keep the private gate for the dashboard path.
   */
  if (BOARD_HOSTS.has(host) && request.nextUrl.pathname.replace(/\/+$/, "") === "/sellers") {
    return NextResponse.next();
  }

  /**
   * The dev pages are private (#682), on every host. This is the same session and the same
   * operator allowlist as Sift: one SIWE cookie, one `SIFT_OPERATOR_ADDRESSES`, one fail-closed
   * check. The branch sits before every rewrite and before any page or data route runs, so an
   * unauthenticated request gets a 401 body rather than a shell that fetches its data next.
   *
   * The gate is prefix-based (`lib/dev-surface.ts`): a new page under `/backlog`, `/manifest`,
   * `/mocks`, `/lab/<panel>` or `/console/<internal>` is private without editing a list.
   */
  /**
   * #1068: the moved dev roots are **404 on every known public/property host, authenticated or not**. A 401 would advertise that
   * `/backlog`, `/manifest` or `/mocks` exists on `paystage.xyz`; a 404 says the path is not there, which is the truth for that host.
   * The admin host is handled above and falls through to the gate; unknown hosts also fall through so the build stays checkable.
   */
  if (isMovedDevSurfacePath(request.nextUrl.pathname) && NON_ADMIN_HOSTS.has(host)) {
    return new NextResponse(null, {
      status: 404,
      headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" },
    });
  }

  if (isDevSurfacePath(request.nextUrl.pathname)) {
    const auth = await authorizeSiftRequest(request);
    if (!auth.ok) {
      const unauthorized = devUnauthorized(auth);
      return new NextResponse(unauthorized.body, {
        status: unauthorized.status,
        headers: unauthorized.headers,
      });
    }
  }

  /**
   * 402board's `/sellers` page shares its path with the private Sift sellers tab. The board host has its own
   * `beforeFiles` rewrite for that one path, so the Sift gate must not intercept it; `/prospects` and `/costs` stay
   * gated everywhere, and any `/sellers/*` subpath stays gated too. This is one exact path on one host, not a
   * host-wide bypass.
   */
  const boardPublicSellers =
    BOARD_HOSTS.has(host) && (request.nextUrl.pathname === "/sellers" || request.nextUrl.pathname === "/sellers/");
  if (isSiftPath(request.nextUrl.pathname) && !boardPublicSellers) {
    const auth = await authorizeSiftRequest(request);
    if (!auth.ok) {
      const unauthorized = siftUnauthorized(auth);
      if (host === ADMIN_HOST) {
        // This host's door is `/signin`; pointing at the console would be a link to the site the host deliberately does not serve.
        unauthorized.body = unauthorized.body.replace("/console", "/signin");
      }
      return new NextResponse(unauthorized.body, {
        status: unauthorized.status,
        headers: unauthorized.headers,
      });
    }
  }

  /**
   * Host scope first, because it is the one rule that must hold before any rewrite answers. The game is served on
   * `the402pump.fun`; the same path on PayStage or 402board is a 404 with no body that could be mistaken for the game.
   * Unknown hosts (localhost, the workers.dev preview, a fresh deploy URL) fall through so the build stays verifiable
   * before the DNS record exists.
   */
  const onGameHost = PUMP_HOSTS.has(host);

  /**
   * #651: the game's own host answers with its own documents, and `www` is not a second address for it.
   *
   * The apex is canonical — "the402pump" with a www prefix is a second name for one page, and two names means two canonical
   * answers. `www` gets a permanent redirect; `llms.txt` and `sitemap.xml` on the game host get the game's inventory rather
   * than PayStage's, which is what a host-blind Worker was serving before.
   */
  if (host === "www.mint402.xyz") {
    // One name for the funnel. The apex is canonical; the www name exists only to be redirected.
    const url = request.nextUrl.clone();
    url.host = "mint402.xyz";
    url.protocol = "https:";
    return NextResponse.redirect(url, 301);
  }
  if (host === "www.the402pump.fun") {
    const url = request.nextUrl.clone();
    url.host = "the402pump.fun";
    url.protocol = "https:";
    return NextResponse.redirect(url, 301);
  }
  if (onGameHost && request.nextUrl.pathname === "/llms.txt") {
    const url = request.nextUrl.clone();
    url.pathname = `/arena${request.nextUrl.pathname}`;
    return NextResponse.rewrite(url);
  }
  if (request.nextUrl.pathname.startsWith(ARENA_PREFIX) && !onGameHost && FOREIGN_HOSTS.has(host)) {
    return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  /**
   * `/mcp` on the PayStage hosts is the MCP endpoint, and the endpoint is on the API host (#1857).
   *
   * This path used to answer 200 HTML (the MCP manifest page), so a discovery client that found the endpoint
   * convention here was handed a page instead of JSON-RPC. The page moved to `/mcp-manifest`; this path now
   * permanently redirects to the real endpoint, preserving the method and body for a POST. It runs before the
   * `www` canonicalisation so `www.paystage.xyz/mcp` lands on the endpoint in one hop, not two. The board host
   * keeps its own `/mcp` page (`402board.com/mcp`), which is a published list, not an endpoint claim.
   */
  if (request.nextUrl.pathname === "/mcp" && (host === "paystage.xyz" || host === "www.paystage.xyz")) {
    return NextResponse.redirect("https://api.paystage.xyz/mcp", 308);
  }

  if (host === "www.paystage.xyz") {
    const url = request.nextUrl.clone();
    url.host = "paystage.xyz";
    url.protocol = "https:";
    return NextResponse.redirect(url, 308);
  }

  /**
   * `/lists` is both a page and an API (#1173): `Accept: application/json` (or `?format=json`) serves the same deny
   * lists as JSON from `/lists.json`, while a browser keeps the HTML page. The rewrite runs before the board-host
   * fallthrough because `402board.com/lists` is one of the two addresses the board advertises.
   */
  if (wantsListsJson({
    pathname: request.nextUrl.pathname,
    method: request.method,
    accept: request.headers.get("accept"),
    format: request.nextUrl.searchParams.get("format"),
  })) {
    const url = request.nextUrl.clone();
    url.pathname = "/lists.json";
    return NextResponse.rewrite(url);
  }
  if (request.nextUrl.pathname === "/lists" && (request.method === "GET" || request.method === "HEAD")) {
    const response = NextResponse.next();
    response.headers.set("Vary", "Accept");
    return response;
  }

  /**
   * 402board.com is a different property on the same Worker (#562).
   *
   * The markdown negotiation, `/.well-known/x402` and the PayStage agent manifest are PayStage's answers. Serving them
   * on 402board.com would hand an agent a document about the wrong product, so board hosts fall through untouched and
   * the host-scoped redirects/rewrites in `next.config.ts` decide the page.
   */
  if (BOARD_HOSTS.has(host)) return NextResponse.next();

  /**
   * mint402.xyz publishes its own `/.well-known/x402` (#1242). The generic rewrite below sends that path to the
   * PayStage discovery document, which would describe the wrong property; on mint402 it must answer with the 402
   * contract, schema ids and per-endpoint uptime.
   */
  if (MINT_HOSTS.has(host) && request.nextUrl.pathname === WELL_KNOWN_X402) {
    const url = request.nextUrl.clone();
    url.pathname = "/api/mint/contract";
    return NextResponse.rewrite(url);
  }

  if (request.nextUrl.pathname === "/.well-known/mint402.json") {
    const url = request.nextUrl.clone();
    url.pathname = "/api/mint/contract";
    return NextResponse.rewrite(url);
  }

  if (
    request.nextUrl.pathname === "/" &&
    (request.method === "GET" || request.method === "HEAD") &&
    acceptsMarkdown(request)
  ) {
    const url = request.nextUrl.clone();
    url.pathname = INDEX_MD;
    return NextResponse.rewrite(url);
  }

  if (request.nextUrl.pathname === WELL_KNOWN_X402) {
    const url = request.nextUrl.clone();
    url.pathname = "/x402/discovery";
    return NextResponse.rewrite(url);
  }

  if (request.nextUrl.pathname === WELL_KNOWN_MANIFEST) {
    const url = request.nextUrl.clone();
    url.pathname = "/agent-manifest.json";
    return NextResponse.rewrite(url);
  }

  if (request.nextUrl.pathname === WELL_KNOWN_AGENT_REGISTRATION) {
    const url = request.nextUrl.clone();
    url.pathname = "/agent-registration.json";
    return NextResponse.rewrite(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

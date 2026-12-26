import type { NextConfig } from "next";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 402board.com is served by this same Worker (#562).
 *
 * The site lives at `app/board-site` so it can import `readBoard()` and the probe snapshot directly — one Supabase read
 * path, not a second one that drifts from `/board`. These host-scoped rewrites give 402board.com the clean URLs the
 * site advertises (`/sellers`, `/seller/0x…`, `/method`, …); the paystage.xyz URLs never change.
 *
 * `beforeFiles` is deliberate: `robots.txt` and `favicon`-class files in `public/` would otherwise win at the
 * filesystem step, and 402board.com must serve its own machine files, not PayStage's.
 */
/**
 * intel402.xyz is served by this Worker too (#622), so the site stops being hand-published to a Pages project. `intel402.com` is NOT attached: the domain is
 * not in the Cloudflare account at all (checked 2026-12-01 — no zone, no DNS record, curl 000), so the canonical host is a decision that needs the operator, not
 * a rewrite. Nothing here redirects `.xyz` to `.com`, because a 301 into a domain that does not resolve is an outage with extra steps.
 */
const INTEL_HOST = "intel402.xyz";
const INTEL_PREFIX = "/intel402-static";

/** A rewrite that applies only when the request's Host is intel402.xyz. */
function intelRewrite(source: string, destination: string) {
  return { source, destination, has: [{ type: "host" as const, value: INTEL_HOST }] };
}

const BOARD_HOST = "402board.com";
const BOARD_PREFIX = "/board-site";

/**
 * the402pump.fun is served by this Worker, and it is the **only** host that serves the game (decision, 2026-12-02):
 * 402board.com is a separate business. The Arena lives at `/arena` so it can import `readBoard()` and the committed
 * probe snapshot directly — one settlement read path, not a second one that drifts — and the host-scoped rewrite below
 * gives the game's own root to it, since `https://the402pump.fun/` is the address people type.
 *
 * The host's apex has no DNS record yet (verified 2026-12-02: zone live, no A/AAAA), so nothing here resolves today.
 * That is a record to add, not a dependency of the build: an unknown host — localhost, the workers.dev preview — still
 * reaches `/arena` so the page can be checked before the domain answers.
 */
const PUMP_HOST = "the402pump.fun";

/** A rewrite that applies only when the request's Host is the402pump.fun. */
function pumpRewrite(source: string, destination: string) {
  return { source, destination, has: [{ type: "host" as const, value: PUMP_HOST }] };
}

/** A rewrite that applies only when the request's Host is 402board.com. */
function boardRewrite(source: string, destination: string) {
  return { source, destination, has: [{ type: "host" as const, value: BOARD_HOST }] };
}

/**
 * mint402.xyz is the seller funnel (#923), served by this Worker because `apps/console` already deploys with custom
 * domains. The funnel lives at `/mint` so it can be checked on localhost and on the paystage host before the domain
 * answers; the host rewrite gives the apex the funnel, and leaves `/mint/<id>` alone so the receipt URL is the same
 * path on both hosts.
 *
 * No `www` rewrite: a second name for one funnel means two canonical answers, and the www name has no record yet.
 */
const MINT_HOST = "mint402.xyz";
const MINT_PREFIX = "/mint";

/** A rewrite that applies only when the request's Host is mint402.xyz. */
function mintRewrite(source: string, destination: string) {
  return { source, destination, has: [{ type: "host" as const, value: MINT_HOST }] };
}

const appDir = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  output: "standalone",
  // Pin tracing to this app. Without it Next walks up to the monorepo root (two lockfiles), and
  // `.next/standalone/server.js` becomes `.next/standalone/apps/console/server.js` — which is not the
  // path the container or Railway start command runs.
  outputFileTracingRoot: appDir,
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@x402/core", "@x402/evm", "@x402/fetch"],

  /**
   * The feed snapshot is a static asset, and it should be cached like one (#board-cpu, 2026-12-03).
   *
   * `public/` files are served with `max-age=0, must-revalidate` by default, which would make every board visit refetch 18 KB it almost certainly
   * already has. Five minutes matches how often the snapshot changes (a scheduled walk), and `stale-while-revalidate` lets a visitor see the previous
   * cards instantly while the new ones arrive — the panel already says it is a snapshot.
   */
  async headers() {
    return [
      {
        source: "/settlements-feed.json",
        headers: [
          { key: "cache-control", value: "public, max-age=300, stale-while-revalidate=86400" },
          { key: "content-type", value: "application/json; charset=utf-8" },
        ],
      },
    ];
  },

  async redirects() {
    return [
      /**
       * One board, one home (operator, 2026-11-30). `paystage.xyz/board` served the pre-#562 page while `402board.com` serves the built site — two
       * implementations of the same product, and the older one is the one the console links to. The canonical address of the board is its own domain,
       * so `/board` and its `/board-site` build go there instead of shadowing it.
       */
      /**
       * `/index` is the advertised address of the price index (#640); the page itself lives at `/price-index` because a route folder named `index` makes Next's App
       * Router throw `Expected clientReferenceManifest to be defined` at request time. The redirect keeps the published URL and the working implementation.
       */
      { source: "/index", destination: "/price-index", statusCode: 301 },

      { source: "/board", destination: `https://${BOARD_HOST}/`, statusCode: 301 },
      { source: "/board/:path*", destination: `https://${BOARD_HOST}/:path*`, statusCode: 301 },
      { source: "/board-site/:path*", destination: `https://${BOARD_HOST}/:path*`, statusCode: 301 },

      /**
       * #1157: the deny-list page is PayStage's guard evidence, not the board's index of sellers. It used to answer 200
       * on 402board.com because the route also lives on PayStage and board hosts fall through the middleware. One domain
       * has one job: the old board URL permanently redirects to the destination page instead of rendering a second copy.
       */
      {
        source: "/lists",
        has: [{ type: "host", value: BOARD_HOST }],
        destination: "https://paystage.xyz/lists",
        statusCode: 301,
      },
      {
        source: "/lists/:path*",
        has: [{ type: "host", value: BOARD_HOST }],
        destination: "https://paystage.xyz/lists",
        statusCode: 301,
      },

      // `www` and the `.xyz` alias are the same site; the canonical host is 402board.com.
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.402board.com" }],
        destination: `https://${BOARD_HOST}/:path*`,
        statusCode: 301,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "402board.xyz" }],
        destination: `https://${BOARD_HOST}/:path*`,
        statusCode: 301,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.402board.xyz" }],
        destination: `https://${BOARD_HOST}/:path*`,
        statusCode: 301,
      },
    ];
  },

  async rewrites() {
    return {
      beforeFiles: [
        mintRewrite("/", MINT_PREFIX),
        mintRewrite("/.well-known/api-catalog", `${MINT_PREFIX}/.well-known/api-catalog`),
        /**
         * #1260: the funnel host must not inherit the static parent MCP card. `beforeFiles` runs ahead of the
         * filesystem, so this answers on mint402.xyz while every other console host keeps `public/.well-known/mcp.json`.
         */
        mintRewrite("/.well-known/mcp.json", `${MINT_PREFIX}/.well-known/mcp.json`),

        mintRewrite("/llms.txt", `${MINT_PREFIX}/llms.txt`),
        /** #1258: the policy page, report form and accepted terms get clean URLs on the funnel's own host. */
        mintRewrite("/policy", "/mint/policy"),
        mintRewrite("/terms", "/mint/policy"),
        mintRewrite("/report", "/mint/report"),
        /* #1303: the corpus licence page lives at `/mint/corpus` on any host; mint402.xyz gets the clean `/corpus`. */
        mintRewrite("/corpus", `${MINT_PREFIX}/corpus`),

        boardRewrite("/", BOARD_PREFIX),
        boardRewrite("/categories", `${BOARD_PREFIX}/categories`),
        boardRewrite("/sellers", `${BOARD_PREFIX}/sellers`),
        boardRewrite("/routes", `${BOARD_PREFIX}/routes`),
        boardRewrite("/market", `${BOARD_PREFIX}/market`),
        boardRewrite("/market.json", `${BOARD_PREFIX}/market.json`),
        boardRewrite("/members", `${BOARD_PREFIX}/members`),
        boardRewrite("/seller/:address", `${BOARD_PREFIX}/seller/:address`),
        boardRewrite("/host/:hostname", `${BOARD_PREFIX}/host/:hostname`),
        boardRewrite("/payers", `${BOARD_PREFIX}/payers`),
        boardRewrite("/payer/:address", `${BOARD_PREFIX}/payer/:address`),
        boardRewrite("/mcp", `${BOARD_PREFIX}/mcp`),
        boardRewrite("/mcp-x402.json", `${BOARD_PREFIX}/mcp-x402.json`),
        boardRewrite("/scan", `${BOARD_PREFIX}/scan`),
        boardRewrite("/p/:payee", `${BOARD_PREFIX}/p/:payee`),
        boardRewrite("/x402helper", `${BOARD_PREFIX}/x402helper`),
        boardRewrite("/liveness", `${BOARD_PREFIX}/liveness`),
        boardRewrite("/method", `${BOARD_PREFIX}/method`),
        boardRewrite("/citations", `${BOARD_PREFIX}/citations`),
        boardRewrite("/about", `${BOARD_PREFIX}/about`),
        boardRewrite("/status", `${BOARD_PREFIX}/status`),
        boardRewrite("/measurements", `${BOARD_PREFIX}/measurements`),
        boardRewrite("/terms", `${BOARD_PREFIX}/terms`),
        boardRewrite("/privacy", `${BOARD_PREFIX}/privacy`),
        boardRewrite("/list", `${BOARD_PREFIX}/list`),
        boardRewrite("/routes/prices", `${BOARD_PREFIX}/routes/prices`),
        boardRewrite("/sitemap.xml", `${BOARD_PREFIX}/sitemap.xml`),
        boardRewrite("/robots.txt", `${BOARD_PREFIX}/robots.txt`),
        boardRewrite("/llms.txt", `${BOARD_PREFIX}/llms.txt`),
        boardRewrite("/.well-known/security.txt", `${BOARD_PREFIX}/.well-known/security.txt`),
        boardRewrite("/.well-known/api-catalog", `${BOARD_PREFIX}/.well-known/api-catalog`),

        /**
         * intel402's pages are static files copied in by `scripts/sync-intel402.mjs`. The explicit `.html` entries are listed rather than left to the catch-all
         * so the site's clean URLs (`/cost`, `/category`) keep working without a trailing-slash redirect.
         */
        /** The game's root is the arena; `/arena` stays addressable so a link to the route keeps working. */
        pumpRewrite("/", "/arena"),

        intelRewrite("/", `${INTEL_PREFIX}/index.html`),
        intelRewrite("/index.html", `${INTEL_PREFIX}/index.html`),
        intelRewrite("/cost", `${INTEL_PREFIX}/cost.html`),
        intelRewrite("/category", `${INTEL_PREFIX}/category.html`),
        intelRewrite("/method", `${INTEL_PREFIX}/method.html`),
        intelRewrite("/missing-api", `${INTEL_PREFIX}/missing-api.html`),
        intelRewrite("/pricing", `${INTEL_PREFIX}/pricing.html`),
        intelRewrite("/quickstart", `${INTEL_PREFIX}/quickstart.html`),
        intelRewrite("/terms", `${INTEL_PREFIX}/terms.html`),
        intelRewrite("/privacy", `${INTEL_PREFIX}/privacy.html`),
        intelRewrite("/status", `${INTEL_PREFIX}/status.html`),
        /**
         * No catch-all `/:path*.html` here. It also matched the destination of the lines above, so `/cost` became
         * `/intel402-static/cost.html` and then `/intel402-static/intel402-static/cost.html` — every clean intel402 URL
         * 404'd. The pages are listed explicitly; the files under `/intel402-static/` stay directly addressable.
         */
        /* #1632: the intel402 Create Key button loads one local script from its clean URL, and
           the intel402 host must serve its two stylesheets from the synced copy. */
        intelRewrite("/styles.css", `${INTEL_PREFIX}/styles.css`),
        intelRewrite("/tokens.css", `${INTEL_PREFIX}/tokens.css`),
        intelRewrite("/key-cta.js", `${INTEL_PREFIX}/key-cta.js`),
        intelRewrite("/favicon.svg", `${INTEL_PREFIX}/favicon.svg`),
        intelRewrite("/favicon.ico", `${INTEL_PREFIX}/favicon.ico`),
        intelRewrite("/apple-touch-icon.png", `${INTEL_PREFIX}/apple-touch-icon.png`),
        intelRewrite("/icon-512.png", `${INTEL_PREFIX}/icon-512.png`),
        intelRewrite("/mark.svg", `${INTEL_PREFIX}/mark.svg`),
        intelRewrite("/llms.txt", `${INTEL_PREFIX}/llms.txt`),
        intelRewrite("/robots.txt", `${INTEL_PREFIX}/robots.txt`),
        intelRewrite("/sitemap.xml", `${INTEL_PREFIX}/sitemap.xml`),
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;

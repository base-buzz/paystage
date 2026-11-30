import type { NextConfig } from "next";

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
const BOARD_HOST = "402board.com";
const BOARD_PREFIX = "/board-site";

/** A rewrite that applies only when the request's Host is 402board.com. */
function boardRewrite(source: string, destination: string) {
  return { source, destination, has: [{ type: "host" as const, value: BOARD_HOST }] };
}

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@x402/core", "@x402/evm", "@x402/fetch"],

  async redirects() {
    return [
      /**
       * One board, one home (operator, 2026-11-30). `paystage.xyz/board` served the pre-#562 page while `402board.com` serves the built site — two
       * implementations of the same product, and the older one is the one the console links to. The canonical address of the board is its own domain,
       * so `/board` and its `/board-site` build go there instead of shadowing it.
       */
      { source: "/board", destination: `https://${BOARD_HOST}/`, statusCode: 301 },
      { source: "/board/:path*", destination: `https://${BOARD_HOST}/:path*`, statusCode: 301 },
      { source: "/board-site/:path*", destination: `https://${BOARD_HOST}/:path*`, statusCode: 301 },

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
        boardRewrite("/", BOARD_PREFIX),
        boardRewrite("/sellers", `${BOARD_PREFIX}/sellers`),
        boardRewrite("/seller/:address", `${BOARD_PREFIX}/seller/:address`),
        boardRewrite("/method", `${BOARD_PREFIX}/method`),
        boardRewrite("/about", `${BOARD_PREFIX}/about`),
        boardRewrite("/status", `${BOARD_PREFIX}/status`),
        boardRewrite("/terms", `${BOARD_PREFIX}/terms`),
        boardRewrite("/privacy", `${BOARD_PREFIX}/privacy`),
        boardRewrite("/list", `${BOARD_PREFIX}/list`),
        boardRewrite("/sitemap.xml", `${BOARD_PREFIX}/sitemap.xml`),
        boardRewrite("/robots.txt", `${BOARD_PREFIX}/robots.txt`),
        boardRewrite("/llms.txt", `${BOARD_PREFIX}/llms.txt`),
        boardRewrite("/.well-known/security.txt", `${BOARD_PREFIX}/.well-known/security.txt`),
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;

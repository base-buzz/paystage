#!/usr/bin/env node
/**
 * Every URL 402board.com publishes in its sitemap must answer anonymously (#1159).
 *
 * The board's `/sellers` page was listed in `/sitemap.xml` while the middleware returned 401
 * ("Sift is private. Sign in with an operator wallet at /signin."), so a crawler was invited to
 * an admin login. A static page inventory cannot see that: the page file exists, the rewrite
 * exists, and the only thing wrong is the gate in front of it. This check reads the served
 * sitemap and follows each `<loc>` with no cookie.
 *
 *   node scripts/check-board-sitemap.mjs                     # https://402board.com/sitemap.xml
 *   BOARD_SITEMAP_URL=http://localhost:3000/sitemap.xml node scripts/check-board-sitemap.mjs
 *
 * Exit 0 every sitemap URL answers 2xx · 1 a URL answers 401/404 (or another non-2xx) · 2 unreadable.
 * The negative tests are in `scripts/check-board-sitemap.test.mjs`; no network runs there.
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export const DEFAULT_SITEMAP_URL = "https://402board.com/sitemap.xml";

/** Extract `<loc>` values from a sitemap document. Trims whitespace and drops duplicates. */
export function extractLocs(xml) {
  const locs = [];
  const seen = new Set();
  for (const match of String(xml).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const loc = match[1].trim();
    if (!loc || seen.has(loc)) continue;
    seen.add(loc);
    locs.push(loc);
  }
  return locs;
}

/**
 * Fetch every sitemap URL anonymously and report the ones that fail. Injected `fetchImpl` makes
 * the 401/404 refusal testable without a socket.
 */
export async function checkUrls(locs, fetchImpl = fetch, { timeoutMs = 20000 } = {}) {
  const broken = [];
  for (const url of locs) {
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        redirect: "follow",
        headers: { "user-agent": "paystage-board-sitemap/1.0 (+https://402board.com)" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status < 200 || res.status >= 300) {
        const reason =
          res.status === 401
            ? "401 — sitemap URL is gated; it must answer anonymously"
            : res.status === 404
              ? "404 — sitemap URL has no page behind it"
              : `HTTP ${res.status}`;
        broken.push({ url, status: res.status, reason });
      }
    } catch (error) {
      broken.push({ url, status: 0, reason: `unreachable: ${error?.name ?? "Error"}` });
    }
  }
  return { checked: locs.length, broken };
}

async function main() {
  const sitemapUrl = process.env.BOARD_SITEMAP_URL || DEFAULT_SITEMAP_URL;
  let xml;
  try {
    const res = await fetch(sitemapUrl, {
      headers: { "user-agent": "paystage-board-sitemap/1.0 (+https://402board.com)" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      console.error(`board-sitemap: ${sitemapUrl} answered HTTP ${res.status}`);
      process.exit(2);
    }
    xml = await res.text();
  } catch (error) {
    console.error(`board-sitemap: could not read ${sitemapUrl} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }

  const locs = extractLocs(xml);
  if (locs.length === 0) {
    console.error(`board-sitemap: ${sitemapUrl} listed no URLs`);
    process.exit(2);
  }

  const { checked, broken } = await checkUrls(locs);
  if (broken.length > 0) {
    console.error(`board-sitemap: ${broken.length} of ${checked} sitemap URL(s) do not answer anonymously`);
    for (const item of broken) console.error(`  ${item.url} — ${item.reason}`);
    process.exit(1);
  }
  console.log(`board-sitemap: ${checked} sitemap URL(s) each answered 2xx anonymously`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

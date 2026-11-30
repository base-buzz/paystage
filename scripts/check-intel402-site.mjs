#!/usr/bin/env node
/**
 * intel402.xyz site guard.
 *
 * The site is plain static files in `apps/intel402`, served by Cloudflare Pages with no build
 * step. That means nothing compiles the promises it makes, so this check does:
 *
 *   1. every required page exists and has a title, description, canonical URL and viewport;
 *   2. every internal href/src resolves to a file in the directory (the failure mode is a
 *      nav link to a page that was renamed, or to `/openapi.json` before the API exists);
 *   3. every page is reachable from the real nav on every other page;
 *   4. every page that prices a route carries the not-yet-live sentence, and every page
 *      carries it while the routes are undeployed — the honesty rule is not a one-page strip;
 *   5. the three prices are 2¢ / 3¢ / 1¢ and each route page states its own price;
 *   6. sitemap.xml, robots.txt, llms.txt and .well-known/security.txt agree with the pages;
 *   7. no external font, CDN or script is loaded, and the CSS is responsive at the widths
 *      the row names (fluid grids plus a narrow-screen block).
 *
 *   node scripts/check-intel402-site.mjs
 *
 * Exit 0 every page and machine surface agrees · 1 a problem · 2 the site directory is unreadable.
 * No network, so it runs in `ci-local` and in CI.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "apps/intel402");
const HOST = "https://intel402.xyz";

/** Human pages the row requires, and the file that serves each clean URL. */
const REQUIRED = new Map([
  ["/", "index.html"],
  ["/seller", "seller.html"],
  ["/category", "category.html"],
  ["/cost", "cost.html"],
  ["/pricing", "pricing.html"],
  ["/quickstart", "quickstart.html"],
  ["/method", "method.html"],
  ["/status", "status.html"],
  ["/terms", "terms.html"],
  ["/privacy", "privacy.html"],
]);

/** The primary nav every page must carry; `/` is the brand link in the header. */
const NAV = ["/seller", "/category", "/cost", "/pricing", "/quickstart", "/method", "/status"];

/** Pages whose copy quotes a price, and the route price each one must show. */
const PRICE_PAGES = new Map([
  ["/", "seller"],
  ["/seller", "$0.02"],
  ["/category", "$0.03"],
  ["/cost", "$0.01"],
  ["/pricing", "all"],
  ["/quickstart", "all"],
]);

const ROUTE_PRICES = new Map([
  ["/v1/intel/seller", "$0.02"],
  ["/v1/intel/category", "$0.03"],
  ["/v1/intel/cost", "$0.01"],
]);

const PRICE_PATTERN = /\$0\.0[123]\b|\b[123]¢/;
const NOT_LIVE = [/the three routes are specified, not deployed/i, /no payment should be sent/i];

if (!existsSync(SITE) || !statSync(SITE).isDirectory()) {
  console.error(`intel402-site: cannot read ${SITE}`);
  process.exit(2);
}

const problems = [];
const fail = (message) => problems.push(message);
const read = (file) => readFileSync(join(SITE, file), "utf8");

const htmlFiles = readdirSync(SITE)
  .filter((name) => name.endsWith(".html"))
  .sort();
const html = new Map(htmlFiles.map((file) => [file, read(file)]));
let internalLinks = 0;

/** Resolve a site-absolute path to a file exactly as a static host would. */
function resolveInternal(pathname) {
  if (pathname === "/") return "index.html";
  const clean = pathname.replace(/\/+$/, "");
  for (const candidate of [clean.slice(1), `${clean.slice(1)}.html`, `${clean.slice(1)}/index.html`]) {
    const full = join(SITE, candidate);
    if (existsSync(full) && statSync(full).isFile()) return candidate;
  }
  return null;
}

/** Every href/src in a page, as a site-absolute path, skipping external and in-page targets. */
function internalTargets(pageFile) {
  const targets = [];
  const source = html.get(pageFile) ?? read(pageFile);
  for (const match of source.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    let target = match[1].replace(/&amp;/g, "&").trim();
    if (!target || target.startsWith("#")) continue;
    if (/^(?:https?:|mailto:|tel:|data:|\/\/)/i.test(target)) continue;
    target = target.split("#")[0].split("?")[0];
    if (!target) continue;
    if (!target.startsWith("/")) {
      // No relative links are used, but resolve one if a future page adds it.
      target = new URL(target, `${HOST}/${pageFile === "index.html" ? "" : pageFile}`).pathname;
    }
    targets.push(target);
  }
  return [...new Set(targets)];
}

function includesNotLive(source) {
  return NOT_LIVE.every((re) => re.test(source));
}

// 1. Required pages exist and are non-trivial.
for (const [url, file] of REQUIRED) {
  const full = join(SITE, file);
  if (!existsSync(full) || !statSync(full).isFile()) {
    fail(`missing required page ${url} (${file})`);
    continue;
  }
  if (readFileSync(full, "utf8").trim().length < 500) fail(`required page ${url} is suspiciously short`);
}

// 2. Internal links in every HTML page resolve.
for (const file of htmlFiles) {
  for (const target of internalTargets(file)) {
    internalLinks += 1;
    if (!resolveInternal(target)) fail(`${file}: dead internal link -> ${target}`);
  }
}

// 3. Head metadata, a real nav, and a reachable home on every required page.
for (const [url, file] of REQUIRED) {
  if (!html.has(file)) continue;
  const source = html.get(file);
  const label = `${url} (${file})`;

  if (!/<meta name="viewport" content="width=device-width, initial-scale=1"/.test(source)) {
    fail(`${label}: missing the responsive viewport meta tag`);
  }
  if (!/<title>[^<]+<\/title>/.test(source)) fail(`${label}: missing <title>`);
  if (!/<meta name="description" content="[^"]+"/.test(source)) fail(`${label}: missing meta description`);
  const canonical = source.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (canonical !== `${HOST}${url}`) fail(`${label}: canonical is ${canonical ?? "missing"}, expected ${HOST}${url}`);

  const nav = source.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
  for (const target of NAV) {
    if (!nav.includes(`href="${target}"`)) fail(`${label}: primary nav is missing ${target}`);
  }
  if (!/<a class="brand" href="\/"/.test(source)) fail(`${label}: header has no home brand link`);
  if (!/<main id="main"/.test(source)) fail(`${label}: missing <main id="main">`);
}

// 4. The honesty rule: every page carries the not-live sentence, and the pages that price a
//    route are the ones the check must never silently stop seeing.
const pricedPages = [];
for (const [url, file] of REQUIRED) {
  if (!html.has(file)) continue;
  const source = html.get(file);
  if (PRICE_PATTERN.test(source)) pricedPages.push(url);
  if (!includesNotLive(source)) {
    fail(`${url} (${file}): no not-yet-live sentence ("specified, not deployed" and "no payment should be sent")`);
  }
}
for (const [url, expected] of PRICE_PAGES) {
  if (!pricedPages.includes(url)) fail(`${url}: expected a price but the check found none — is the copy missing or the price removed?`);
  const source = html.get(REQUIRED.get(url));
  if (!source) continue;
  const wanted = expected === "all" ? [...ROUTE_PRICES.values()] : [expected];
  for (const price of wanted) {
    if (!source.includes(price)) fail(`${url}: does not state its price ${price}`);
  }
}

// 5. llms.txt: three routes, each with the right price on its own line, and the same honesty.
if (!existsSync(join(SITE, "llms.txt"))) {
  fail("missing llms.txt");
} else {
  const llms = read("llms.txt");
  for (const [route, price] of ROUTE_PRICES) {
    const line = llms.split("\n").find((l) => l.includes(route));
    if (!line) fail(`llms.txt: does not list ${route}`);
    else if (!line.includes(price)) fail(`llms.txt: ${route} line does not carry ${price}`);
  }
  if (!includesNotLive(llms)) fail("llms.txt: missing the not-yet-live sentence");
  for (const url of REQUIRED.keys()) {
    if (!llms.includes(`${HOST}${url === "/" ? "/" : url}`)) fail(`llms.txt: does not link ${url}`);
  }
}

// 6. sitemap.xml covers exactly the required human pages; robots points at it.
if (!existsSync(join(SITE, "sitemap.xml"))) {
  fail("missing sitemap.xml");
} else {
  const sitemap = read("sitemap.xml");
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  const expected = new Set([...REQUIRED.keys()].map((url) => `${HOST}${url}`));
  for (const loc of locs) if (!expected.has(loc)) fail(`sitemap.xml: lists ${loc}, which is not a required page`);
  for (const url of expected) if (!locs.includes(url)) fail(`sitemap.xml: does not list ${url}`);
  if (locs.length !== new Set(locs).size) fail("sitemap.xml: duplicate <loc> entries");
  for (const loc of locs) {
    const path = loc.slice(HOST.length) || "/";
    if (!resolveInternal(path)) fail(`sitemap.xml: ${loc} has no page`);
  }
}

if (!existsSync(join(SITE, "robots.txt"))) {
  fail("missing robots.txt");
} else {
  const robots = read("robots.txt");
  if (!/^Allow:\s*\/\s*$/m.test(robots)) fail("robots.txt: does not Allow: /");
  if (!robots.includes(`Sitemap: ${HOST}/sitemap.xml`)) fail("robots.txt: missing the sitemap line");
}

// 7. RFC 9116 security.txt, with an Expires that can actually expire.
const securityPath = join(SITE, ".well-known/security.txt");
if (!existsSync(securityPath)) {
  fail("missing .well-known/security.txt");
} else {
  const security = readFileSync(securityPath, "utf8");
  if (!/^Contact:\s*mailto:\S+/m.test(security)) fail("security.txt: missing a mailto Contact");
  const expires = security.match(/^Expires:\s*(\S+)/m)?.[1];
  if (!expires) fail("security.txt: missing Expires");
  else if (!Number.isFinite(Date.parse(expires)) || Date.parse(expires) <= Date.now()) {
    fail(`security.txt: Expires is not a future date (${expires})`);
  }
  if (!security.includes(`Canonical: ${HOST}/.well-known/security.txt`)) fail("security.txt: missing canonical URL");
}

// 8. No external asset dependency and no script — system fonts, first-party files only.
for (const file of htmlFiles) {
  const source = html.get(file);
  if (/<script\b/i.test(source)) fail(`${file}: contains a <script> — this site has no tracking or client JS`);
  for (const tag of source.match(/<link\b[^>]*>/gi) ?? []) {
    if (/rel="stylesheet"/i.test(tag) && /href="(?:https?:)?\/\//i.test(tag)) {
      fail(`${file}: loads a stylesheet from another host`);
    }
  }
  if (/@import|fonts\.googleapis|fonts\.gstatic|cdn\./i.test(source)) fail(`${file}: references an external font or CDN`);
}
const cssPath = join(SITE, "styles.css");
if (!existsSync(cssPath)) {
  fail("missing styles.css");
} else {
  const css = readFileSync(cssPath, "utf8");
  if (/@import|url\(\s*["']?https?:/i.test(css)) fail("styles.css: contains an external @import or url()");
  if (!css.includes("-apple-system")) fail("styles.css: no system font stack (-apple-system)");
  const breakpoints = [...css.matchAll(/@media\s*\(max-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
  for (const width of [375, 768]) {
    if (!breakpoints.some((bp) => bp + 1 >= width)) fail(`styles.css: no layout rule covering ${width}px`);
  }
  if (!/grid-template-columns:\s*repeat\(auto-fit/i.test(css)) fail("styles.css: card grid does not reflow with auto-fit");
}

// Report.
console.log(
  `intel402-site: ${htmlFiles.length} HTML pages, ${REQUIRED.size} required, ${internalLinks} internal links, ${pricedPages.length} price-bearing pages`,
);
console.log(`  prices: ${[...ROUTE_PRICES].map(([route, price]) => `${route} ${price}`).join(" · ")}`);
console.log(`  not-live sentence: present on ${[...REQUIRED.values()].filter((f) => html.has(f) && includesNotLive(html.get(f))).length}/${REQUIRED.size} required pages`);

if (problems.length > 0) {
  for (const problem of problems) console.error(`  FAIL  ${problem}`);
  console.error(`\nintel402-site: ${problems.length} problem(s)`);
  process.exit(1);
}

console.log("intel402-site: pages, links, prices, honesty strip and machine files agree (no network).");

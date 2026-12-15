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
 *   4. every page names the host that actually serves the routes, every priced page carries a
 *      runnable curl example, and no page still claims the routes are undeployed (the honesty
 *      rule flips with the deployment — a stale "no payment should be sent" is now the false claim);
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
  ["/assay", "assay.html"],
  ["/pricing", "pricing.html"],
  ["/quickstart", "quickstart.html"],
  ["/method", "method.html"],
  ["/status", "status.html"],
  ["/terms", "terms.html"],
  ["/privacy", "privacy.html"],
]);

/** The primary nav every page must carry; `/` is the brand link in the header. */
const NAV = ["/seller", "/category", "/cost", "/assay", "/pricing", "/quickstart", "/method", "/status"];

/** Pages whose copy quotes a price, and the route price each one must show. */
const PRICE_PAGES = new Map([
  ["/", "seller"],
  ["/seller", "$0.02"],
  ["/category", "$0.03"],
  ["/cost", "$0.01"],
  ["/assay", "$0.02"],
  ["/pricing", "all"],
  ["/quickstart", "all"],
]);

const ROUTE_PRICES = new Map([
  ["/v1/intel402/seller", "$0.02"],
  ["/v1/intel402/category", "$0.03"],
  ["/v1/intel402/cost", "$0.01"],
]);

const PRICE_PATTERN = /\$0\.0[123]\b|\b[123]¢/;

/** The host that serves the routes (the 402board lesson: intel402.xyz is a Pages project). */
const API_HOST = "https://api.paystage.xyz/v1/intel402";

/** A page must name where the API lives, and a priced page must show how to call it. */
const LIVE_LINE = /api\.paystage\.xyz\/v1\/intel402/;
const CURL_EXAMPLE = /curl[^<]*api\.paystage\.xyz\/v1\/intel402/;
/** A runnable example may name the base URL once and call it via $BASE on the curl line. */
const BASE_CURL_EXAMPLE = /BASE="[^"]*api\.paystage\.xyz\/v1\/intel402[^"]*"[\s\S]{0,400}?curl[^<]*\$BASE/;
const carriesCurlExample = (source) => CURL_EXAMPLE.test(source) || BASE_CURL_EXAMPLE.test(source);

/**
 * The old honesty rule, inverted. These sentences were true until the routes shipped; leaving one
 * on a page is now a false claim about a live, payable API, which is the failure this check exists
 * to catch — not "the check must keep finding the old sentence".
 */
const STALE_CLAIMS = [
  /not yet live/i,
  /specified, not deployed/i,
  /no payment should be sent/i,
  /route is not deployed/i,
  /returns the static site/i,
  /once the routes are live/i,
];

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

function namesLiveHost(source) {
  return LIVE_LINE.test(source);
}

function staleClaim(source) {
  return STALE_CLAIMS.find((re) => re.test(source)) ?? null;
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

// 4. The honesty rule, post-deployment: every page names the real host, every priced page shows
//    a working curl example, and no page repeats the claims that were only true while undeployed.
const pricedPages = [];
for (const [url, file] of REQUIRED) {
  if (!html.has(file)) continue;
  const source = html.get(file);
  if (PRICE_PATTERN.test(source)) pricedPages.push(url);
  if (!namesLiveHost(source)) fail(`${url} (${file}): does not name the host that serves the routes (${API_HOST})`);
  if (PRICE_PAGES.has(url) && !carriesCurlExample(source)) {
    fail(`${url} (${file}): prices a route but carries no curl example against ${API_HOST}`);
  }
  const stale = staleClaim(source);
  if (stale) fail(`${url} (${file}): still claims the routes are undeployed (matched ${stale})`);
}
/**
 * 4b. The free self-assay (#1308): the home page links it, the page states its route and its rate limit,
 * it is not a certificate, and the specimen stays the fixed api.arkm.com example.
 */
{
  const index = html.get("index.html") ?? "";
  const assay = html.get("assay.html") ?? "";
  const seller = html.get("seller.html") ?? "";
  if (!/class="cert-host">api\.arkm\.com</.test(index)) {
    fail('index.html: the specimen host must stay the fixed example api.arkm.com');
  }
  if (!/"host": "api\.arkm\.com"/.test(seller)) {
    fail('seller.html: the response specimen host must stay the fixed example api.arkm.com');
  }
  if (!/href="\/assay"/.test(index)) fail("index.html: does not link the free self-assay (/assay)");
  if (!/api\.paystage\.xyz\/v1\/intel402\/assay/.test(assay)) {
    fail("assay.html: does not name the free self-assay route (api.paystage.xyz/v1/intel402/assay)");
  }
  if (!/10\s+probes per IP per day/i.test(assay)) {
    fail("assay.html: does not state the self-assay rate limit (10 probes per IP per day)");
  }
  if (!/not a (?:free )?certificate|no certificate/i.test(assay)) {
    fail("assay.html: does not say the self-assay is not a certificate");
  }
  const llms = existsSync(join(SITE, "llms.txt")) ? read("llms.txt") : "";
  if (!llms.includes("/v1/intel402/assay")) fail("llms.txt: does not list the free self-assay route");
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
  if (!namesLiveHost(llms)) fail(`llms.txt: does not name the host that serves the routes (${API_HOST})`);
  const staleLlms = staleClaim(llms);
  if (staleLlms) fail(`llms.txt: still claims the routes are undeployed (matched ${staleLlms})`);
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

// 7b. The four R344 discovery surfaces (#1149): each of llms.txt, sitemap.xml,
//     .well-known/x402 and openapi.json exists and is structurally valid, the x402
//     document links the other three, and the method page states the read order and that
//     the 402 challenge is the only universal surface.
if (!existsSync(join(SITE, ".well-known/x402"))) {
  fail("missing .well-known/x402");
} else {
  let x402;
  try {
    x402 = JSON.parse(read(".well-known/x402"));
  } catch {
    fail(".well-known/x402 is not valid JSON");
  }
  if (x402) {
    const valid = typeof x402.version === "number" && Array.isArray(x402.resources) && x402.resources.length > 0;
    if (!valid) fail(".well-known/x402 is not structurally valid (needs version + non-empty resources)");
    const links = x402.links ?? {};
    for (const [key, path] of [
      ["llms", "/llms.txt"],
      ["sitemap", "/sitemap.xml"],
      ["openapi", "/openapi.json"],
    ]) {
      if (links[key] !== `${HOST}${path}`) fail(`.well-known/x402 links.${key} is ${links[key] ?? "missing"}, expected ${HOST}${path}`);
      if (!resolveInternal(path)) fail(`.well-known/x402 links.${key} points at ${path}, which has no file`);
    }
  }
}
if (!existsSync(join(SITE, "openapi.json"))) {
  fail("missing openapi.json");
} else {
  let document;
  try {
    document = JSON.parse(read("openapi.json"));
  } catch {
    fail("openapi.json is not valid JSON");
  }
  if (document) {
    if (typeof document.openapi !== "string") fail("openapi.json has no openapi field");
    const paths = Object.keys(document.paths ?? {});
    for (const route of ROUTE_PRICES.keys()) {
      if (!paths.includes(route)) fail(`openapi.json does not declare ${route}`);
    }
    // The free self-assay (#1308) is a documented, unpriced route: present in the contract, never carrying x-payment-info.
    const assay = document.paths?.["/v1/intel402/assay"];
    if (!assay) fail("openapi.json does not declare the free self-assay /v1/intel402/assay");
    else if (assay.post?.["x-payment-info"] || assay.get?.["x-payment-info"]) {
      fail("openapi.json prices the free self-assay — the probe is free and only the certificate is paid");
    }
  }
}
if (existsSync(join(SITE, "method.html"))) {
  const methodText = read("method.html").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  if (!/402 challenge is the only universal discovery surface/i.test(methodText)) {
    fail("method.html does not state that the 402 challenge is the only universal discovery surface");
  }
  const order = "402 challenge → /.well-known/x402 → /openapi.json → /llms.txt → /sitemap.xml";
  if (!methodText.replace(/\s*→\s*/g, " → ").includes(order)) {
    fail(`method.html does not state the read order (${order})`);
  }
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
const pricedWithCurl = [...PRICE_PAGES.keys()].filter((url) => {
  const file = REQUIRED.get(url);
  return file !== undefined && html.has(file) && carriesCurlExample(html.get(file) ?? "");
}).length;
console.log(
  `  live host named on ${[...REQUIRED.values()].filter((f) => html.has(f) && namesLiveHost(html.get(f))).length}/${REQUIRED.size} required pages` +
    ` · ${pricedWithCurl}/${PRICE_PAGES.size} price-bearing pages carry a curl example`,
);

if (problems.length > 0) {
  for (const problem of problems) console.error(`  FAIL  ${problem}`);
  console.error(`\nintel402-site: ${problems.length} problem(s)`);
  process.exit(1);
}

console.log("intel402-site: pages, links, prices, honesty strip and machine files agree (no network).");

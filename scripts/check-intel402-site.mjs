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
 *   7. no external font, CDN or third-party script is loaded (only the first-party /key-cta.js Create
 *      Key script, #1632), and the CSS is responsive at the widths
 *      the row names (fluid grids plus a narrow-screen block);
 *   8. the missing-API page (#1018, #1067) renders every row from the ops report when the report
 *      is mounted (`MISSING_API_JSON`), each row names the paths its own `detection` recorded,
 *      every rendered row carries the date it was read and one of `found` / `not found at ... on
 *      <date>` / `unknown`, every gate row says `unknown`, a zero demand is printed as `0`, and a
 *      row that recorded fewer than four paths never answers "at these paths".
 *
 *   node scripts/check-intel402-site.mjs [--site <dir>]
 *
 * Exit 0 every page and machine surface agrees · 1 a problem · 2 the site directory is unreadable.
 * No network, so it runs in `ci-local` and in CI. `--site` exists so a mutated copy can prove
 * each failure mode without editing the real site.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const siteArg = process.argv.indexOf("--site");
const SITE =
  siteArg >= 0 && process.argv[siteArg + 1] ? resolve(process.argv[siteArg + 1]) : join(ROOT, "apps/intel402");
const wranglerArg = process.argv.indexOf("--wrangler");
const WRANGLER =
  wranglerArg >= 0 && process.argv[wranglerArg + 1]
    ? resolve(process.argv[wranglerArg + 1])
    : process.env.INTEL402_WRANGLER
      ? resolve(process.env.INTEL402_WRANGLER)
      : join(ROOT, "apps/hosted/wrangler.toml");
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
  ["/missing-api", "missing-api.html"],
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
  ["/v1/intel402/seller", "$0.02"],
  ["/v1/intel402/category", "$0.03"],
  ["/v1/intel402/cost", "$0.01"],
]);

const PRICE_PATTERN = /\$0\.0[123]\b|\b[123]¢/;

/** The host that serves the routes (the 402board lesson: intel402.xyz is a Pages project). */
const API_HOST = "https://api.paystage.xyz/v1/intel402";

/**
 * #1067: the missing-API page's rows are compared to the ops report, not hardcoded to 106.
 * On a runner without the ops volume the file is absent and the row-by-row comparison is skipped;
 * the page still has to pass the structural per-row checks below.
 */
const MISSING_API_JSON = process.env.MISSING_API_JSON ?? "/work/ops/docs/state/missing-api.json";

/** A page must name where the API lives, and a priced page must show how to call it. */
const LIVE_LINE = /api\.paystage\.xyz\/v1\/intel402/;
const CURL_EXAMPLE = /curl[^<]*api\.paystage\.xyz\/v1\/intel402/;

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
  // #1731 reversed the free preview: a page that still advertises it, or quotes the old launch-pack
  // offer, is making a false claim about the tier a developer meets today. The "no free tier" claim
  // is checked against the deployed config below so the wire and the page cannot disagree again.
  /free preview/i,
  /first 100 calls are free/i,
  /first 100 calls free/i,
  /once the routes are live/i,
  /when the routes are live/i,
  /when the routes are deployed/i,
  /when live/i,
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
  if (PRICE_PAGES.has(url) && !CURL_EXAMPLE.test(source)) {
    fail(`${url} (${file}): prices a route but carries no curl example against ${API_HOST}`);
  }
  const stale = staleClaim(source);
  if (stale) fail(`${url} (${file}): still claims the routes are undeployed (matched ${stale})`);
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

// 4b. The tier page states the paid certificate routes, the keyed free ask, and the planned free key
//     tier (#1731). The deployed INTEL402_FREE_MODE switch must agree with the pricing page: a preview
//     that is on while the page says there is no free tier is the wire/page disagreement #1731 fixed.
let previewOn = false;
if (existsSync(WRANGLER)) {
  const wrangler = readFileSync(WRANGLER, "utf8");
  const match = wrangler.match(/^\s*INTEL402_FREE_MODE\s*=\s*"([^"]*)"/m);
  previewOn = match ? match[1] === "1" || match[1] === "true" : false;
} else {
  fail(`wrangler config is unreadable: ${WRANGLER}`);
}
if (html.has("pricing.html")) {
  const pricing = html.get("pricing.html");
  const ifPreviewIsOff = [];
  for (const [re, label] of [
    [/no free tier/i, "the paid-only certificate routes (no free tier)"],
    [/\/v1\/intel402\/ask/, "the keyed free ask route"],
    [/1,000 calls per day/i, "the keyed ask limit (1,000 calls per day)"],
    [/free key/i, "Free key"],
    [/\bpaid\b/i, "Paid"],
    [/300 calls per month/i, "Free key limit (300 calls per month)"],
    [/not yet open/i, "Free key status (not yet open)"],
  ]) {
    if (!re.test(pricing)) {
      if (previewOn && label.startsWith("the paid-only")) continue;
      ifPreviewIsOff.push(label);
    }
  }
  if (previewOn && /no free tier/i.test(pricing)) {
    fail(
      `pricing.html says there is no free tier while INTEL402_FREE_MODE is on in ${WRANGLER} — the page and the wire disagree`,
    );
  }
  if (!previewOn) {
    for (const label of ifPreviewIsOff) fail(`pricing.html: does not state ${label}`);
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
  for (const [re, label] of [
    [/\/v1\/intel402\/ask/, "the keyed free ask route"],
    [/1,000 calls per day/i, "the keyed ask limit (1,000 calls per day)"],
    [/Free key/i, "the free key tier"],
    [/300 calls per month/i, "the free key limit (300 calls per month)"],
  ]) {
    if (!re.test(llms)) fail(`llms.txt: does not name ${label}`);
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

// 8. No external asset dependency and no third-party script. The Create Key CTA (#1632) added one
//    first-party script, /key-cta.js, on every page; every other script tag (inline or remote) and
//    every external font/CDN reference still fails.
const KEY_CTA_SCRIPT = '<script src="/key-cta.js" defer></script>';
for (const file of htmlFiles) {
  const source = html.get(file);
  const scripts = source.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? [];
  for (const tag of scripts) {
    if (tag !== KEY_CTA_SCRIPT) {
      fail(`${file}: contains an unexpected script tag — only the first-party /key-cta.js (defer) is allowed`);
    }
  }
  if (!scripts.includes(KEY_CTA_SCRIPT)) fail(`${file}: missing the first-party Create Key script`);
  if (!/data-create-key/.test(source)) fail(`${file}: header is missing the Create Key button`);
  if (/<script\b/i.test(source.replaceAll(KEY_CTA_SCRIPT, ""))) fail(`${file}: contains an inline or external <script>`);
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
  // #1173: the five-column tier table overflowed at 390px; it must carry the stacked-row rule, and the pricing page
  // must opt into it. A guard that only checks a breakpoint exists would pass while the PRICE column is clipped.
  if (!/\.tier-table\s+thead\s*\{[^}]*display:\s*none/s.test(css) || !/\.tier-table\s+td\s*\{[^}]*display:\s*block/s.test(css)) {
    fail("styles.css: the tier table has no mobile stacking rule — its five columns overflow at 390px");
  }
  if (html.has("pricing.html") && !/class="tier-table"/.test(html.get("pricing.html"))) {
    fail('pricing.html: the three-tier table does not use class="tier-table"');
  }
}

// 9. The missing-API page (#1018, #1067). Static HTML, so these are properties of the rendered
//    page: the row set and per-row paths/answers/status/date/demand are compared to the ops JSON
//    when it is mounted, and the structural invariants hold without it.
const MISSING_API_FILE = "missing-api.html";
const MISSING_API_URL = `${HOST}/missing-api`;
const FOUR_PATHS = ["/api", "/api/v1", "/openapi.json", "/swagger.json"];
const PROBE_FIELDS = [
  ["api", "/api"],
  ["apiV1", "/api/v1"],
  ["openapi", "/openapi.json"],
  ["swagger", "/swagger.json"],
];
const hasKey = (object, key) => Object.prototype.hasOwnProperty.call(object ?? {}, key);
const splitProbeString = (value) => {
  const head = String(value).split(/\s+[—–-]\s+/)[0] ?? String(value);
  return head
    .split(",")
    .map((path) => path.trim())
    .filter((path) => path.startsWith("/"));
};
function probeRecord(detection) {
  if (!detection) return { kind: "unrecorded", paths: [] };
  if (hasKey(detection, "apiProbe")) {
    const raw = detection.apiProbe;
    if (Array.isArray(raw)) {
      const paths = raw.map((path) => String(path).trim()).filter((path) => path.startsWith("/"));
      return paths.length > 0 ? { kind: "paths", paths } : { kind: "unrecorded", paths: [] };
    }
    const value = String(raw ?? "").trim();
    if (value === "") return { kind: "unrecorded", paths: [] };
    if (/^not probed/i.test(value)) return { kind: "gate", paths: [] };
    const paths = splitProbeString(value);
    return paths.length > 0 ? { kind: "paths", paths } : { kind: "other", paths: [] };
  }
  const fields = PROBE_FIELDS.filter(([key]) => hasKey(detection, key)).map(([, path]) => path);
  return fields.length > 0 ? { kind: "paths", paths: fields } : { kind: "unrecorded", paths: [] };
}
const readDateOf = (detection) => {
  const raw = detection?.freshCheckAt ?? detection?.observedAt;
  return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : "";
};
function isGated(row, record) {
  const detection = row?.detection ?? {};
  if (detection.httpStatus === 401 || detection.httpStatus === 403) return true;
  if (detection.gate) return true;
  if (record.kind === "gate") return true;
  return ["api", "apiV1", "openapi", "swagger"].some((key) => {
    const value = detection[key];
    return typeof value === "string" && /^(?:401|403)\b/.test(value.trim());
  });
}
function answerOf(row) {
  const record = probeRecord(row?.detection);
  const date = readDateOf(row?.detection);
  if (isGated(row, record) || record.kind !== "paths") return "unknown";
  if (record.paths.length === 4) return `not found at these paths on ${date}`;
  return `not found at ${record.paths.join(", ")} on ${date}`;
}
const pathTokens = (text) => [
  ...new Set(
    [...String(text).matchAll(/(?:^|[\s,(])(\/[a-z0-9][a-z0-9._~!$&'()*+,;=:@%/-]*)/gi)].map((match) =>
      match[1].replace(/[.,;:]+$/, ""),
    ),
  ),
];
const stripText = (value) => value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const ANSWER_RE = /^(?:found|unknown|not found at (?:these paths|\/[^\s]+(?:, \/[^\s]+)*) on \d{4}-\d{2}-\d{2})$/;

let missingApiReport = null;
if (existsSync(MISSING_API_JSON)) {
  try {
    missingApiReport = JSON.parse(readFileSync(MISSING_API_JSON, "utf8"));
  } catch (error) {
    fail(`missing-api.html: cannot read ${MISSING_API_JSON} (${error instanceof Error ? error.message : String(error)})`);
  }
}

if (html.has(MISSING_API_FILE)) {
  const source = html.get(MISSING_API_FILE);
  const renderedRows = [...source.matchAll(/<tr class="missing-api-row"([^>]*)>([\s\S]*?)<\/tr>/g)].map((match) => {
    const attrs = match[1];
    const body = match[2];
    const attr = (name) => {
      const found = new RegExp(`${name}="([^"]*)"`).exec(attrs);
      return found ? found[1] : null;
    };
    const probeCell = /<td data-label="Paths probed"[^>]*>([\s\S]*?)<\/td>/.exec(body);
    const hostCell = /<td data-label="Host"><a [^>]*>([\s\S]*?)<\/a><\/td>/.exec(body);
    return {
      rank: Number(attr("data-rank")),
      host: attr("data-host") ?? (hostCell ? stripText(hostCell[1]) : null),
      status: attr("data-status"),
      readDate: attr("data-read-date"),
      answer: attr("data-answer"),
      demand: attr("data-demand"),
      probe: probeCell ? stripText(probeCell[1]) : null,
    };
  });

  if (missingApiReport) {
    const expectedRows = Array.isArray(missingApiReport.rows) ? missingApiReport.rows : [];
    if (renderedRows.length !== expectedRows.length) {
      fail(`${MISSING_API_FILE}: renders ${renderedRows.length} rows but the JSON has ${expectedRows.length}`);
    }
    const expectedByRank = new Map(expectedRows.map((row) => [Number(row.rank), row]));
    const seenRanks = new Set();
    for (const row of renderedRows) {
      const label = `${MISSING_API_FILE} row ${row.rank}`;
      const data = expectedByRank.get(row.rank);
      if (!data) {
        fail(`${label}: rendered on the page but not in the JSON`);
        continue;
      }
      seenRanks.add(Number(row.rank));
      if (row.host !== data.host) fail(`${label}: host ${row.host ?? "missing"} does not match JSON host ${data.host}`);
      const detection = data.detection ?? {};
      if (row.status !== String(detection.httpStatus)) fail(`${label}: data-status ${row.status ?? "missing"} does not match JSON ${detection.httpStatus}`);
      const date = readDateOf(detection);
      if (row.readDate !== date) fail(`${label}: data-read-date ${row.readDate ?? "missing"} does not match JSON ${date}`);
      if (row.demand !== String(data.demand?.hits)) fail(`${label}: data-demand ${row.demand ?? "missing"} does not match JSON ${data.demand?.hits}`);
      const answer = answerOf(data);
      if (row.answer !== answer) fail(`${label}: data-answer "${row.answer ?? ""}" does not match JSON-derived "${answer}"`);
      if (row.probe === null) {
        fail(`${label}: page has no Paths probed cell`);
        continue;
      }
      const record = probeRecord(detection);
      if (record.kind === "paths") {
        const expectedPaths = [...new Set(record.paths)].sort();
        const pagePaths = pathTokens(row.probe).sort();
        if (pagePaths.length !== expectedPaths.length || pagePaths.some((path, index) => path !== expectedPaths[index])) {
          fail(`${label}: page paths [${pagePaths.join(", ")}] do not match JSON [${expectedPaths.join(", ")}]`);
        }
        if (record.paths.length < 4 && /\bat these paths\b/i.test(row.answer ?? "")) {
          fail(`${label}: JSON records ${record.paths.length} probed path(s), so the answer cannot say "at these paths"`);
        }
      } else if (record.kind === "gate") {
        if (!/not probed/i.test(row.probe) || pathTokens(row.probe).length > 0) fail(`${label}: gate-only row must say "not probed" and claim no path`);
      } else if (record.kind === "unrecorded") {
        if (!/not recorded/i.test(row.probe) || pathTokens(row.probe).length > 0) fail(`${label}: row with no probe record must say "not recorded" and claim no path`);
      }
    }
    for (const data of expectedRows) {
      if (!seenRanks.has(Number(data.rank))) fail(`${MISSING_API_FILE}: row #${data.rank} (${data.host}) is in the JSON but not on the page`);
    }
    const allFour = expectedRows.length > 0 && expectedRows.every((row) => probeRecord(row.detection).paths.length === 4);
    if (!allFour && /four\s+(?:probed\s+)?paths/i.test(source)) {
      fail(`${MISSING_API_FILE}: claims "four probed paths" but the JSON does not record four paths on every row`);
    }
  } else {
    if (renderedRows.length === 0) fail(`${MISSING_API_FILE}: renders no rows`);
    for (const row of renderedRows) {
      const label = `${MISSING_API_FILE} row ${row.rank}`;
      if (!row.readDate || !/^\d{4}-\d{2}-\d{2}$/.test(row.readDate)) fail(`${label}: rendered row lacks its date read`);
      if (!row.answer || !ANSWER_RE.test(row.answer)) {
        fail(`${label}: answer "${row.answer ?? ""}" is not found / not found at <paths> on <date> / unknown`);
      }
      if ((row.status === "401" || row.status === "403") && row.answer !== "unknown") {
        fail(`${label}: HTTP ${row.status} gate must render unknown, not "${row.answer ?? ""}"`);
      }
      if (row.probe === null || row.probe.length === 0) fail(`${label}: rendered row has no Paths probed cell`);
      if (row.demand === undefined || row.demand === null) fail(`${label}: demand is not a number`);
      const paths = pathTokens(row.probe);
      if (/\bat these paths\b/i.test(row.answer ?? "") && paths.length !== 4) {
        fail(`${label}: answer says "at these paths" but the row names ${paths.length} path(s)`);
      }
    }
    const everyRowFour = renderedRows.length > 0 && renderedRows.every((row) => pathTokens(row.probe ?? "").length === 4);
    if (!everyRowFour && /four\s+(?:probed\s+)?paths/i.test(source)) {
      fail(`${MISSING_API_FILE}: claims "four probed paths" but at least one row does not render four paths`);
    }
  }
  if (!/domain-payer proxy/i.test(source)) fail(`${MISSING_API_FILE}: demand column is not labelled a domain-payer proxy`);
  if (/\bno demand\b/i.test(source)) fail(`${MISSING_API_FILE}: says "no demand"; a zero must be printed as zero`);

  // "no API" must name the probe/detection basis and at least one path in the same block.
  const checkNoApi = (blockText, where) => {
    for (const match of blockText.matchAll(/\bno\s+API\b(?!\s+key)/gi)) {
      const qualified = /\b(?:paths?|detection|probes?|probed)\b/i.test(blockText) && /\/[a-z]/i.test(blockText);
      if (!qualified) {
        fail(`${MISSING_API_FILE}: ${where} says "no API" without naming the probed paths near "${blockText.slice(match.index, match.index + 80).trim()}..."`);
      }
    }
  };
  for (const match of source.matchAll(/<(p|li|td|th|h1|h2|h3)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    checkNoApi(stripText(match[2]), `<${match[1].toLowerCase()}>`);
  }
  for (const match of source.matchAll(/<meta\b[^>]*content="([^"]*)"/gi)) {
    checkNoApi(match[1].replace(/&[^;]+;/g, " "), "meta");
  }
}
const sitemapSource = existsSync(join(SITE, "sitemap.xml")) ? read("sitemap.xml") : "";
if (!/<loc>https:\/\/intel402\.xyz\/missing-api<\/loc>/.test(sitemapSource)) {
  fail(`sitemap.xml: does not list ${MISSING_API_URL}`);
}
if (!existsSync(join(SITE, "llms.txt")) || !read("llms.txt").includes(MISSING_API_URL)) {
  fail(`llms.txt: does not list ${MISSING_API_URL}`);
}
if (!existsSync(join(SITE, "404.html")) || !/href="\/missing-api"/.test(read("404.html"))) {
  fail("404.html: does not link /missing-api");
}

// Report.
console.log(
  `intel402-site: ${htmlFiles.length} HTML pages, ${REQUIRED.size} required, ${internalLinks} internal links, ${pricedPages.length} price-bearing pages`,
);
console.log(`  prices: ${[...ROUTE_PRICES].map(([route, price]) => `${route} ${price}`).join(" · ")}`);
const pricedWithCurl = [...PRICE_PAGES.keys()].filter((url) => {
  const file = REQUIRED.get(url);
  return file !== undefined && html.has(file) && CURL_EXAMPLE.test(html.get(file) ?? "");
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

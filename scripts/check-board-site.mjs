#!/usr/bin/env node
/**
 * 402board.com site guard (#562).
 *
 * The site is not one page any more: it is a board, a seller list, seller cards, a method note, four trust pages, the
 * listing CTA and four machine files, served from the console Worker by host-scoped rewrites. Nothing compiles the
 * promises those files make, so this check does:
 *
 *   1. every required page exists as a route file, and the nav/chrome is on all of them;
 *   2. every internal `href`/`src` in the site's source resolves to a declared page, a machine file or a real asset;
 *   3. the drawn wordmark and favicon are the copied brand files, and the layout points at them;
 *   4. `/list` links the committed issue template, says a place cannot be bought, and carries the
 *      `no settlement attributed` promise; it has no backend form;
 *   5. `sitemap.xml`, `robots.txt`, `llms.txt` and `security.txt` all derive from the one page inventory and the one
 *      host, and the sitemap also lists the seller cards;
 *   6. no external font, CDN or script is loaded;
 *   7. the board's locked mechanics are present in the rendering: King + reign clock + dethrone bar, Daily Sprint since
 *      00:00 UTC, heat badges, a 20-line ticker, the method note above the board, and a Basescan link per row.
 *
 *   node scripts/check-board-site.mjs
 *
 * Exit 0 every page and machine surface agrees · 1 a problem · 2 the site directory is unreadable.
 * No network, so it runs in `ci-local` and in CI. The negative test is `scripts/check-board-site.test.mjs`.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = join(ROOT, "apps/console/src/app/board-site");
const COMPONENTS = join(ROOT, "apps/console/src/components/board-site");
const LIB = join(ROOT, "apps/console/src/lib");
const PUBLIC = join(ROOT, "apps/console/public");
const INVENTORY = join(LIB, "board-site.json");

/** Trust pages the row names, plus the home. Seller detail is dynamic and checked separately. */
const REQUIRED = ["/", "/scan", "/sellers", "/payers", "/members", "/liveness", "/x402helper", "/routes", "/method", "/about", "/status", "/terms", "/privacy", "/list", "/market", "/mcp"];
const MACHINE = ["/sitemap.xml", "/robots.txt", "/llms.txt", "/.well-known/security.txt", "/market.json", "/mcp-x402.json"];
/**
 * The free APIs the row names (#1173): the directory JSON (linked on the board and named in llms.txt) and /lists
 * (named in llms.txt and served as JSON on Accept; the board redirects /lists to paystage.xyz since #1157).
 */
const FREE_APIS = ["/directory.json", "/lists"];
/** The free API the board itself links; /lists belongs to paystage.xyz and must not be linked from board sources. */
const BOARD_LINKED_APIS = ["/directory.json"];
const BRAND = ["favicon.svg", "wordmark.svg", "mark-square.svg"];
const ISSUE_TEMPLATE = "https://github.com/base-buzz/paystage/issues/new?template=list-a-project.yml";

/** The canonical check accepts the metadata form used by dynamic pages. */
function sourceUsesCanonical(source) {
  return source.includes("canonical: boardUrl(");
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/**
 * Read every source the site is made of. Exported for the negative test, which mutates one entry so a guard that cannot
 * fail is visible as a test failure rather than assumed.
 */
export function loadSite(root = ROOT) {
  const app = join(root, "apps/console/src/app/board-site");
  const components = join(root, "apps/console/src/components/board-site");
  const lib = join(root, "apps/console/src/lib");
  const publicDir = join(root, "apps/console/public");
  const files = new Map();
  for (const full of [...walk(app), ...walk(components)]) {
    const rel = relative(root, full);
    if (/\.(?:tsx?|css|json)$/.test(full)) files.set(rel, readFileSync(full, "utf8"));
  }
  const inventory = JSON.parse(readFileSync(join(lib, "board-site.json"), "utf8"));
  const brand = new Map();
  for (const name of BRAND) {
    const full = join(publicDir, "board-brand", name);
    brand.set(name, existsSync(full) ? readFileSync(full, "utf8") : null);
  }
  const config = readFileSync(join(root, "apps/console/next.config.ts"), "utf8");
  const middleware = readFileSync(join(root, "apps/console/src/middleware.ts"), "utf8");
  const observatory = JSON.parse(readFileSync(join(lib, "market-observatory.generated.json"), "utf8"));
  const listingsSource = readFileSync(join(lib, "listings.ts"), "utf8");
  const listsPage = readFileSync(join(root, "apps/console/src/app/lists/page.tsx"), "utf8");
  return { root, files, inventory, brand, config, middleware, observatory, listingsSource, listsPage };
}

/**
 * The window phrases a description states, in days. A description that says "24 hours" is a
 * one-day window — not a phrase to ignore — and a bare "7d" or "7-day" is the seven-day window.
 * Exported so the negative test pins the comparison rather than trusting a regex in place.
 */
export function descriptionWindowDays(text) {
  const windows = new Set();
  const title = typeof text === "string" ? text : "";
  for (const match of title.matchAll(/(\d+)\s*[- ]?\s*(?:day|days|d)\b/gi)) windows.add(Number(match[1]));
  for (const match of title.matchAll(/(\d+)\s*[- ]?\s*(?:hour|hours|hr|hrs|h)\b/gi)) {
    const hours = Number(match[1]);
    if (hours % 24 === 0) windows.add(hours / 24);
    else windows.add(`${hours}-hour`);
  }
  return [...windows];
}

/** Failures, as sentences a reader can act on. Pure over the loaded site. */
export function evaluate(site) {
  const problems = [];
  const fail = (message) => problems.push(message);
  const page = (rel) => site.files.get(`apps/console/src/app/board-site/${rel}`) ?? site.files.get(`apps/console/src/components/board-site/${rel}`);

  const { inventory } = site;
  if (!inventory || !Array.isArray(inventory.pages)) {
    return ["board-site.json has no pages array"];
  }
  if (inventory.host !== "https://402board.com") fail(`inventory host is ${inventory.host}, expected https://402board.com`);

  const declared = new Set(inventory.pages.map((entry) => entry.path));
  for (const path of REQUIRED) {
    if (!declared.has(path)) fail(`required page ${path} is not in board-site.json`);
  }
  if (!inventory.sellerPattern || !inventory.sellerFile) fail("sellerPattern/sellerFile is missing from the inventory");
  if (!inventory.payeePattern || !inventory.payeeFile) fail("payeePattern/payeeFile is missing from the inventory");
  if (!inventory.payerPattern || !inventory.payerFile) fail("payerPattern/payerFile is missing from the inventory");

  // 1. Every page and machine file exists, and every page is advertised with metadata and a canonical URL.
  for (const entry of inventory.pages) {
    const full = join(APP, entry.file);
    if (!existsSync(full) || !statSync(full).isFile()) {
      fail(`page ${entry.path} is advertised but ${entry.file} does not exist`);
      continue;
    }
    const source = readFileSync(full, "utf8");
    if (!source.includes("canonical: boardUrl(")) fail(`page ${entry.path} does not set a canonical boardUrl()`);
    if (!source.includes(entry.title) && !/page\.title/.test(source)) {
      fail(`page ${entry.path} does not use its inventory title`);
    }
  }
  if (inventory.sellerPattern && inventory.sellerFile) {
    const full = join(APP, inventory.sellerFile);
    if (!existsSync(full)) fail(`seller page ${inventory.sellerPattern} has no route file at ${inventory.sellerFile}`);
  }
  if (inventory.payeePattern && inventory.payeeFile) {
    const full = join(APP, inventory.payeeFile);
    if (!existsSync(full)) fail(`payee page ${inventory.payeePattern} has no route file at ${inventory.payeeFile}`);
  }
  if (inventory.payerPattern && inventory.payerFile) {
    const full = join(APP, inventory.payerFile);
    if (!existsSync(full)) fail(`payer page ${inventory.payerPattern} has no route file at ${inventory.payerFile}`);
  }

  // 1b. The home meta description states the same window the market tab ranks (#1156).
  // The page's window is one constant (MARKET_WINDOW_DAYS) and the capture's own window must agree;
  // the description is read from the inventory the page's metadata actually renders.
  const homeEntry = inventory.pages.find((entry) => entry.path === "/");
  const homeSource = page("page.tsx") ?? "";
  if (!/description:\s*page\.description/.test(homeSource)) {
    fail("the home page metadata does not render the inventory description (page.description)");
  }
  const pageWindowMatch = String(site.listingsSource ?? "").match(/export const MARKET_WINDOW_DAYS\s*=\s*(\d+)/);
  const pageWindowDays = pageWindowMatch ? Number(pageWindowMatch[1]) : NaN;
  const observatoryWindow = String(site.observatory?.window ?? "");
  const observatoryWindowDays = Number(observatoryWindow.match(/\d+/)?.[0]);
  if (!Number.isFinite(pageWindowDays)) {
    fail("cannot read the page's ranking window from MARKET_WINDOW_DAYS in listings.ts");
  }
  if (!Number.isFinite(observatoryWindowDays)) {
    fail(`the observatory capture does not state a readable window: "${observatoryWindow}"`);
  }
  if (
    Number.isFinite(pageWindowDays) &&
    Number.isFinite(observatoryWindowDays) &&
    pageWindowDays !== observatoryWindowDays
  ) {
    fail(
      `the page ranks a ${pageWindowDays}-day window but the observatory capture states "${observatoryWindow}"`,
    );
  }
  const description = String(homeEntry?.description ?? "");
  const descriptionWindows = descriptionWindowDays(description);
  if (!description) {
    fail("the home page has no meta description in board-site.json");
  } else if (descriptionWindows.length === 0) {
    fail(`the home meta description states no window; the page ranks a ${pageWindowDays}-day window`);
  } else if (descriptionWindows.length > 1) {
    fail(
      `the home meta description states more than one window (${descriptionWindows.join(", ")}); it must match the page's ${pageWindowDays}-day window`,
    );
  } else if (Number.isFinite(pageWindowDays) && descriptionWindows[0] !== pageWindowDays) {
    fail(
      `the home meta description states a ${descriptionWindows[0]}-day window but the page ranks a ${pageWindowDays}-day window`,
    );
  }

  // #1291: every published route is browsable per host and in the full search, and both say published is not live/settled.
  if (!inventory.hostPattern || !inventory.hostFile) fail("hostPattern/hostFile is missing from the inventory");
  else if (!existsSync(join(APP, inventory.hostFile))) fail(`host page ${inventory.hostPattern} has no route file at ${inventory.hostFile}`);
  const routesPage = page("routes/page.tsx") ?? "";
  const hostPage = page(inventory.hostFile ?? "") ?? "";
  const explorer = page("RouteExplorer.tsx") ?? "";
  const routeLib = readFileSync(join(LIB, "board-routes.ts"), "utf8");
  if (!/ROUTE_PROVENANCE_NOTICE/.test(routesPage) || !/ROUTE_PROVENANCE_NOTICE/.test(hostPage)) {
    fail("the route views do not render ROUTE_PROVENANCE_NOTICE");
  }
  if (!/published route is not a live route and not a settled one/.test(routeLib)) {
    fail("board-routes.ts lost the published-is-not-live-or-settled sentence");
  }
  if (!/row\.date/.test(explorer) || !/sourceFile/.test(explorer) || !/data-route-source/.test(explorer)) {
    fail("a route row does not name its source file and date");
  }
  if (!/\/routes\?host=/.test(hostPage)) fail("the host page does not link to the filtered route view");
  if (!site.config.includes('boardRewrite("/host/:hostname"')) fail("next.config.ts has no 402board.com rewrite for host route pages");
  const market = page("MarketSections.tsx") ?? "";
  if (!/hasRouteHost\(row\.host\)[\s\S]{0,200}routeHostPath\(row\.host\)/.test(market)) {
    fail("the market row's published-routes link is not gated by hasRouteHost, so hosts outside the atlas get a 404");
  }

  // #1164: the payee page is a second dynamic card, addressed by payee rather than by host.
  if (inventory.payeePattern && inventory.payeeFile) {
    const full = join(APP, inventory.payeeFile);
    if (!existsSync(full)) fail(`payee page ${inventory.payeePattern} has no route file at ${inventory.payeeFile}`);
    else {
      const payeeSource = readFileSync(full, "utf8");
      if (!sourceUsesCanonical(payeeSource)) fail(`payee page ${inventory.payeePattern} does not set a canonical boardUrl()`);
      if (!/readPayeeProfile/.test(payeeSource)) fail("the payee page does not read the committed payee profile");
    }
  }

  // #606: every seller's page advertises a share card, and the card route really serves a PNG.
  const cardRoute = join(site.root, "apps/console/src/app/s/[host]/route.tsx");
  if (!existsSync(cardRoute)) {
    fail("share card route is missing: apps/console/src/app/s/[host]/route.tsx");
  } else {
    const card = readFileSync(cardRoute, "utf8");
    if (!/image\/png/.test(card) || !/ImageResponse/.test(card)) {
      fail("share card route does not serve a PNG drawn by ImageResponse");
    }
    const sellerPage = page(inventory.sellerFile ?? "") ?? "";
    if (!/openGraph/.test(sellerPage) || !/\/s\/\$\{[^}]+\}\.png/.test(sellerPage)) {
      fail("the seller page does not point its openGraph image at /s/<host>.png");
    }
  }
  for (const route of [
    "sitemap.xml/route.ts",
    "robots.txt/route.ts",
    "llms.txt/route.ts",
    "market.json/route.ts",
    ".well-known/security.txt/route.ts",
    "mcp-x402.json/route.ts",
  ]) {
    if (!existsSync(join(APP, route))) fail(`machine file route is missing: ${route}`);
  }
  for (const route of ["directory.json/route.ts", "lists.json/route.ts", "lists/page.tsx"]) {
    if (!existsSync(join(site.root, "apps/console/src/app", route))) {
      fail(`free API route is missing: apps/console/src/app/${route}`);
    }
  }

  // 2. The nav and the mandatory CTA are in the shared chrome, which the layout renders on every page.
  const layout = page("layout.tsx") ?? "";
  const chrome = page("BoardSiteChrome.tsx") ?? "";
  if (!/BoardSiteHeader/.test(layout) || !/BoardSiteFooter/.test(layout)) {
    fail("the board-site layout does not render the shared header and footer");
  }
  if (!/href="\/list"/.test(chrome) || !/Add your project/.test(chrome)) {
    fail('the shared header has no "Add your project" link to /list');
  }
  if (!/href="\/method"/.test(chrome)) fail("the shared footer does not link the method note");

  // 3. Internal links resolve to a declared page, a machine file or a real asset.
  const knownPages = new Set([...REQUIRED, ...MACHINE, ...FREE_APIS, ...declared]);
  const knownAsset = (path) => existsSync(join(PUBLIC, path.replace(/^\//, "")));
  let linkCount = 0;
  for (const [rel, source] of site.files) {
    if (!rel.endsWith(".tsx")) continue;
    for (const match of source.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
      let target = match[1].trim();
      if (!target || target.startsWith("#")) continue;
      if (/^(?:https?:|mailto:|tel:|data:|\/\/)/i.test(target)) continue;
      target = target.split("#")[0].split("?")[0];
      if (!target) continue;
      linkCount += 1;
      if (target.startsWith("/board-brand/")) {
        if (!knownAsset(target)) fail(`${rel}: missing brand asset ${target}`);
        continue;
      }
      if (target.startsWith("/seller/")) {
        const rest = target.slice("/seller/".length);
        if (rest === "[address]" || /^0x[0-9a-fA-F]{40}$/.test(rest)) continue;
        fail(`${rel}: seller link does not resolve -> ${target}`);
        continue;
      }
      if (target.startsWith("/p/")) {
        const rest = target.slice("/p/".length);
        if (
          rest === "[payee]" ||
          /^0x[0-9a-fA-F]{40}$/.test(rest) ||
          /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(rest)
        ) {
          continue;
        }
        fail(`${rel}: payee link does not resolve -> ${target}`);
        continue;
      }
      if (target.startsWith("/payer/")) {
        const rest = target.slice("/payer/".length);
        if (rest === "[address]" || /^0x[0-9a-fA-F]{40}$/.test(rest)) continue;
        fail(`${rel}: payer link does not resolve -> ${target}`);
        continue;
      }
      if (!knownPages.has(target)) fail(`${rel}: dead internal link -> ${target}`);
    }
  }
  if (linkCount === 0) fail("no internal links were found — the site tree looks unreadable");

  // 4. The brand files are the copied SVG masters, and the layout uses them.
  for (const name of BRAND) {
    const content = site.brand.get(name);
    if (!content) {
      fail(`public/board-brand/${name} is missing`);
      continue;
    }
    if (!/<svg[\s>]/.test(content)) fail(`public/board-brand/${name} is not an SVG`);
    if (!content.includes("M12 10a2")) fail(`public/board-brand/${name} does not carry the fingerprint paths`);
  }
  if ((site.brand.get("favicon.svg") ?? "").includes("<text")) fail("favicon.svg contains text — it must be the mark alone");
  if (!/board-brand\/favicon\.svg/.test(layout)) fail("the layout does not point at the drawn favicon");
  if (!/board-brand\/wordmark\.svg/.test(chrome)) fail("the header does not use the drawn wordmark");

  // 5. /list: the template, the promise, and no backend.
  const listPage = page("list/page.tsx") ?? "";
  const listForm = page("ListIssueForm.tsx") ?? "";
  if (!listPage.includes(ISSUE_TEMPLATE)) fail("/list does not link the committed issue template");
  if (!/cannot be bought/i.test(listPage)) fail('/list is missing the sentence "a place cannot be bought"');
  if (!/no settlement attributed/i.test(listPage)) fail("/list does not state that a new origin reads no settlement attributed");
  if (/\bmethod\s*=\s*["']post["']/i.test(`${listPage}\n${listForm}`)) fail("/list has a POST form — submission must be a GitHub issue");
  if (/\baction\s*=/.test(`${listPage}\n${listForm}`)) fail("/list has a form action — it must not post to a backend");
  if (/\bfetch\s*\(/.test(`${listPage}\n${listForm}`)) fail("/list calls fetch() — there is no backend");
  if (!/issueTemplate/.test(listForm)) fail("the list form does not prefill from the issue template constant");

  // 5b. #1157: the deny-list page is PayStage's, not the board's. The board must not advertise or link it, the old
  // board URL must permanently redirect to the page on paystage.xyz, and that destination must link back to the board.
  if (declared.has("/lists")) fail("board-site.json still lists /lists — the deny-list page belongs on paystage.xyz");
  for (const entry of inventory.pages) {
    if (entry.path === "/lists" || (entry.navLabel && /\blists\b/i.test(entry.navLabel))) {
      fail(`the board inventory still advertises /lists as ${entry.path} (${entry.navLabel ?? "unlabelled"})`);
    }
  }
  for (const [rel, source] of site.files) {
    if (/\.(?:tsx?|json)$/.test(rel) && /href=["']\/lists(?:[/"'])/.test(source)) {
      fail(`${rel}: links to /lists, which now belongs on paystage.xyz`);
    }
  }
  const listsRedirect = site.config.match(/source:\s*"\/lists"[\s\S]{0,400}?statusCode:\s*301/)?.[0] ?? "";
  if (!listsRedirect) {
    fail("next.config.ts has no 402board.com /lists redirect — the board host still renders the PayStage page");
  } else {
    if (!/has:\s*\[\s*\{\s*type:\s*"host",\s*value:\s*BOARD_HOST\s*\}\s*\]/.test(listsRedirect)) {
      fail("the /lists redirect is not scoped to the 402board.com host");
    }
    if (!/destination:\s*"https:\/\/paystage\.xyz\/lists"/.test(listsRedirect)) {
      fail("the /lists redirect does not point at https://paystage.xyz/lists");
    }
    if (!/statusCode:\s*301/.test(listsRedirect)) fail("the /lists redirect is not a 301");
  }
  if (!/href=["']https:\/\/402board\.com\/?"/.test(site.listsPage ?? "")) {
    fail("paystage.xyz/lists does not link back to 402board.com");
  }

  // 5c. #1159: `/sellers` is the public seller table on the board host. A header nav link to a page that is hidden from the
  // sitemap/robots hands a crawler a URL the machine files disown, so a nav entry may not be `indexable: false`.
  for (const entry of inventory.pages) {
    if (entry.navLabel !== null && entry.indexable === false) {
      fail(
        `page ${entry.path} is in the header nav but hidden from the sitemap/robots (indexable: false) — a nav link must not point at a page crawlers are told to skip`,
      );
    }
  }
  const sellersEntry = inventory.pages.find((entry) => entry.path === "/sellers");
  if (!sellersEntry || sellersEntry.indexable === false) {
    fail("the public seller list /sellers is hidden from the sitemap/robots — it answers anonymously on 402board.com (#1159)");
  }

  // 5d. The data marketplace (#1172): the directory states who takes the money, the gate, and each
  // discovery file's state; the JSON endpoint is served from the same reader.
  const marketPage = page("market/page.tsx") ?? "";
  const marketView = page("MarketplaceListings.tsx") ?? "";
  const marketRoute = readFileSync(join(site.root, "apps/console/src/app/board-site/market.json/route.ts"), "utf8");
  if (!/CUSTODY_STATEMENT/.test(marketPage) || !/LISTING_MEANING/.test(marketPage)) {
    fail("/market does not carry the listing meaning and the custody statement");
  }
  if (!/Who takes the money/.test(marketView)) fail("MarketplaceListings.tsx does not state who takes the money");
  if (!/000 board|402board takes no custody/.test(marketPage) && !/402board takes no custody/.test(marketView)) {
    fail("the marketplace rows do not say 402board takes no custody");
  }
  if (!/discovery/.test(marketView) || !/not published/.test(marketView)) {
    fail("the marketplace rows do not show each discovery file with its not-published state");
  }
  if (!/readMarketListings/.test(marketRoute) || !/marketplacePayload/.test(marketRoute)) {
    fail("/market.json does not read the directory and serve marketplacePayload()");
  }
  if (!/readMarketListings/.test(marketPage)) fail("/market does not read the marketplace directory");

  // 6. Machine files agree on one host and one page inventory.
  const robot = page("robots.txt/route.ts") ?? "";
  const sitemap = page("sitemap.xml/route.ts") ?? "";
  const llms = page("llms.txt/route.ts") ?? "";
  const security = page(".well-known/security.txt/route.ts") ?? "";
  if (!/Sitemap:\s*\$\{BOARD_SITE\.host\}\/sitemap\.xml/.test(robot)) {
    fail("robots.txt does not declare the sitemap on BOARD_SITE.host");
  }
  if (!/BOARD_PAGES/.test(sitemap) || !/sellerPath/.test(sitemap) || !/boardUrl\(/.test(sitemap)) {
    fail("sitemap.xml does not derive from BOARD_PAGES/boardUrl and does not include seller cards");
  }
  if (!/BOARD_PAGES/.test(llms) || !/boardUrl\(/.test(llms)) fail("llms.txt does not list the page inventory");
  if (!/settlements, not HTTP calls/.test(llms)) fail("llms.txt does not state settlements, not HTTP calls");
  if (!/Canonical: https:\/\/402board\.com\/\.well-known\/security\.txt/.test(security)) {
    fail("security.txt does not name its 402board.com canonical URL");
  }
  for (const entry of inventory.pages) {
    if (!entry.title) fail(`page ${entry.path} has no title for the sitemap/llms inventory`);
  }

  // The clean URLs are host-scoped rewrites, not a second deployment. Every advertised page needs its mapping or
  // 402board.com would serve a PayStage 404 for a page the sitemap lists.
  for (const entry of inventory.pages) {
    if (!site.config.includes(`boardRewrite("${entry.path}"`)) {
      fail(`next.config.ts has no 402board.com rewrite for ${entry.path}`);
    }
  }
  if (!site.config.includes("boardRewrite(\"/seller/:address\"")) {
    fail("next.config.ts has no 402board.com rewrite for seller cards");
  }
  if (!site.config.includes("boardRewrite(\"/p/:payee\"")) {
    fail("next.config.ts has no 402board.com rewrite for payee pages");
  }
  if (!site.config.includes("boardRewrite(\"/payer/:address\"")) {
    fail("next.config.ts has no 402board.com rewrite for payer cards");
  }
  for (const machine of MACHINE) {
    if (!site.config.includes(`boardRewrite("${machine}"`)) {
      fail(`next.config.ts has no 402board.com rewrite for ${machine}`);
    }
  }
  if (!/BOARD_HOSTS\.has\(host\)/.test(site.middleware)) {
    fail("middleware does not leave board hosts untouched, so PayStage's markdown/x402 rewrites could answer for 402board");
  }

  // 6b. The free APIs the row names (#1173): llms.txt names both, the board links directory.json, and /lists
  // negotiates JSON before the board-host fallthrough (#1157 moved the /lists page to paystage.xyz).
  const boardSources = [...site.files.entries()].filter(([rel]) => rel.endsWith(".tsx")).map(([, source]) => source).join("\n");
  for (const api of FREE_APIS) {
    if (!llms.includes(`boardUrl("${api}")`)) fail(`llms.txt does not name ${api}`);
  }
  for (const api of BOARD_LINKED_APIS) {
    if (!boardSources.includes(`href="${api}"`)) fail(`the board does not link ${api}`);
  }
  if (!/Accept:\s*application\/json/.test(llms)) fail("llms.txt does not say /lists answers JSON on Accept: application/json");
  if (!/wantsListsJson/.test(site.middleware) || !/url\.pathname = "\/lists\.json"/.test(site.middleware)) {
    fail("middleware does not negotiate /lists to /lists.json on Accept: application/json");
  }
  const boardFallthrough = site.middleware.indexOf("if (BOARD_HOSTS.has(host)) return NextResponse.next();");
  if (boardFallthrough < 0) {
    fail("middleware does not leave board hosts untouched, so /lists JSON negotiation cannot be checked before it");
  } else if (site.middleware.indexOf("wantsListsJson({") >= boardFallthrough) {
    fail("the /lists JSON negotiation sits after the board-host fallthrough, so 402board.com/lists would not negotiate");
  }

  // 7. No external font, CDN or script, and no tracking.
  const EXTERNAL = /fonts\.googleapis|fonts\.gstatic|cdn\.|unpkg|jsdelivr|googletagmanager|google-analytics|@import\s+url\(/i;
  for (const [rel, source] of site.files) {
    if (/\.(?:tsx?|css|json)$/.test(rel) && EXTERNAL.test(source)) {
      fail(`${rel}: loads an external font/CDN/tracker`);
    }
    if (/<script[\s>]/i.test(source)) fail(`${rel}: contains a <script> tag`);
    if (/\bsrc="(?:https?:)?\/\//i.test(source)) fail(`${rel}: loads a remote resource`);
  }

  // 8. The board's locked mechanics are rendered by the site, from the model.
  const sections = page("BoardSections.tsx") ?? "";
  const home = page("page.tsx") ?? "";
  const stylesheet = site.files.get("apps/console/src/app/board-site/board-site.css") ?? "";
  for (const token of ["BOARD_METHOD_SUMMARY", "formatDuration(king.reignMs)", "board-bar-fill"]) {
    if (!sections.includes(token)) fail(`BoardSections.tsx is missing ${token}`);
  }
  // #1093 moved the probe tab's figures into ProbeTabContent (BoardSections.tsx) so the tab can carry its
  // source legend above them; the page must render that content and the content must render every figure.
  if (!home.includes("<ProbeTabContent")) fail("the board page does not render the probe tab content");
  for (const token of ["KingCard", "SprintCard", "BoardTable", "Ticker", "BoardMethodNote", "Coverage"]) {
    if (!sections.includes(token)) fail(`ProbeTabContent does not render ${token}`);
  }
  // #1278: our free index and x402scan's measured paid toll are published together, dated and with the method.
  if (!home.includes("<DiscoveryToll")) fail("the board page does not render DiscoveryToll beside the free-index line");
  const toll = page("DiscoveryToll.tsx") ?? "";
  for (const token of ["Our index is free to read", "eth_getLogs", "toll on the discovery step"]) {
    if (!toll.includes(token)) fail(`DiscoveryToll.tsx is missing the copy token ${token}`);
  }
  if (/\b(?:dead|failing|inactive|abandoned)\b/i.test(toll)) {
    fail("DiscoveryToll.tsx calls the paid-read model a cause-of-death word");
  }
  if (/opening three days|three-day-old|three days old/i.test(toll)) {
    fail("DiscoveryToll.tsx treats the short window as the opening days");
  }
  if (!llms.includes("eth_getLogs") || !/toll on the discovery step/i.test(llms)) {
    fail("llms.txt does not carry the measured toll and its discovery-step statement");
  }
  try {
    const tollRecord = JSON.parse(readFileSync(join(site.root, "apps/console/src/lib/x402scan-toll.json"), "utf8"));
    if (tollRecord.windowDays !== 180) fail("x402scan-toll.json does not measure the 180-day window");
    if (!/eth_getLogs/.test(tollRecord.method ?? "")) fail("x402scan-toll.json does not name eth_getLogs");
    if (!/^0x[0-9a-fA-F]{40}$/.test(tollRecord.payTo ?? "")) fail("x402scan-toll.json does not carry one payTo address");
  } catch (error) {
    fail(`x402scan-toll.json is unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  // #1158: the Season 1 header block closed with no ranked seller and was removed from the board; the game keeps its
  // own host (the402pump.fun), so an empty season must not hold the board's most valuable space again.
  if (/<SeasonCard\b/.test(home) || /\bboard-season\b/.test(home)) {
    fail("the board page renders the season/arena block — the game lives on its own host");
  }
  if (!/since 00:00 UTC/.test(sections)) fail("the Daily Sprint does not state its 00:00 UTC window");
  if (!/HEATING UP/.test(sections) || !/PARABOLIC/.test(sections)) fail("the heat badges are missing");
  if (!/BASESCAN_TX\(row\.lastTx\)/.test(sections)) fail("a ranked row is not linked to its own settlement on Basescan");
  // #1074: the doorway must be one click from the landing page, and it must not replace the ranking.
  if (!home.includes('href="/scan"')) fail("the board landing page does not link to /scan");
  if (!/@media \(max-width: 860px\)/.test(stylesheet) || !/@media \(max-width: 560px\)/.test(stylesheet)) {
    fail("board-site.css has no narrow-screen blocks for the 375/768 widths");
  }

  // 9. The header carries one quotable figure with its as-of, window, n and coverage (#1156).
  const headers = [...homeSource.matchAll(/<header[\s\S]*?<\/header>/g)].map((match) => match[0]);
  if (!headers.some((header) => /<HeadlineFigure\b/.test(header))) {
    fail("the home page header does not render HeadlineFigure — the one figure is not at the top");
  }
  const headline = page("HeadlineFigure.tsx") ?? "";
  if (!headline) fail("the board-site HeadlineFigure component is missing");
  for (const token of [
    "data-headline-figure",
    "PAYEE_CLUSTERS",
    "income7dUsd.totalUsd",
    "snapshot.at",
    "snapshot.window",
    "snapshot.withPayee",
    "snapshot.providers",
    "market.summary.withKnownPayee",
    "market.summary.ranked",
  ]) {
    if (!headline.includes(token)) fail(`HeadlineFigure.tsx is missing ${token}`);
  }
  // 10. Every seller row shows the three discovery files, their separate price/payee facts, an explicit
  //    "not published" state, and a payee source (#1165).
  const sellersPage = page("sellers/page.tsx") ?? "";
  const sellerCardPage = page(inventory.sellerFile ?? "") ?? "";
  const discovery = page("SellerDiscovery.tsx") ?? "";
  if (!/<\s*SellerDiscovery\b/.test(sellersPage) || !/sellerDiscovery\(/.test(sellersPage)) {
    fail("the seller list does not render SellerDiscovery for each row");
  }
  if (!/not published/.test(sellersPage) || !/NOT_PUBLISHED_LABEL/.test(discovery)) {
    fail("a missing discovery file is not shown as `not published`");
  }
  for (const token of ["numeric price:", "payee:", "Payee (source)"]) {
    if (!discovery.includes(token)) fail(`SellerDiscovery.tsx is missing ${token}`);
  }
  if (!/SellerDiscovery/.test(sellerCardPage) || !/discovery-heading/.test(sellerCardPage)) {
    fail("the seller card does not show the discovery files section");
  }
  if (!/\.bs-discovery/.test(stylesheet)) fail("board-site.css has no discovery-row styles");

  // 11. #1163: the refund convention is rendered on the seller card and the seller list, and the fallback
  // wording is the exact `not published` — never a blank and never "no refunds".
  const refundComponent = page("RefundTerm.tsx") ?? "";
  const refundLibPath = join(site.root, "apps/console/src/lib/refund-terms.ts");
  const refundLib = existsSync(refundLibPath) ? readFileSync(refundLibPath, "utf8") : "";
  if (!/RefundTermSection/.test(sellerCardPage)) fail("the seller card does not render RefundTermSection");
  if (!/refundTermForHost/.test(sellerCardPage) || !/REFUND_TERMS/.test(sellerCardPage)) {
    fail("the seller card does not read the committed refund-term snapshot");
  }
  if (!/RefundTermInline/.test(sellersPage) || !/refundTermForHost/.test(sellersPage)) {
    fail("the seller list does not render a refund term for each seller");
  }
  if (!/refundProbeSentence/.test(sellersPage)) fail("the seller list does not state the refund probe population");
  if (!/REFUND_TERM_NOT_PUBLISHED/.test(refundComponent)) fail("RefundTerm.tsx does not use the not-published fallback");
  if (!/data-refund-term="not-published"/.test(refundComponent)) fail("RefundTerm.tsx has no not-published branch to test");
  if (!/data-refund-term="published"/.test(refundComponent)) fail("RefundTerm.tsx has no published branch to test");
  if (!/REFUND_TERM_NOT_PUBLISHED\s*=\s*"not published"/.test(refundLib)) {
    fail('refund-terms.ts does not define REFUND_TERM_NOT_PUBLISHED = "not published"');
  }
  if (!/unsecured/i.test(refundComponent)) fail("RefundTerm.tsx does not label the promise unsecured");
  if (!/\.bs-seller-refund/.test(stylesheet)) fail("board-site.css has no style for the refund line");

  return problems;
}

export function main() {
  if (!existsSync(APP) || !statSync(APP).isDirectory()) {
    console.error(`check-board-site: cannot read ${APP}`);
    process.exit(2);
  }
  let site;
  try {
    site = loadSite(ROOT);
  } catch (error) {
    console.error(`check-board-site: cannot read the site inventory — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  const problems = evaluate(site);
  if (problems.length > 0) {
    console.error("check-board-site: FAIL");
    for (const message of problems.slice(0, 30)) console.error(`  - ${message}`);
    if (problems.length > 30) console.error(`  … and ${problems.length - 30} more`);
    process.exit(1);
  }
  console.log(
    "check-board-site: ok — required pages, internal links, brand assets, /list promise, machine files and the locked board mechanics all agree",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

#!/usr/bin/env node
/**
 * Every path 402board.com serves has a rewrite and a page behind it — and the two lists agree (#572).
 *
 * `apps/console/next.config.ts` maps the board host's paths onto `app/board-site`. Nothing checked that mapping: delete one `boardRewrite(...)` line
 * and the domain 404s while `paystage.xyz/board` keeps answering 200, so the breakage is confined to the host nobody opens during CI. This is a
 * static check — it reads the config and the filesystem, so it catches the drift in a second and needs no server.
 *
 *   node scripts/check-board-hosts.mjs            # exit 0 the table and the pages agree · 10 they do not · 2 unreadable
 *
 * What it does NOT prove: that Pages/Workers actually serves them. That needs the deployed host, and `check-board-site` covers the page content.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const CONFIG = join(ROOT, "apps/console/next.config.ts");
const APP = join(ROOT, "apps/console/src/app/board-site");

if (!existsSync(CONFIG) || !existsSync(APP)) {
  console.error("board-hosts: next.config.ts or app/board-site is missing");
  process.exit(2);
}

const config = readFileSync(CONFIG, "utf8");

/** `boardRewrite("/sellers", `${BOARD_PREFIX}/sellers`)` → both halves, unquoted. */
const rewrites = [...config.matchAll(/boardRewrite\(\s*"([^"]+)"\s*,\s*(?:`\$\{BOARD_PREFIX\}([^`]*)`|"([^"]*)")\s*\)/g)]
  .map((m) => ({ source: m[1], page: (m[2] ?? m[3] ?? "").replace(/^\//, "") }));

const problems = [];

if (rewrites.length === 0) problems.push("no boardRewrite(...) lines found — the board host has no mapping at all");

/**
 * A rewrite must have a page behind it: `/sellers` → `app/board-site/sellers/page.tsx`, `/seller/:address` → `board-site/seller/[address]`,
 * and a machine file is just a file at that path.
 */
const exists = (page) => {
  if (page === "") return true;
  const dynamic = page.replace(/:([A-Za-z]+)/g, "[$1]");
  return existsSync(join(APP, page, "page.tsx")) || existsSync(join(APP, dynamic, "page.tsx")) || existsSync(join(APP, page));
};

for (const r of rewrites) {
  if (!exists(r.page)) problems.push(`${r.source}: rewrite points at ${r.page || "(root)"}, which has no page`);
}

/**
 * And the other direction: a page nobody can reach is dead weight that looks maintained.
 *
 * `app/board-site` also holds shared files (`layout.tsx`, the stylesheet, the machine files), so the comparison is against the directories that
 * look like routes rather than every entry.
 */
const NOT_ROUTES = new Set([".well-known"]);
const ROUTE_DIRS = readdirSync(APP, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !NOT_ROUTES.has(d.name))
  .map((d) => d.name);
const routed = new Set(rewrites.map((r) => r.page.split("/")[0]));
for (const dir of ROUTE_DIRS) {
  if (!routed.has(dir)) problems.push(`app/board-site/${dir} has no rewrite — the page exists but nothing on the board host can reach it`);
}

/** The host must be the apex and www; a rewrite bound to `www` alone silently misses every apex request. */
if (!/BOARD_HOST\s*=\s*"402board\.com"/.test(config)) problems.push("BOARD_HOST is not 402board.com — the rewrites are bound to a different host");
if (!/www\.402board\.com|`www\.\$\{BOARD_HOST\}`/.test(config)) problems.push("www is not redirected to the apex");

if (problems.length) {
  console.error(`board-hosts: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(10);
}

console.log(`board-hosts: ${rewrites.length} rewrite(s) each have a page, every board page is reachable, apex and www both mapped`);

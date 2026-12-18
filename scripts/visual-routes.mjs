#!/usr/bin/env node
/**
 * The routes the visual baseline covers: every admin route and every paystage.xyz property route.
 *
 * Other hosts served by the same Worker (`402board.com`, `the402pump.fun`) are their own properties and
 * are not in this paystage.xyz baseline. Dynamic segments use a committed, stable sample so the same
 * screenshot can be compared tomorrow.
 */
import { readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const APP_ROOT = join(REPO_ROOT, "apps/console/src/app");

export const VIEWPORTS = [
  { name: "desktop", width: 1624, height: 1050 },
  { name: "mobile", width: 390, height: 844 },
];

const OTHER_PROPERTY_PREFIXES = ["arena", "board", "board-site"];

function walkPages(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkPages(full, out);
    else if (entry.name === "page.tsx") out.push(full);
  }
  return out;
}

function normalisePath(segments) {
  const path = `/${segments.join("/")}`;
  return path === "/" ? "/" : path.replace(/\/$/, "");
}

function samplePath(path) {
  return path
    .replace(/:idea\b/g, "courts-dockets")
    .replace(/\[idea\]/g, "courts-dockets")
    .replace(/\[serial\]/g, "vch-demo")
    .replace(/\[host\]/g, "example.com")
    .replace(/\[address\]/g, "0x1111111111111111111111111111111111111111")
    .replace(/\[id\]/g, "11111111-1111-4111-8111-111111111111")
    .replace(/\[slug\]/g, "before-you-pay-an-x402-seller")
    .replace(/\[\.\.\.[^\]]+\]/g, "docs/plan/master-plan.md");
}

export function slugFor(path) {
  const clean = path === "/" ? "root" : path.replace(/^\/+/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
  return clean || "root";
}

/** Derive both route groups from the App Router tree, preserving route-group membership. */
export function deriveVisualRoutes(root = APP_ROOT) {
  const routes = [];
  for (const file of walkPages(root)) {
    const rel = relative(root, file).split("\\").join("/");
    const parts = rel.split("/");
    parts.pop(); // page.tsx
    const admin = parts[0] === "(admin)";
    const segments = parts.filter((part) => !(part.startsWith("(") && part.endsWith(")")));
    const path = normalisePath(segments);
    if (!admin && OTHER_PROPERTY_PREFIXES.some((prefix) => segments[0] === prefix)) continue;
    const host = admin ? "admin.paystage.xyz" : "paystage.xyz";
    const group = admin ? "admin" : "paystage";
    const concrete = samplePath(path);
    routes.push({
      id: `${group}${path === "/" ? "-root" : `-${slugFor(concrete)}`}`,
      group,
      host,
      path: concrete,
      source: `apps/console/src/app/${rel}`,
    });
  }
  // The admin host's `/` is a middleware rewrite to /dashboard (main #1134); keep it covered so the rewrite cannot silently regress.
  if (!routes.some((r) => r.group === "admin" && r.path === "/")) {
    routes.push({
      id: "admin-root",
      group: "admin",
      host: "admin.paystage.xyz",
      path: "/",
      source: "apps/console/src/middleware.ts → apps/console/src/app/(admin)/dashboard/page.tsx",
    });
  }
  // The admin door is the public /signin page mounted on the admin host too.
  if (!routes.some((r) => r.group === "admin" && r.path === "/signin")) {
    routes.push({
      id: "admin-signin",
      group: "admin",
      host: "admin.paystage.xyz",
      path: "/signin",
      source: "apps/console/src/app/signin/page.tsx",
    });
  }
  return routes.sort((a, b) => `${a.group} ${a.path}`.localeCompare(`${b.group} ${b.path}`));
}

export function baselineFilename(route, viewport) {
  return `${route.group}/${slugFor(route.path)}__${viewport.width}x${viewport.height}.png`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const routes = deriveVisualRoutes();
  console.log(`${routes.length} route(s) · ${routes.length * VIEWPORTS.length} baseline image(s)`);
  for (const r of routes) console.log(`${r.group.padEnd(8)} ${r.host}${r.path}  (${r.source})`);
}

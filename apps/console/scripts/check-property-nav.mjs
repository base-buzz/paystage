#!/usr/bin/env node
/**
 * The property nav guard (#1259).
 *
 * Every host in the middleware host map is fetched from a built app, and its rendered nav is read the way a visitor
 * reads it: a nav link must stay on that host, except the one attested attribution link a property declares
 * (mint402's "PayStage" link back to paystage.xyz). The inversion is checked too: a host that did not opt in must
 * render no shared header at all.
 *
 * For an opted-in property, the guard also fetches every path its nav names (`/operators`, `/console`, …), so a
 * destination cannot carry a second header or a cross-host nav of its own — and it fails if a configured destination
 * is missing from the rendered header.
 *
 *   node scripts/check-property-nav.mjs --base http://127.0.0.1:3007
 *   node scripts/check-property-nav.mjs --start            # spawns `next start` on a free port
 *
 * Exit 0 clean · 1 at least one problem · 2 unreadable registry/build or server failure.
 *
 * Before the fix this guard tripped on mint402.xyz: 7 of 7 primary nav links pointed at https://paystage.xyz. The
 * regression test (`tests/property-nav.test.ts`) keeps that pre-fix page as a negative fixture.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY_PATH = join(APP_DIR, "src", "lib", "properties.json");

export function loadRegistry(file = REGISTRY_PATH) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (!raw || typeof raw.hosts !== "object" || typeof raw.properties !== "object") {
    throw new Error("properties.json has no hosts/properties objects");
  }
  return { hosts: raw.hosts, properties: raw.properties };
}

export function normalizeHost(host) {
  return String(host ?? "").trim().toLowerCase().replace(/:\d+$/, "");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(value) {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] === "#") {
      const code = entity[1]?.toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function textOf(html) {
  return decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function attr(attrs, name) {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!match) return null;
  return decode(match[2] ?? match[3] ?? match[4] ?? "");
}

function anchorsIn(block, where) {
  const links = [];
  for (const match of block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(match[1], "href");
    if (!href) continue;
    links.push({
      href,
      text: textOf(match[2]),
      marker: attr(match[1], "data-attribution"),
      where,
    });
  }
  return links;
}

/** All anchors inside a rendered `<header>` or `<nav>` block, deduplicated in order. */
export function extractNavLinks(html) {
  const seen = new Set();
  const links = [];
  const blocks = [];
  for (const match of html.matchAll(/<header\b[^>]*>([\s\S]*?)<\/header>/gi)) {
    blocks.push({ where: "header", body: match[1] });
  }
  for (const match of html.matchAll(/<nav\b[^>]*>([\s\S]*?)<\/nav>/gi)) {
    blocks.push({ where: "nav", body: match[1] });
  }
  for (const block of blocks) {
    for (const link of anchorsIn(block.body, block.where)) {
      const key = `${link.href}\u0000${link.text}\u0000${link.marker ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push(link);
    }
  }
  return links;
}

/** Anchors in the shared site header only (`<header class="site-header">`). */
export function extractSharedHeaderLinks(html) {
  const links = [];
  for (const match of html.matchAll(/<header\b([^>]*)>([\s\S]*?)<\/header>/gi)) {
    if (!/\bclass\s*=\s*("([^"]*\bsite-header\b[^"]*)"|'([^']*\bsite-header\b[^']*)'|\([^)]*\bsite-header\b[^)]*\))/i.test(match[1])) continue;
    links.push(...anchorsIn(match[2], "header"));
  }
  return links;
}

/** Whether the page rendered the shared site header at all. */
export function hasSharedHeader(html) {
  return /<header\b[^>]*\bclass\s*=\s*("[^"]*\bsite-header\b[^"]*"|'[^']*\bsite-header\b[^']*')/i.test(html ?? "");
}

function attributionMatches(target, link, attribution) {
  if (!attribution) return false;
  let expected;
  try {
    expected = new URL(attribution.href);
  } catch {
    return false;
  }
  if (target.hostname.toLowerCase() !== expected.hostname.toLowerCase()) return false;
  if (target.pathname !== expected.pathname) return false;
  if (link.text !== attribution.label) return false;
  if (attribution.marker && link.marker !== attribution.marker) return false;
  return true;
}

/** Offender links among extracted links that leave `host` without an attested attribution. */
export function findCrossHostLinks(links, host, attribution = null) {
  const expected = normalizeHost(host);
  const offenders = [];
  for (const link of links) {
    const href = link.href.trim();
    if (!href || href.startsWith("#")) continue;
    if (/^(mailto|tel|javascript|data):/i.test(href)) continue;
    let target;
    try {
      target = new URL(href, `https://${expected}/`);
    } catch {
      continue;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") continue;
    if (target.hostname.toLowerCase() === expected) continue;
    if (attributionMatches(target, link, attribution)) continue;
    offenders.push(link);
  }
  return offenders;
}

/**
 * Pure page checker — exported so the regression test can feed it the pre-fix mint402 page and watch it fail.
 * `scope: "all"` reads every header/nav anchor (mint402's site-wide rule); `"shared"` reads the shared header only.
 */
export function evaluatePage({ registry, host, status, html, scope = "shared" }) {
  const key = normalizeHost(host);
  const entry = registry.hosts[key];
  const problems = [];
  let headerLinks = 0;
  let crossHostLinks = 0;
  const attestedLinks = [];

  if (!entry) {
    return { problems: [`${key}: host is not in the property host map`], headerLinks, crossHostLinks, attestedLinks };
  }
  if (status >= 500) {
    return { problems: [`${key}: server answered HTTP ${status}`], headerLinks, crossHostLinks, attestedLinks };
  }
  if (status >= 300 && status < 400) {
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }

  const shared = extractSharedHeaderLinks(html ?? "");
  const renderedShared = hasSharedHeader(html ?? "");
  if (entry.sharedNav && !renderedShared) {
    problems.push(`${key}: opts into the shared nav but rendered no <header class="site-header"> (HTTP ${status})`);
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }
  if (!entry.sharedNav && renderedShared) {
    problems.push(`${key}: rendered the shared nav without opting in (HTTP ${status})`);
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }
  if (!renderedShared) return { problems, headerLinks, crossHostLinks, attestedLinks };

  const config = registry.properties[entry.property];
  if (entry.sharedNav && !config) {
    problems.push(`${key}: opts into the shared nav but property "${entry.property}" has no nav config`);
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }
  const attribution = config?.attribution ?? null;
  const links = scope === "all" ? extractNavLinks(html ?? "") : shared;

  for (const anchor of links) {
    const href = anchor.href.trim();
    if (!href || href.startsWith("#")) continue;
    if (/^(mailto|tel|javascript|data):/i.test(href)) continue;
    headerLinks += 1;
    let target;
    try {
      target = new URL(href, `https://${key}/`);
    } catch {
      problems.push(`${key}: unreadable nav href "${href}"`);
      continue;
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      problems.push(`${key}: nav link "${anchor.text || href}" uses ${target.protocol}`);
      continue;
    }
    if (target.hostname.toLowerCase() === key) continue;

    crossHostLinks += 1;
    if (attributionMatches(target, anchor, attribution)) {
      attestedLinks.push(href);
    } else {
      problems.push(
        `${key}: nav link "${anchor.text || href}" points at ${href} — leaves the host and is not the attested ${attribution ? `"${attribution.label}" (${attribution.href})` : "brand"} link`,
      );
    }
  }

  return { problems, headerLinks, crossHostLinks, attestedLinks };
}

function requestPage(base, host, path = "/", timeoutMs = 20_000) {
  const url = new URL(base);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolvePromise, reject) => {
    const req = request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path,
        method: "GET",
        headers: {
          host,
          accept: "text/html,application/xhtml+xml",
          "user-agent": "paystage-property-nav/1.0",
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolvePromise({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout after ${timeoutMs}ms`)));
    req.on("error", reject);
    req.end();
  });
}

async function fetchRendered(base, host, startPath = "/") {
  let logicalHost = host;
  let path = startPath;
  for (let hop = 0; hop < 4; hop += 1) {
    const res = await requestPage(base, logicalHost, path);
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && typeof location === "string") {
      const next = new URL(location, `https://${logicalHost}${path}`);
      logicalHost = next.hostname.toLowerCase();
      path = `${next.pathname}${next.search}`;
      continue;
    }
    return { ...res, logicalHost, path };
  }
  throw new Error(`too many redirects for ${host}${startPath}`);
}

function navPaths(config) {
  const paths = (config?.nav ?? [])
    .map((item) => {
      try {
        return new URL(item.href, "https://example.test/").pathname;
      } catch {
        return null;
      }
    })
    .filter((path) => path && path !== "/");
  return [...new Set(paths)];
}

export async function checkHosts(registry, base) {
  const summary = { hosts: 0, pages: 0, links: 0, crossHost: 0, attested: 0, problems: [] };

  const visit = (host, path, scope) => {
    summary.pages += 1;
    const result = evaluatePage({
      registry,
      host,
      status: path.status,
      html: path.body,
      scope,
    });
    summary.links += result.headerLinks;
    summary.crossHost += result.crossHostLinks;
    summary.attested += result.attestedLinks.length;
    summary.problems.push(...result.problems);
    return { result, path };
  };

  for (const host of Object.keys(registry.hosts)) {
    summary.hosts += 1;
    let root;
    try {
      root = await fetchRendered(base, host, "/");
    } catch (error) {
      summary.problems.push(`${host}: fetch failed — ${error.message}`);
      continue;
    }
    const finalHost = normalizeHost(root.logicalHost);
    const entry = registry.hosts[finalHost];
    if (!entry) {
      summary.problems.push(`${host}: redirected to ${finalHost}, which is not in the property host map`);
      continue;
    }
    const property = entry.sharedNav ? entry.property : null;
    const config = property ? registry.properties[property] : null;
    if (entry.sharedNav && !config) {
      summary.problems.push(`${host}: opts into the shared nav but property "${entry.property}" has no nav config`);
      continue;
    }
    const scope = property === "mint402" ? "all" : "shared";
    const { result } = visit(finalHost, root, scope);
    if (entry.sharedNav && root.status >= 400) {
      summary.problems.push(`${host}: opted-in host answered HTTP ${root.status}`);
    }

    // A configured nav must be in the rendered shared header, and its declared attribution must be present.
    if (entry.sharedNav && config) {
      const sharedHrefs = new Set(extractSharedHeaderLinks(root.body ?? "").map((link) => link.href));
      const missing = config.nav.map((item) => item.href).filter((href) => !sharedHrefs.has(href));
      if (missing.length > 0) summary.problems.push(`${finalHost}: shared header is missing configured nav link(s): ${missing.join(", ")}`);
      if (config.attribution && result.attestedLinks.length === 0) {
        summary.problems.push(`${finalHost}: shared header is missing the attested "${config.attribution.label}" attribution link`);
      }
    }

    // Fetch every internal destination the property's nav names, so a destination page cannot carry another brand's nav.
    if (property && config && entry.sharedNav) {
      for (const path of navPaths(config)) {
        let page;
        try {
          page = await fetchRendered(base, host, path);
        } catch (error) {
          summary.problems.push(`${host}${path}: fetch failed — ${error.message}`);
          continue;
        }
        if (page.status < 200 || page.status >= 400) {
          summary.problems.push(`${host}${path}: configured nav destination answered HTTP ${page.status}`);
        }
        const pageHost = normalizeHost(page.logicalHost);
        visit(pageHost, page, property === "mint402" ? "all" : "shared");
      }
    }
  }
  return summary;
}

function freePort() {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => (port ? resolvePromise(port) : reject(new Error("could not allocate a port"))));
    });
  });
}

async function withStartedServer(run) {
  if (!existsSync(join(APP_DIR, ".next", "BUILD_ID"))) {
    throw new Error(`apps/console has no build (${join(APP_DIR, ".next", "BUILD_ID")} is missing) — run \`npm run build\` first`);
  }
  const port = await freePort();
  const nextBin = join(APP_DIR, "node_modules", ".bin", "next");
  const child = spawn(nextBin, ["start", "-p", String(port)], {
    cwd: APP_DIR,
    env: { ...process.env, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`next start exited early (${child.exitCode})\n${log.slice(-800)}`);
      try {
        await requestPage(base, "paystage.xyz", "/", 2000);
        ready = true;
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (!ready) throw new Error(`next start did not answer on ${base}\n${log.slice(-800)}`);
    return await run(base);
  } finally {
    child.kill("SIGTERM");
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const baseFlag = argv.indexOf("--base");
  const base =
    baseFlag >= 0
      ? argv[baseFlag + 1]
      : process.env.PROPERTY_NAV_BASE ?? (argv.includes("--start") ? null : "http://127.0.0.1:3007");

  let registry;
  try {
    registry = loadRegistry();
  } catch (error) {
    console.error(`property-nav: cannot read properties.json — ${error.message}`);
    process.exit(2);
  }

  const run = async (target) => {
    const summary = await checkHosts(registry, target);
    if (summary.problems.length > 0) {
      console.error(`property-nav: ${summary.problems.length} problem(s) across ${summary.hosts} host(s), ${summary.pages} page(s)`);
      for (const problem of summary.problems) console.error(`  ${problem}`);
      process.exit(1);
    }
    console.log(
      `property-nav: ${summary.hosts} hosts, ${summary.pages} pages checked · ${summary.links} header/nav links · ${summary.crossHost} cross-host (${summary.attested} attested attribution) · clean`,
    );
  };

  if (base) {
    await run(base);
  } else {
    try {
      await withStartedServer(run);
    } catch (error) {
      console.error(`property-nav: ${error.message}`);
      process.exit(2);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}

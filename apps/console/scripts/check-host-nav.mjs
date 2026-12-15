#!/usr/bin/env node
/**
 * The host-nav guard (#1259).
 *
 * For every host in the middleware host map, request the rendered `/` and read the links in its `<header>`
 * and `<nav>`. Fail when a link leaves the host that rendered the page unless it is the property's attested
 * attribution link. Fail when an opted-in host is missing one of its configured nav destinations.
 *
 *   node --no-warnings scripts/check-host-nav.mjs
 *       starts the built app (`next start`) and sends each host as a Host header
 *   node --no-warnings scripts/check-host-nav.mjs --base http://127.0.0.1:3000
 *       uses an already-running local build/dev server the same way
 *   node --no-warnings scripts/check-host-nav.mjs --live
 *       fetches the real public hosts over HTTPS
 *
 * Exit 0 pass · 1 at least one host has a cross-host nav link or a missing configured destination ·
 * 2 the guard itself cannot run (no build, server failed to start, a host could not be fetched).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ATTESTED_CROSS_HOST_LINKS, HOSTS, siteNavForHost } from "../src/lib/host-map.ts";
import {
  extractNavLinks,
  extractSharedHeaderLinks,
  findCrossHostLinks,
  hasSharedHeader,
} from "../src/lib/nav-host-check.ts";
import { SITE_NAV } from "../src/lib/site-nav.ts";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const baseArg = args.find((arg) => arg.startsWith("--base="))?.slice("--base=".length) ?? (args.indexOf("--base") >= 0 ? args[args.indexOf("--base") + 1] : null);
const live = args.includes("--live");
const base = live ? null : baseArg ?? null;
/** Set to the started server when this guard launches the app itself. */
let resolvedBase = base;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => (port ? resolve(port) : reject(new Error("could not allocate a port"))));
    });
  });
}

/**
 * Wait for the started server to answer, not merely for its port to be bindable.
 *
 * The first version probed by binding the port itself: that succeeded before `next start` had bound, so the
 * guard fired 13 requests at a socket nobody was listening on. A readiness request has to cross the socket.
 */
async function waitForHttp(port, timeoutMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await get("paystage.xyz", "/robots.txt");
      if (res.status > 0) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`next start did not answer on ${port} in time`);
}

async function startBuildServer() {
  const nextBin = join(APP, "node_modules", "next", "dist", "bin", "next");
  if (!existsSync(join(APP, ".next", "BUILD_ID"))) {
    throw new Error("no build in apps/console/.next — run `npm run build` in apps/console first");
  }
  if (!existsSync(nextBin)) throw new Error("next is not installed in apps/console/node_modules");
  const port = await freePort();
  const child = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: APP,
    env: { ...process.env, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (chunk) => (log = (log + chunk).slice(-4000)));
  child.stderr.on("data", (chunk) => (log = (log + chunk).slice(-4000)));
  resolvedBase = `http://127.0.0.1:${port}`;
  try {
    await waitForHttp(port);
  } catch (error) {
    child.kill("SIGTERM");
    throw new Error(`${error.message}\n${log}`);
  }
  return { port, child, stop: () => child.kill("SIGTERM") };
}

/** One request. In local mode the socket goes to the base server but the Host header names the property host. */
function get(logicalHost, path) {
  const isLocal = !live;
  const target = isLocal ? new URL(resolvedBase ?? "") : null;
  const options = {
    method: "GET",
    path,
    headers: {
      host: logicalHost,
      accept: "text/html,application/xhtml+xml",
      "user-agent": "paystage-host-nav-guard/1",
    },
    timeout: 30_000,
  };
  if (isLocal) {
    options.hostname = target.hostname;
    options.port = target.port || (target.protocol === "https:" ? 443 : 80);
  } else {
    options.hostname = logicalHost;
    options.port = 443;
  }
  const send = isLocal && target.protocol !== "https:" ? httpRequest : httpsRequest;
  return new Promise((resolve, reject) => {
    const req = send(options, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        if (body.length < 2_000_000) body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("timeout", () => req.destroy(new Error(`timed out fetching ${logicalHost}${path}`)));
    req.on("error", reject);
    req.end();
  });
}

async function fetchRendered(host, startPath = "/") {
  let logicalHost = host;
  let path = startPath;
  const chain = [];
  for (let hop = 0; hop < 4; hop += 1) {
    const res = await get(logicalHost, path);
    chain.push({ host: logicalHost, path, status: res.status });
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && typeof location === "string") {
      const next = new URL(location, `https://${logicalHost}${path}`);
      logicalHost = next.hostname;
      path = `${next.pathname}${next.search}`;
      continue;
    }
    return { ...res, logicalHost, path, chain };
  }
  throw new Error(`too many redirects for ${host}: ${chain.map((step) => `${step.status} ${step.host}${step.path}`).join(" -> ")}`);
}

function missingConfiguredLinks(links, property) {
  if (!property) return [];
  const seen = new Set(links.map((link) => link.href));
  return SITE_NAV[property].links.map((link) => link.href).filter((href) => !seen.has(href));
}

/** The pages a property's nav names, so the guard checks the destinations and not just the homepage. */
function navPaths(property) {
  const paths = SITE_NAV[property].links
    .map((link) => new URL(link.href, "https://example.test/").pathname)
    .filter((path) => path !== "/");
  return [...new Set(paths)];
}

function missingAttestation(links, property) {
  if (!property) return [];
  return ATTESTED_CROSS_HOST_LINKS[property].filter(
    (attested) =>
      !links.some(
        (link) =>
          link.href === attested.href &&
          link.text === attested.label &&
          link.marker === attested.marker,
      ),
  );
}

async function main() {
  let server = null;
  if (!live) {
    if (!base) {
      server = await startBuildServer();
      resolvedBase = `http://127.0.0.1:${server.port}`;
    }
  }

  let failures = 0;
  let pagesChecked = 0;
  const lines = [];
  try {
    for (const host of HOSTS) {
      const hostProperty = siteNavForHost(host);
      // Canonical opted-in hosts are checked on their homepage and on every path their nav names. The www
      // names redirect to the canonical host, so they get only the homepage request.
      const paths = ["/"];
      if (hostProperty && !host.startsWith("www.")) paths.push(...navPaths(hostProperty));
      for (const path of paths) {
        let page;
        try {
          page = await fetchRendered(host, path);
        } catch (error) {
          failures += 1;
          lines.push(`✗ ${host}${path} — cannot fetch: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        pagesChecked += 1;
        const html = page.body;
        const property = siteNavForHost(page.logicalHost);
        const shared = extractSharedHeaderLinks(html);
        const renderedShared = hasSharedHeader(html);
        let offenders = [];
        let missing = [];
        let missingAttr = [];
        let structure = "";
        if (property) {
          if (!renderedShared) structure = "opted in but rendered no shared header";
          else {
            const attested = ATTESTED_CROSS_HOST_LINKS[property];
            // mint402's rule is site-wide: no nav link leaves the host except the attested attribution. PayStage
            // is the marketing site, whose own menu and footer legitimately leave it, so only its shared header is
            // in scope there.
            const scoped = property === "mint402" ? extractNavLinks(html) : shared;
            offenders = findCrossHostLinks(scoped, page.logicalHost, attested);
            missing = missingConfiguredLinks(shared, property);
            missingAttr = missingAttestation(shared, property);
          }
        } else if (renderedShared) {
          structure = "has no nav opt-in but rendered the shared header";
        }
        const redirect = page.chain.length > 1 ? ` (via ${page.chain.map((step) => step.status).join("→")})` : "";
        const ok = offenders.length === 0 && missing.length === 0 && missingAttr.length === 0 && !structure;
        if (!ok) failures += 1;
        lines.push(
          `${ok ? "✓" : "✗"} ${host}${path} → ${page.logicalHost}${page.path} · HTTP ${page.status} · ${renderedShared ? `${shared.length} shared-header link(s)` : "no shared header"}${redirect}` +
            (structure ? ` · ${structure}` : "") +
            (offenders.length ? ` · ${offenders.length} cross-host: ${offenders.map((link) => `${link.href} [${link.text}]`).join(", ")}` : "") +
            (missing.length ? ` · missing configured: ${missing.join(", ")}` : "") +
            (missingAttr.length ? ` · missing attribution: ${missingAttr.map((link) => link.href).join(", ")}` : ""),
        );
      }
    }
  } finally {
    server?.stop();
  }

  for (const line of lines) console.log(line);
  if (failures > 0) {
    console.error(`host-nav: ${failures} page check(s) failed`);
    process.exitCode = 1;
  } else {
    console.log(`host-nav: ${HOSTS.length} host(s), ${pagesChecked} page(s) pass — no unexplained cross-host nav links`);
  }
}

main().catch((error) => {
  console.error(`host-nav: cannot run — ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
});

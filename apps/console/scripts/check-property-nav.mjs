#!/usr/bin/env node
/**
 * The property nav guard (#1259).
 *
 * Every host in the middleware host map is fetched from a built app, and its rendered shared header is read the way a
 * visitor reads it: a nav link must stay on that host, except the one attested attribution link a property declares
 * (mint402's "PayStage" link back to paystage.xyz). The inversion is checked too: a host that did not opt in must
 * render no shared header at all.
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

export function extractSharedHeader(html) {
  const open = /<header\b[^>]*class="[^"]*\bsite-header\b[^"]*"[^>]*>/i.exec(html);
  if (!open) return null;
  const start = open.index + open[0].length;
  const end = html.indexOf("</header>", start);
  if (end === -1) return null;
  return html.slice(start, end);
}

export function headerAnchors(header) {
  const anchors = [];
  for (const match of header.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref="([^"]*)"/i.exec(match[1])?.[1] ?? null;
    const text = match[2]
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, " ")
      .trim();
    anchors.push({ href, text });
  }
  return anchors;
}

export function normalizeHost(host) {
  return String(host ?? "").trim().toLowerCase().replace(/:\d+$/, "");
}

/**
 * Pure page checker — exported so the regression test can feed it the pre-fix mint402 page and watch it fail.
 */
export function evaluatePage({ registry, host, status, html }) {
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
  // Alias redirects (www -> apex, board.xyz -> board.com) never render a page; the canonical host is checked on its own.
  if (status >= 300 && status < 400) {
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }

  const header = extractSharedHeader(html ?? "");
  if (entry.sharedNav && !header) {
    problems.push(`${key}: opts into the shared nav but rendered no <header class="site-header"> (HTTP ${status})`);
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }
  if (!entry.sharedNav && header) {
    problems.push(`${key}: rendered the shared nav without opting in (HTTP ${status})`);
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }
  if (!header) return { problems, headerLinks, crossHostLinks, attestedLinks };

  const config = registry.properties[entry.property];
  if (entry.sharedNav && !config) {
    problems.push(`${key}: opts into the shared nav but property "${entry.property}" has no nav config`);
    return { problems, headerLinks, crossHostLinks, attestedLinks };
  }
  const attribution = config?.attribution ?? null;

  for (const anchor of headerAnchors(header)) {
    if (!anchor.href) continue;
    const href = anchor.href.trim();
    if (!href || href.startsWith("#")) continue;
    headerLinks += 1;
    if (href.startsWith("/") && !href.startsWith("//")) continue;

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
    const attested =
      attribution &&
      href === attribution.href &&
      anchor.text.toLowerCase().includes(attribution.label.toLowerCase());
    if (attested) {
      attestedLinks.push(href);
    } else {
      problems.push(
        `${key}: nav link "${anchor.text || href}" points at ${href} — leaves the host and is not the attested ${attribution ? `"${attribution.label}" (${attribution.href})` : "brand"} link`,
      );
    }
  }

  return { problems, headerLinks, crossHostLinks, attestedLinks };
}

function requestPage(base, host, timeoutMs = 20_000) {
  const url = new URL(base);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolvePromise, reject) => {
    const req = request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: "/",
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
        res.on("end", () => resolvePromise({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout after ${timeoutMs}ms`)));
    req.on("error", reject);
    req.end();
  });
}

export async function checkHosts(registry, base) {
  const summary = { hosts: 0, links: 0, crossHost: 0, attested: 0, problems: [] };
  for (const host of Object.keys(registry.hosts)) {
    summary.hosts += 1;
    let page;
    try {
      page = await requestPage(base, host);
    } catch (error) {
      summary.problems.push(`${host}: fetch failed — ${error.message}`);
      continue;
    }
    const result = evaluatePage({ registry, host, status: page.status, html: page.body });
    summary.links += result.headerLinks;
    summary.crossHost += result.crossHostLinks;
    summary.attested += result.attestedLinks.length;
    summary.problems.push(...result.problems);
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
        await requestPage(base, "paystage.xyz", 2000);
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
      console.error(`property-nav: ${summary.problems.length} problem(s) across ${summary.hosts} host(s)`);
      for (const problem of summary.problems) console.error(`  ${problem}`);
      process.exit(1);
    }
    console.log(
      `property-nav: ${summary.hosts} hosts checked · ${summary.links} shared-header links · ${summary.crossHost} cross-host (${summary.attested} attested attribution) · clean`,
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

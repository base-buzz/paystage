#!/usr/bin/env node
/**
 * Capture the rendered screenshots the visual baseline compares.
 *
 * No browser library is required: a local Chromium is driven over the DevTools protocol with Node's
 * built-in WebSocket. A small reverse proxy presents the two hosts (`paystage.xyz` and
 * `admin.paystage.xyz`) to the local `next start`, and a deterministic mock PostgREST answers the
 * admin dashboard reads so two runs see the same rows. A signed fixture session opens the gated surfaces.
 *
 *   node scripts/visual-baselines.mjs --out artefacts/visual-current
 *   node scripts/visual-baselines.mjs --update           # writes apps/console/tests/visual-baselines + manifest
 *   node scripts/visual-baselines.mjs --route admin-prospects --out artefacts/visual-current
 *
 * Exit 0 captured · 1 a route failed · 2 no browser / server / build.
 */
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveVisualRoutes, baselineFilename, REPO_ROOT, VIEWPORTS } from "./visual-routes.mjs";

const APP_DIR = join(REPO_ROOT, "apps/console");
const NEXT_BIN = join(APP_DIR, "node_modules/next/dist/bin/next");
const FIXTURES = join(REPO_ROOT, "scripts/fixtures/visual-prospects.json");
const BASELINE_DIR = join(REPO_ROOT, "apps/console/tests/visual-baselines");
const OPERATOR = "0x1111111111111111111111111111111111111111";
const SESSION_SECRET = "paystage-visual-baseline-fixture-secret";

export function browserPath() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  try {
    const cache = join(homedir(), ".cache/ms-playwright");
    const entries = existsSync(cache) ? readdirSync(cache).sort().reverse() : [];
    for (const entry of entries) {
      if (entry.startsWith("chromium_headless_shell-")) candidates.unshift(join(cache, entry, "chrome-linux/headless_shell"));
      if (entry.startsWith("chromium-")) candidates.push(join(cache, entry, "chrome-linux/chrome"));
    }
  } catch {
    /* no playwright cache */
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** HMAC-sealed SIWE session for the fixture operator, the same token shape `lib/siwe/session.ts` reads. */
export function fixtureSessionToken({ address = OPERATOR, secret = SESSION_SECRET, ttlSeconds = 86_400 } = {}) {
  const payload = address.toLowerCase();
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const mac = createHmac("sha256", secret).update(`v1|${payload}|${exp}`).digest("base64url");
  return `v1.${Buffer.from(payload).toString("base64url")}.${exp}.${mac}`;
}

const MINT_SAMPLE_ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  created_at: "2026-12-14T02:07:32.719Z",
  source_url: "https://example.com/data",
  final_url: "https://example.com/data",
  status_code: 200,
  content_type: "text/html; charset=utf-8",
  title: "Example data",
  bytes: 120,
  endpoint_slug: "mint-11111111",
  endpoint_url: "http://127.0.0.1:1/api/hosted/mint-11111111",
  listing_url: "https://mint402.xyz/operators#endpoint-mint-11111111",
  price_micro_usd: 3000,
  price_basis: "p50–p90 of 21 Base USDC prices advertised by x402 sellers, read 2026-12-05.",
  pay_to: "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
  network: "eip155:8453",
  first_challenge_status: null,
  first_challenge_header: null,
  first_challenge_at: null,
};

function startMockSupabase() {
  const rows = JSON.parse(readFileSync(FIXTURES, "utf8"));
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (!url.pathname.startsWith("/rest/v1/")) return send(404, { error: "not found" });
    const table = url.pathname.slice("/rest/v1/".length).split("/")[0];
    if (table === "prospects") {
      if (req.method === "HEAD") {
        res.writeHead(200, { "content-range": `0-${rows.length - 1}/${rows.length}` });
        res.end();
        return;
      }
      let out = rows;
      const host = url.searchParams.get("host");
      if (host?.startsWith("eq.")) out = out.filter((row) => row.host === decodeURIComponent(host.slice(3)));
      const limit = Number(url.searchParams.get("limit") ?? rows.length);
      if (Number.isFinite(limit)) out = out.slice(0, limit);
      return send(200, out);
    }
    if (table === "mint_requests") {
      if (req.method === "HEAD") {
        res.writeHead(200, { "content-range": "0-0/1" });
        res.end();
        return;
      }
      const id = url.searchParams.get("id");
      const out = id?.startsWith("eq.") && decodeURIComponent(id.slice(3)) !== MINT_SAMPLE_ROW.id ? [] : [MINT_SAMPLE_ROW];
      return send(200, out);
    }
    if (req.method === "HEAD") {
      res.writeHead(200, { "content-range": "0-0/0" });
      res.end();
      return;
    }
    return send(200, []);
  });
  return new Promise((resolveStart) => {
    server.listen(0, "127.0.0.1", () => resolveStart({ server, port: server.address().port }));
  });
}

function startProxy(nextPort, hostHeader) {
  const server = createServer((req, res) => {
    const upstream = httpRequest(
      {
        host: "127.0.0.1",
        port: nextPort,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: hostHeader },
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", (error) => {
      res.writeHead(502, { "content-type": "text/plain" });
      res.end(`proxy error: ${error.message}`);
    });
    req.pipe(upstream);
  });
  return new Promise((resolveStart) => {
    server.listen(0, "127.0.0.1", () => resolveStart({ server, port: server.address().port }));
  });
}

async function waitForNext(nextPort, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${nextPort}/api/build`, { signal: AbortSignal.timeout(2_000) });
      if (res.status < 500) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`next start did not answer on ${nextPort} within ${timeoutMs}ms`);
}

class CDP {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.waiters = [];
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolveOpen, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP websocket open timed out")), 15_000);
      this.ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolveOpen();
      });
      this.ws.addEventListener("error", (event) => {
        clearTimeout(timer);
        reject(new Error(`CDP websocket error: ${event.message ?? "unknown"}`));
      });
    });
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8"));
      if (message.id) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
        else entry.resolve(message.result);
        return;
      }
      for (const waiter of [...this.waiters]) {
        if (waiter.method === message.method && (!waiter.sessionId || !message.sessionId || waiter.sessionId === message.sessionId)) {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          clearTimeout(waiter.timer);
          waiter.resolve(message);
        }
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolveSend, reject) => {
      this.pending.set(id, { resolve: resolveSend, reject, method });
      this.ws.send(JSON.stringify(payload));
    });
  }
  waitFor(method, sessionId, timeoutMs = 20_000) {
    return new Promise((resolveWait, reject) => {
      const waiter = {
        method,
        sessionId,
        resolve: resolveWait,
        timer: setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          reject(new Error(`timed out waiting for ${method}`));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }
  close() {
    try {
      this.ws?.close();
    } catch {
      /* already closed */
    }
  }
}

async function launchBrowser() {
  const executable = browserPath();
  if (!executable) throw new Error("no Chromium/Chrome binary found (set CHROME_PATH)");
  const artefactsDir = join(REPO_ROOT, "artefacts");
  mkdirSync(artefactsDir, { recursive: true });
  const profile = mkdtempSync(join(artefactsDir, ".chrome-visual-"));
  const args = [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-crash-reporter",
    "--disable-breakpad",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--no-first-run",
    "--mute-audio",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--window-size=1624,1050",
    "about:blank",
  ];
  const child = spawn(executable, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  const wsUrl = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => reject(new Error(`browser did not expose CDP: ${stderr.slice(-400)}`)), 30_000);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
      if (match) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`browser exited ${code}: ${stderr.slice(-400)}`));
    });
  });
  const cdp = new CDP(wsUrl);
  await cdp.connect();
  return { child, cdp, profile };
}

/** Capture one route at one viewport. Returns `{ bytes, title }`. */
async function captureRoute({ cdp, sessionId, baseUrl, route, viewport, waitMs }) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  }, sessionId);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, sessionId);
  const loaded = cdp.waitFor("Page.loadEventFired", sessionId, 25_000);
  await cdp.send("Page.navigate", { url: `${baseUrl}${route.path}` }, sessionId);
  try {
    await loaded;
  } catch {
    /* a slow or hung page still gets a screenshot of what it rendered */
  }
  await cdp.send("Runtime.evaluate", {
    expression: `(document.fonts ? document.fonts.ready : Promise.resolve()).then(() => true)`,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId).catch(() => null);
  await new Promise((r) => setTimeout(r, waitMs));
  if (route.group === "admin") {
    await cdp.send("Runtime.evaluate", { expression: `document.documentElement.setAttribute("data-admin","1")` }, sessionId).catch(() => null);
  }
  await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      const style = document.createElement("style");
      style.textContent = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";
      document.head.appendChild(style);
      window.scrollTo(0, 0);
      return document.title;
    })()`,
    returnByValue: true,
  }, sessionId).catch(() => null);
  await new Promise((r) => setTimeout(r, 180));
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false }, sessionId);
  const title = await cdp.send("Runtime.evaluate", { expression: "document.title", returnByValue: true }, sessionId)
    .then((r) => r.result?.value ?? "")
    .catch(() => "");
  return { bytes: Buffer.from(shot.data, "base64"), title };
}

export async function captureVisual({ outDir, routes, routeIds, waitMs = 350, log = () => {} }) {
  const selected = routeIds?.length ? routes.filter((route) => routeIds.includes(route.id)) : routes;
  if (selected.length === 0) throw new Error("no routes selected");
  if (!existsSync(NEXT_BIN)) throw new Error(`next is not installed at ${NEXT_BIN} — run npm ci in apps/console`);
  if (!existsSync(join(APP_DIR, ".next/BUILD_ID"))) throw new Error("apps/console has no production build — run `npm run build` in apps/console");

  mkdirSync(outDir, { recursive: true });
  const mock = await startMockSupabase();
  const nextPort = 3000 + Math.floor(Math.random() * 1000);
  const nextEnv = {
    ...process.env,
    NODE_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${mock.port}`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "visual-baseline-anon",
    SUPABASE_SERVICE_ROLE_KEY: "visual-baseline-service",
    SIFT_OPERATOR_ADDRESSES: OPERATOR,
    SIWE_SESSION_SECRET: SESSION_SECRET,
    PORT: String(nextPort),
  };
  const next = spawn(process.execPath, [NEXT_BIN, "start", "-p", String(nextPort), "-H", "127.0.0.1"], {
    cwd: APP_DIR,
    env: nextEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let nextErr = "";
  next.stderr.on("data", (chunk) => {
    nextErr += chunk.toString();
    if (nextErr.length > 8000) nextErr = nextErr.slice(-8000);
  });
  const proxies = {
    admin: await startProxy(nextPort, "admin.paystage.xyz"),
    paystage: await startProxy(nextPort, "paystage.xyz"),
  };
  let browser;
  const results = [];
  try {
    await waitForNext(nextPort);
    browser = await launchBrowser();
    const { cdp } = browser;
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Network.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    const token = fixtureSessionToken();
    await cdp.send("Network.setCookie", {
      name: "paystage_siwe_session",
      value: token,
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
    }, sessionId);
    for (const route of selected) {
      const baseUrl = `http://127.0.0.1:${proxies[route.group].port}`;
      for (const viewport of VIEWPORTS) {
        const { bytes, title } = await captureRoute({ cdp, sessionId, baseUrl, route, viewport, waitMs });
        const file = baselineFilename(route, viewport);
        const full = join(outDir, file);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, bytes);
        results.push({ route: route.id, group: route.group, host: route.host, path: route.path, viewport: viewport.name, width: viewport.width, height: viewport.height, file, bytes: bytes.length, title });
        log(`  ${file}  ${(bytes.length / 1024).toFixed(0)} KB  ${title}`);
      }
    }
    return results;
  } catch (error) {
    if (nextErr) error.message += `\nnext stderr: ${nextErr.slice(-1200)}`;
    throw error;
  } finally {
    browser?.cdp.close();
    browser?.child.kill("SIGKILL");
    if (browser?.profile) rmSync(browser.profile, { recursive: true, force: true });
    next.kill("SIGKILL");
    mock.server.close();
    proxies.admin.server.close();
    proxies.paystage.server.close();
  }
}

export function writeBaselineManifest(results) {
  const routes = deriveVisualRoutes();
  const byRoute = new Map();
  for (const result of results) {
    if (!byRoute.has(result.route)) byRoute.set(result.route, { id: result.route, group: result.group, host: result.host, path: result.path, viewports: {} });
    byRoute.get(result.route).viewports[result.viewport] = result.file;
  }
  const missing = routes.filter((route) => !byRoute.has(route.id));
  const manifest = {
    note: "Committed visual baselines (#1199). Compare with `node scripts/check-visual.mjs`; a route whose pixels differ by more than 2% breaks the build.",
    capturedAt: new Date().toISOString(),
    threshold: 0.02,
    viewports: VIEWPORTS,
    routes: routes.map((route) => {
      const entry = byRoute.get(route.id);
      return {
        id: route.id,
        group: route.group,
        host: route.host,
        path: route.path,
        source: route.source,
        viewports: entry?.viewports ?? Object.fromEntries(VIEWPORTS.map((v) => [v.name, baselineFilename(route, v)])),
        captured: Boolean(entry),
      };
    }),
  };
  if (missing.length) manifest.missing = missing.map((r) => r.id);
  writeFileSync(join(BASELINE_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

async function main(argv = process.argv.slice(2)) {
  const flag = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
  };
  const update = argv.includes("--update");
  const routeIds = [...argv.reduce((set, arg, i) => {
    if (arg === "--route" && argv[i + 1]) set.add(argv[i + 1]);
    return set;
  }, new Set())];
  const outDir = resolve(flag("out") ?? (update ? BASELINE_DIR : join(REPO_ROOT, "artefacts/visual-current")));
  try {
    const routes = deriveVisualRoutes();
    const results = await captureVisual({ outDir, routes, routeIds, log: (line) => console.log(line) });
    if (update) {
      const manifest = writeBaselineManifest(results);
      console.log(`visual: wrote ${results.length} baseline image(s) for ${manifest.routes.filter((r) => r.captured).length}/${manifest.routes.length} route(s)`);
    } else {
      console.log(`visual: captured ${results.length} image(s) into ${outDir}`);
    }
  } catch (error) {
    console.error(`visual: ${error.message}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

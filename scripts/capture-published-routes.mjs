#!/usr/bin/env node
/**
 * Capture each host's own published route count for 402board (#1289 / R402).
 *
 * The board's census `endpoints` value is the x402 Observatory's probe count for a host. A host that publishes an
 * OpenAPI document or a `/.well-known/x402` manifest is making a separate claim — its own route list — and the board
 * shows the two side by side without treating either as a correction to the other.
 *
 * The spec files can be very large (x402helper.xyz/openapi.json is 171,727,034 bytes), so this capture streams at
 * most `--byte-budget` bytes per spec and counts the path/resource entries in that prefix. A truncated read is
 * stored as a floor with the full Content-Length beside it. The board never fetches these files at request time;
 * it reads the committed `published-routes.generated.json`.
 *
 *   node scripts/capture-published-routes.mjs                  # default hosts, write the snapshot
 *   node scripts/capture-published-routes.mjs --hosts a,b      # explicit hosts
 *   node scripts/capture-published-routes.mjs --byte-budget 62532000 --out path
 *
 * Exit 0 wrote the snapshot · 1 no host could be recorded · 2 bad arguments.
 */
import { writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import https from "node:https";
import http from "node:http";
import { DEFAULT_BYTE_BUDGET, derivePublishedRoute, scanRouteCount } from "./lib/published-routes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/published-routes.generated.json");
const SPECS = [
  { kind: "openapi", path: "/openapi.json", expectedKey: "paths" },
  { kind: "x402-manifest", path: "/.well-known/x402", expectedKey: "resources" },
];
const DEFAULT_HOSTS = [
  "x402helper.xyz",
  "nginx402.com",
  "www.api-xpay.com",
  "api.exa.ai",
  "blockrun-staging-5552d27-035200-vbsbhh7lea-uc.a.run.app",
];

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1] ?? fallback;
};
const byteBudget = Number(flag("--byte-budget", String(DEFAULT_BYTE_BUDGET)));
if (!Number.isInteger(byteBudget) || byteBudget < 1024) {
  console.error("capture-published-routes: --byte-budget must be an integer >= 1024");
  process.exit(2);
}
const hosts = (flag("--hosts") ?? "")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
const targetHosts = hosts.length > 0 ? hosts : DEFAULT_HOSTS;
const outPath = resolve(flag("--out") ?? OUT);

/** One bounded HTTP read. Never buffers more than the byte budget; follows up to three redirects. */
function fetchPrefix(url, budget, timeoutMs = 60_000, redirects = 0) {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(value);
    };
    const parsed = new URL(url);
    const transport = parsed.protocol === "https:" ? https : parsed.protocol === "http:" ? http : null;
    if (!transport) return finish({ error: `unsupported protocol ${parsed.protocol}`, status: null });
    const req = transport.get(
      parsed,
      { headers: { accept: "application/json,text/plain,*/*;q=0.8", "user-agent": "paystage/1.0 (+https://paystage.xyz)" } },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location && redirects < 3) {
          res.resume();
          const next = new URL(location, url).toString();
          fetchPrefix(next, budget, timeoutMs, redirects + 1).then(finish);
          return;
        }
        const contentType = String(res.headers["content-type"] ?? "");
        const rawLength = res.headers["content-length"];
        const contentLength = rawLength && /^\d+$/.test(String(rawLength)) ? Number(rawLength) : null;
        if (status !== 200) {
          res.resume();
          finish({ status, contentType, contentLength, bytesRead: 0, text: "", truncated: false, url });
          return;
        }
        const chunks = [];
        let total = 0;
        let truncated = false;
        const stop = () => {
          try {
            req.destroy();
          } catch {
            /* already closed */
          }
        };
        res.on("data", (chunk) => {
          if (settled) return;
          const remaining = budget - total;
          if (remaining <= 0) {
            truncated = true;
            stop();
            return;
          }
          const taken = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
          chunks.push(taken);
          total += taken.length;
          if (total >= budget) {
            truncated = contentLength === null || budget < contentLength;
            if (truncated) stop();
            else res.resume();
            finish({
              status,
              contentType,
              contentLength,
              bytesRead: total,
              text: Buffer.concat(chunks).toString("utf8"),
              truncated,
              url,
            });
          }
        });
        res.on("end", () => {
          finish({
            status,
            contentType,
            contentLength,
            bytesRead: total,
            text: Buffer.concat(chunks).toString("utf8"),
            truncated: truncated || (contentLength !== null && total < contentLength),
            url,
          });
        });
        res.on("error", (error) => {
          if (!settled) {
            finish({
              status,
              contentType,
              contentLength,
              bytesRead: total,
              text: Buffer.concat(chunks).toString("utf8"),
              truncated: contentLength !== null && total < contentLength,
              error: String(error?.message ?? error),
              url,
            });
          }
        });
      },
    );
    const timer = setTimeout(() => {
      try {
        req.destroy();
      } catch {
        /* already closed */
      }
      finish({ error: `timeout after ${timeoutMs} ms`, status: null, bytesRead: 0, text: "", truncated: false, url });
    }, timeoutMs);
    req.on("error", (error) => {
      finish({ error: String(error?.message ?? error), status: null, bytesRead: 0, text: "", truncated: false, url });
    });
  });
}

const readOn = new Date().toISOString().slice(0, 10);
const records = [];

for (const host of targetHosts) {
  const checked = [];
  let record = null;
  for (const spec of SPECS) {
    const url = `https://${host}${spec.path}`;
    const fetched = await fetchPrefix(url, byteBudget);
    if (fetched.error) {
      checked.push({ url, status: fetched.status ?? null, reason: fetched.error });
      continue;
    }
    if (fetched.status !== 200) {
      checked.push({ url, status: fetched.status, reason: `HTTP ${fetched.status}` });
      continue;
    }
    const trimmed = fetched.text.trimStart();
    if (!trimmed.startsWith("{")) {
      checked.push({ url, status: fetched.status, reason: "response is not a JSON object" });
      continue;
    }
    const scanned = scanRouteCount(fetched.text);
    if (scanned.key !== spec.expectedKey || scanned.key === null) {
      checked.push({
        url,
        status: fetched.status,
        reason: scanned.key ? `root ${scanned.key} found, expected ${spec.expectedKey}` : "no root paths/resources key in the read",
      });
      continue;
    }
    record = derivePublishedRoute(host, {
      kind: spec.kind,
      sourceUrl: url,
      readOn,
      routesPublished: scanned.routes,
      bytesRead: fetched.bytesRead,
      contentLength: fetched.contentLength,
      truncated: fetched.truncated,
      status: fetched.status,
    });
    break;
  }
  if (!record) {
    record = derivePublishedRoute(host, {
      kind: "none",
      readOn,
      checked,
      reason: checked.map((c) => `${c.url}: ${c.reason}`).join("; ") || "no published route list found",
    });
  }
  records.push(record);
  const label = record.kind === "none" ? "no published route list" : `${record.routesPublished} routes published${record.countIsFloor ? " (floor)" : ""}`;
  console.error(`capture-published-routes: ${host} — ${label}`);
}

records.sort((a, b) => a.host.localeCompare(b.host));
if (records.every((record) => record.kind === "none")) {
  console.error("capture-published-routes: no host yielded a published route list — refusing to write an empty capture");
  process.exit(1);
}

const snapshot = {
  schema: "paystage-published-routes/v1",
  capturedOn: readOn,
  source: {
    name: "host-published OpenAPI and x402 manifests",
    note:
      "Path entries counted from the host's own spec URL, streaming at most byteBudget bytes. A truncated read is a floor and the full Content-Length is kept beside it. The route count is the host's published claim, not a probe and not a correction to the census endpoints count.",
    byteBudget,
    specs: SPECS.map((spec) => spec.path),
  },
  hosts: records,
};
writeFileSync(outPath, JSON.stringify(snapshot, null, 2) + "\n");
console.error(`capture-published-routes: wrote ${outPath.replace(`${ROOT}/`, "")} — ${records.length} host(s) on ${readOn}`);

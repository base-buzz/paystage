#!/usr/bin/env node
/**
 * Capture the raw evidence for the atlas route prices (#1326 / R428): each sampled `/openapi.json` doc and the
 * raw 402 challenge for one or two marked operations per doc.
 *
 * This is a maintenance command, not a CI step: the committed capture (`scripts/fixtures/atlas-route-prices.json`)
 * is the input the generator and guard read, and CI never touches the network. It reuses the committed document host
 * list unless `--hosts <file>` names another JSON array or fixture with `documents[].host`.
 *
 *   node scripts/capture-atlas-route-prices.mjs              # re-fetch the committed doc hosts, write the capture
 *   node scripts/capture-atlas-route-prices.mjs --dry        # print the summary, write nothing
 *   node scripts/capture-atlas-route-prices.mjs --hosts hosts.json --out /tmp/capture.json
 *
 * Exit 0 wrote · 1 no document was read · 2 bad input.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "scripts/fixtures/atlas-route-prices.json");
const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : null;
};
const DRY = args.includes("--dry");
const OUT = flag("--out") ? resolve(flag("--out")) : FIXTURE;
const HOSTS_FILE = flag("--hosts");
const USER_AGENT = "paystage-atlas-prices/1.0 (+https://paystage.xyz)";
const TIMEOUT_MS = 20_000;
const CONCURRENCY = 8;
const PROBE_CAP = 40;
const METHODS = ["get", "post", "put", "delete", "patch"];

let previous = null;
if (existsSync(FIXTURE)) {
  try {
    previous = JSON.parse(readFileSync(FIXTURE, "utf8"));
  } catch (error) {
    console.error(`capture-atlas-route-prices: cannot read ${FIXTURE} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

let hosts;
if (HOSTS_FILE) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(HOSTS_FILE), "utf8"));
  } catch (error) {
    console.error(`capture-atlas-route-prices: cannot read hosts file — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  hosts = Array.isArray(parsed)
    ? parsed.map((entry) => (typeof entry === "string" ? entry : entry?.host)).filter(Boolean)
    : Array.isArray(parsed?.documents)
      ? parsed.documents.map((entry) => entry?.host).filter(Boolean)
      : [];
} else {
  hosts = (previous?.documents ?? []).map((entry) => entry?.host).filter(Boolean);
}
if (hosts.length === 0) {
  console.error("capture-atlas-route-prices: no document hosts — pass --hosts <file> with an array of hostnames or a capture with documents[]");
  process.exit(2);
}

async function grab(url, method = "GET") {
  const response = await fetch(url, {
    method,
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "user-agent": USER_AGENT, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: "{}" } : {}),
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text };
}

function decodeChallengeText(text) {
  if (typeof text !== "string" || text.trim() === "") return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function decodeChallengeHeader(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  const direct = decodeChallengeText(value);
  if (direct !== null) return direct;
  try {
    return decodeChallengeText(Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function readChallenge(response) {
  const header = response.headers.get("payment-required") ?? response.headers.get("x-payment-required");
  const fromHeader = decodeChallengeHeader(header);
  const fromBody = decodeChallengeText(response.text);
  const payload = fromHeader ?? fromBody;
  const source = fromHeader !== null ? "header" : fromBody !== null ? "body" : null;
  const accepts = Array.isArray(payload?.accepts) ? payload.accepts : [];
  if (accepts.length === 0 && payload && typeof payload === "object" && (payload.amount ?? payload.maxAmountRequired) !== undefined) {
    accepts.push(payload);
  }
  return {
    source,
    version: Number.isInteger(Number(payload?.x402Version)) ? Number(payload.x402Version) : null,
    accepts: accepts
      .filter((accept) => accept && typeof accept === "object")
      .map((accept) => ({
        scheme: typeof accept.scheme === "string" ? accept.scheme : null,
        network: typeof accept.network === "string" ? accept.network : null,
        asset: typeof accept.asset === "string" ? accept.asset : null,
        amount: accept.amount !== undefined && accept.amount !== null ? String(accept.amount) : accept.maxAmountRequired !== undefined && accept.maxAmountRequired !== null ? String(accept.maxAmountRequired) : null,
        ...(accept.decimals !== undefined ? { decimals: accept.decimals } : accept.extra?.decimals !== undefined ? { decimals: accept.extra.decimals } : {}),
      })),
  };
}

const capturedOn = new Date().toISOString().slice(0, 10);
const documents = [];
let cursor = 0;
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= hosts.length) break;
      const host = hosts[index];
      try {
        const response = await grab(`https://${host}/openapi.json`);
        if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
        const doc = JSON.parse(response.text);
        const marked = [];
        for (const [path, item] of Object.entries(doc.paths ?? {})) {
          for (const method of METHODS) {
            const operation = item?.[method];
            if (!operation || typeof operation !== "object") continue;
            if (!/(x-payment-info|x402|x-402)/i.test(JSON.stringify(operation))) continue;
            marked.push({ path, method, xPaymentInfo: operation["x-payment-info"] ?? null });
          }
        }
        documents[index] = {
          host,
          paths: Object.keys(doc.paths ?? {}).length,
          xPaymentInfoMentions: (response.text.match(/x-payment-info/gi) ?? []).length,
          x402Mentions: (response.text.match(/x402/gi) ?? []).length,
          markedPaths: marked.length,
          marked,
        };
      } catch (error) {
        documents[index] = { host, error: String(error instanceof Error ? error.message : error).slice(0, 80), marked: [] };
      }
    }
  }),
);

const candidates = [];
for (const doc of documents) {
  if (!doc || !Array.isArray(doc.marked) || doc.marked.length === 0) continue;
  for (const operation of doc.marked.slice(0, 2)) {
    candidates.push({ host: doc.host, ...operation });
  }
}
const picked = candidates.slice(0, PROBE_CAP);
const routes = [];
for (const candidate of picked) {
  const url = `https://${candidate.host}${candidate.path}`;
  try {
    const response = await grab(url, candidate.method.toUpperCase());
    const challenge = response.status === 402 ? readChallenge(response) : { source: null, version: null, accepts: [] };
    routes.push({
      host: candidate.host,
      method: candidate.method.toUpperCase(),
      path: candidate.path,
      url,
      xPaymentInfo: candidate.xPaymentInfo ?? null,
      status: response.status,
      challengeSource: challenge.source,
      challengeVersion: challenge.version,
      accepts: challenge.accepts,
      capturedOn,
    });
  } catch (error) {
    routes.push({
      host: candidate.host,
      method: candidate.method.toUpperCase(),
      path: candidate.path,
      url,
      xPaymentInfo: candidate.xPaymentInfo ?? null,
      status: 0,
      challengeSource: null,
      challengeVersion: null,
      accepts: [],
      error: String(error instanceof Error ? error.message : error).slice(0, 80),
      capturedOn,
    });
  }
}

const documentsRead = documents.filter(Boolean).length;
const fixture = {
  schema: "paystage-atlas-route-prices-capture/v1",
  capturedOn,
  research: "R428",
  source: {
    name: "R428 openapi sample",
    note: `${documentsRead} /openapi.json docs probed; ${routes.length} marked paths probed (one or two per host).`,
    documentsRead,
    documentsParsed: documentsRead,
    documentsWithXPaymentInfo: documents.filter((doc) => Number(doc?.xPaymentInfoMentions) > 0).length,
    documentsWithAnyX402Mark: documents.filter((doc) => Number(doc?.markedPaths) > 0).length,
    markedPaths: documents.reduce((total, doc) => total + Number(doc?.markedPaths ?? 0), 0),
  },
  documents: documents.filter(Boolean).map(({ host, paths, xPaymentInfoMentions, x402Mentions, markedPaths }) => ({
    host,
    paths,
    xPaymentInfoMentions,
    x402Mentions,
    markedPaths,
  })),
  routes: routes.map(({ host, method, path, url, xPaymentInfo, status, challengeSource, challengeVersion, accepts, capturedOn: date }) => ({
    host,
    method,
    path,
    url,
    xPaymentInfo,
    status,
    challengeSource,
    challengeVersion,
    accepts,
    capturedOn: date,
  })),
};

const statusCounts = {};
for (const route of routes) statusCounts[route.status] = (statusCounts[route.status] ?? 0) + 1;
console.log(
  `capture-atlas-route-prices: ${fixture.source.documentsRead} docs, ${fixture.source.documentsWithXPaymentInfo} with x-payment-info, ` +
    `${fixture.source.markedPaths} marked paths; ${routes.length} probed routes (${Object.entries(statusCounts)
      .map(([status, count]) => `${status}:${count}`)
      .join(" ")})`,
);
if (!DRY) {
  writeFileSync(OUT, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`capture-atlas-route-prices: wrote ${OUT}`);
}
if (routes.length === 0) process.exit(1);

#!/usr/bin/env node
/**
 * Read the per-resource manifest price for a no-mark doc and compare it with the 402 (#1532 / R507).
 *
 *   node scripts/capture-manifest-prices.mjs --hosts maraventanoindex.com,latam.brunopompeo.com.br,toolguard.grindfree.net \
 *     --out data/host-liveness/manifest-price-2026-12-25.json
 *
 * For each host: GET `/.well-known/x402`, read the price from whichever shape it uses
 * (`resources[].price_usd`, top-level `accepts[].amount`, or the `pricing` URL's `routes[].price`),
 * fetch the pricing file when the manifest names one, then probe every listed resource. A resource whose
 * method is the literal `GET-or-POST` is probed with both GET and POST and the two 402 amounts must agree;
 * any other resource is probed with the method it states, or GET when it states none.
 *
 * `priceAgrees` is recorded per resource: true only when the manifest price (USD × 1e6, or the atomic
 * accepts amount) equals the measured 402 `accepts[0].amount`. The 402 stays the authority; this records
 * agreement, it does not decide payability.
 *
 * Exit 0 wrote the capture · 1 no host · 2 unreadable input.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compareManifestPrice, agreementSentence, readManifestPriceShape, summarizeManifestPrice } from "./lib/host-manifest-price.mjs";

const UA = "PayStage manifest-price read (+https://402board.com/method)";

function readArg(argv, name) {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : undefined;
}

async function fetchDocument(url, { fetchImpl = fetch, timeoutMs = 15_000, method = "GET" } = {}) {
  try {
    const response = await fetchImpl(url, {
      method,
      redirect: "follow",
      headers: { accept: "application/json, */*", "user-agent": UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    return { status: response.status, text, headers: response.headers, error: null };
  } catch (error) {
    return { status: null, text: "", headers: null, error: String(error?.message ?? error).slice(0, 120) };
  }
}

function parseJson(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/** The first amount in a 402, from the base64 `payment-required` header or the body, as atomic micro-USDC. */
export function challengeAmount(headers, text) {
  const header = headers?.get?.("payment-required") ?? headers?.get?.("x-payment-required") ?? null;
  const payloads = [];
  if (typeof header === "string" && header.trim() !== "") {
    try {
      payloads.push(JSON.parse(Buffer.from(header.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")));
    } catch {
      /* the header was not base64 JSON */
    }
  }
  const body = parseJson(text);
  if (body) payloads.push(body);
  for (const payload of payloads) {
    const accepts = Array.isArray(payload?.accepts) ? payload.accepts : [];
    for (const accept of accepts) {
      if (!accept || typeof accept !== "object") continue;
      const raw = accept.amount ?? accept.maxAmountRequired ?? null;
      if (raw === null || raw === undefined) continue;
      const n = Number(raw);
      if (Number.isSafeInteger(n)) return { amountMicroUsd: n, field: accept.amount !== undefined ? "amount" : "maxAmountRequired" };
    }
  }
  return { amountMicroUsd: null, field: null };
}

/** One host's manifest price record, with a 402 probe per listed resource. */
export async function captureHost(host, options = {}) {
  const clean = String(host ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  const origin = `https://${clean}`;
  const manifestUrl = `${origin}/.well-known/x402`;
  const readAt = options.readAt ?? new Date().toISOString().slice(0, 10);
  const manifestRead = await fetchDocument(manifestUrl, options);
  const manifest = parseJson(manifestRead.text);
  let pricing = null;
  let pricingStatus = null;
  const pricingUrl = typeof manifest?.pricing === "string" ? manifest.pricing : null;
  if (pricingUrl) {
    const pricingRead = await fetchDocument(pricingUrl, options);
    pricingStatus = pricingRead.status;
    pricing = parseJson(pricingRead.text);
  }
  const read = readManifestPriceShape(manifest, { host: clean, pricing });

  const resources = [];
  for (const entry of read.resources) {
    const methods = entry.methods.length > 0 ? entry.methods : ["GET"];
    const probes = [];
    for (const method of methods) {
      const result = await fetchDocument(entry.url, { ...options, method });
      const challenge = result.status === 402 ? challengeAmount(result.headers, result.text) : { amountMicroUsd: null, field: null };
      probes.push({ method, status: result.status, error: result.error, amountMicroUsd: challenge.amountMicroUsd, amountField: challenge.field });
    }
    const paid = probes.filter((probe) => probe.status === 402 && probe.amountMicroUsd !== null);
    const amounts = [...new Set(paid.map((probe) => probe.amountMicroUsd))];
    const challengeAmountMicroUsd = paid.length > 0 ? paid[0].amountMicroUsd : null;
    const bothMethodsAgree = entry.methodEither ? paid.length === 2 && amounts.length === 1 : null;
    resources.push({
      ...entry,
      challenge: {
        status: probes[0]?.status ?? null,
        amountMicroUsd: challengeAmountMicroUsd,
        amountField: paid[0]?.amountField ?? null,
        methodsProbed: probes.map((probe) => probe.method),
        bothMethods402: entry.methodEither ? probes.every((probe) => probe.status === 402) : null,
        bothMethodsAgree,
      },
      challengeAmountMicroUsd,
      priceAgrees: compareManifestPrice(entry.manifestAmountMicroUsd, challengeAmountMicroUsd),
    });
  }

  return {
    host: clean,
    origin,
    readAt,
    manifestUrl,
    manifestStatus: manifestRead.status,
    manifestShape: read.shape,
    pricingUrl,
    pricingStatus,
    notes: read.notes,
    resourceCount: resources.length,
    agreeCount: resources.filter((resource) => resource.priceAgrees === true).length,
    disagrees: resources.filter((resource) => resource.priceAgrees === false).length,
    resources,
  };
}

/** Read every host and build the capture file the 402board view renders. */
export async function captureManifestPrices(hosts, options = {}) {
  const cleanHosts = [...new Set((Array.isArray(hosts) ? hosts : []).map((host) => String(host ?? "").trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  const rows = [];
  for (const host of cleanHosts) rows.push(await captureHost(host, options));
  const readAt = options.readAt ?? new Date().toISOString().slice(0, 10);
  const capture = {
    schema: "manifest-price-capture/1",
    at: readAt,
    readAt,
    question:
      "For the no-mark docs that publish /.well-known/x402, what price does the manifest carry per resource in each of its three shapes, and does it agree with the 402 challenge amount?",
    source: `R507 (2026-12-16): three no-mark docs that publish /.well-known/x402 — ${cleanHosts.join(", ")}`,
    method: {
      manifest: "GET /.well-known/x402 and read the per-resource price from resources[].price_usd, top-level accepts[].amount, or a pricing URL's routes[].price",
      pricing: "GET the pricing URL when the manifest carries one",
      challenge: "one 402 probe per listed resource with the method the manifest states (GET when it states none); compare the manifest price in micro-USD with the 402 accepts[0].amount",
      method: "GET-or-POST is either method (GET and POST), never an invalid HTTP method string; both 402 amounts must agree",
      authority: "the 402 challenge stays the authority for pay/deny; the manifest price is for discovery and sorting",
    },
    summary: summarizeManifestPrice(rows),
    agreementLine: "",
    hosts: rows,
  };
  capture.agreementLine = agreementSentence(capture);
  return capture;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`usage: node scripts/capture-manifest-prices.mjs --hosts host1,host2 [--out file] [--input file] [--read-at YYYY-MM-DD]

Fetches each host's /.well-known/x402 (and pricing file), probes every listed resource, and writes
a manifest-price-capture/1 file. Exit 0 wrote · 1 no host · 2 unreadable input.`);
    return;
  }
  const hostsFlag = readArg(argv, "hosts");
  const inputPath = readArg(argv, "input");
  let hosts = [];
  if (hostsFlag) {
    hosts = hostsFlag.split(",").map((host) => host.trim()).filter(Boolean);
  } else if (inputPath) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(resolve(inputPath), "utf8"));
    } catch (error) {
      console.error(`capture-manifest-prices: cannot read ${inputPath}: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
    const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.hosts) ? parsed.hosts : [];
    hosts = rows.map((row) => (typeof row === "string" ? row : row?.host)).filter(Boolean);
  }
  if (hosts.length === 0) {
    console.error("capture-manifest-prices: no host given (--hosts or --input)");
    process.exit(1);
  }
  const readAt = readArg(argv, "read-at") ?? new Date().toISOString().slice(0, 10);
  const out = resolve(readArg(argv, "out") ?? `data/host-liveness/manifest-price-${readAt}.json`);
  const capture = await captureManifestPrices(hosts, { readAt });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(capture, null, 2)}\n`);
  const summary = capture.summary;
  console.log(
    `capture-manifest-prices: ${summary.hosts} host(s), ${summary.resources} resource(s), ${summary.agree} agree, ` +
      `${summary.disagree} disagree, ${summary.unmeasured} unmeasured, ${summary.eitherMethodResources} GET-or-POST; wrote ${out}`,
  );
  console.log(capture.agreementLine);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}

#!/usr/bin/env node
/**
 * Guard the intel402 host split (#1992).
 *
 * The split is:
 *   - discovery lives on intel402.xyz (the static site and its llms.txt, sitemap,
 *     .well-known/x402 and openapi.json);
 *   - the paid routes live on api.paystage.xyz/v1/intel402/* and nowhere else;
 *   - one Agentic Commerce product covers those routes (api.paystage.xyz); no second
 *     product or manifest names intel402.xyz as an endpoint/product.
 *
 * R910's 2026-12-25 probe saw 404 for /.well-known/x402 and /openapi.json on intel402.xyz
 * because the Pages deploy was stale (R886). origin/main publishes both as discovery files
 * there (#1149) and the pages say so; requiring 404 on them would delete live discovery.
 * The guard therefore asserts:
 *   - intel402.xyz/v1/intel402/* answers 404 (the API paths are not served on the Pages host);
 *   - intel402.xyz/.well-known/x402 and /openapi.json answer 200 as discovery, and every
 *     resource/server they publish points at api.paystage.xyz, never intel402.xyz;
 *   - POST api.paystage.xyz/v1/intel402/seller?host=api.exa.ai answers 402 with payTo
 *     0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE and amount 20000 ($0.02), eip155:8453;
 *   - the intel402 pages state the split (discovery at intel402.xyz; routes at api.paystage.xyz);
 *   - no second Agentic Commerce product or manifest names intel402.xyz.
 *
 *   node scripts/check-intel402-host-split.mjs            # offline source guards (CI)
 *   node scripts/check-intel402-host-split.mjs --live     # also probe both live hosts
 *
 * Exit 0 all checks pass · 1 a rule is broken · 2 a required source is unreadable.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LIVE = process.argv.includes("--live");

export const INTEL_ORIGIN = "https://intel402.xyz";
export const API_ORIGIN = "https://api.paystage.xyz";
export const SELLER_PATH = "/v1/intel402/seller?host=api.exa.ai";
export const EXPECTED_PAY_TO = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";
export const EXPECTED_AMOUNT = "20000";
export const EXPECTED_NETWORK = "eip155:8453";

/** Every route under /v1/intel402/* must 404 on the discovery host; the last is an unknown route. */
const INTEL_API_PROBE_PATHS = [
  "/v1/intel402/seller",
  "/v1/intel402/category",
  "/v1/intel402/cost",
  "/v1/intel402/wallet",
  "/v1/intel402/ask",
  "/v1/intel402/not-a-route",
];

export const REQUIRED_PAGES = [
  "index.html",
  "seller.html",
  "category.html",
  "cost.html",
  "pricing.html",
  "quickstart.html",
  "method.html",
  "missing-api.html",
  "status.html",
  "terms.html",
  "privacy.html",
];

const X402_FILE = "apps/intel402/.well-known/x402";
const OPENAPI_FILE = "apps/intel402/openapi.json";
const SELLER_MANIFEST = "apps/hosted/src/seller-manifest.json";
const PRODUCT_REGISTRY = "apps/console/src/lib/agentic-commerce-products.json";
const MANIFEST_SOURCES = [
  SELLER_MANIFEST,
  X402_FILE,
  OPENAPI_FILE,
  "apps/console/src/lib/agent-manifest.ts",
  "apps/console/src/app/llms.txt/route.ts",
];

/** Every page must state the split in words (#1992). */
export const HOST_SPLIT = /discovery is at intel402\.xyz;\s*the (?:paid )?routes are at api\.paystage\.xyz\/v1\/intel402/i;

/** A route or endpoint placed on the Pages host is the split breaking. */
const INTEL_API_URL = /https?:\/\/intel402\.xyz\/(?:v1(?:\/|$)|\/?mcp\b)/i;

const isApiUrl = (value) => typeof value === "string" && (value === API_ORIGIN || value.startsWith(`${API_ORIGIN}/`));
const namesIntel = (value) => typeof value === "string" && /(?:^|[/.])intel402\.xyz(?:\/|$)/i.test(value);

/**
 * Pure source assertions. `read(path)` returns the file text or null.
 * Exported so the negative fixture can mutate one file at a time.
 */
export function evaluateIntel402Sources(read) {
  const assertions = [];
  const problems = [];
  const record = (name, ok, detail) => {
    assertions.push({ name, ok, detail });
    if (!ok) problems.push(`${name}: ${detail}`);
  };

  // 1. Every required page states the split and never puts the API on intel402.xyz.
  for (const file of REQUIRED_PAGES) {
    const rel = `apps/intel402/${file}`;
    const source = read(rel);
    if (source === null) {
      record(`page ${file} exists`, false, `${rel} is missing`);
      continue;
    }
    record(`${file} states the host split`, HOST_SPLIT.test(source), `${rel} does not say "Discovery is at intel402.xyz; the paid routes are at api.paystage.xyz/v1/intel402"`);
    record(`${file} has no API route on intel402.xyz`, !INTEL_API_URL.test(source), `${rel} links an API route on intel402.xyz`);
  }

  // 2. Discovery manifests on intel402.xyz publish routes on api.paystage.xyz only.
  const x402Text = read(X402_FILE);
  if (x402Text === null) {
    record("intel402 .well-known/x402 exists", false, `${X402_FILE} is missing`);
  } else {
    let x402 = null;
    try {
      x402 = JSON.parse(x402Text);
    } catch (error) {
      record("intel402 .well-known/x402 parses", false, `${X402_FILE} is not valid JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
    if (x402) {
      const resources = Array.isArray(x402.resources) ? x402.resources : [];
      record("intel402 .well-known/x402 lists resources", resources.length > 0, `${X402_FILE} has no resources[]`);
      const bad = resources.filter((resource) => !isApiUrl(resource) || namesIntel(resource));
      record(
        "intel402 .well-known/x402 points routes at api.paystage.xyz",
        resources.length > 0 && bad.length === 0 && !x402Text.includes("intel402.xyz/v1"),
        `resources not on ${API_ORIGIN}: ${bad.join(", ") || "(none, or empty resources)"}`,
      );
    }
  }

  const openapiText = read(OPENAPI_FILE);
  if (openapiText === null) {
    record("intel402 openapi.json exists", false, `${OPENAPI_FILE} is missing`);
  } else {
    let doc = null;
    try {
      doc = JSON.parse(openapiText);
    } catch (error) {
      record("intel402 openapi.json parses", false, `${OPENAPI_FILE} is not valid JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
    if (doc) {
      const servers = Array.isArray(doc.servers) ? doc.servers.map((server) => server?.url) : [];
      const badServers = servers.filter((url) => !isApiUrl(url) || namesIntel(url));
      record(
        "intel402 openapi.json servers are api.paystage.xyz",
        servers.length > 0 && badServers.length === 0,
        `servers not on ${API_ORIGIN}: ${badServers.join(", ") || "(none)"}`,
      );
      const paths = Object.keys(doc.paths ?? {});
      const badPaths = paths.filter((path) => !path.startsWith("/v1/intel402/"));
      record(
        "intel402 openapi.json declares only /v1/intel402 routes",
        paths.length > 0 && badPaths.length === 0,
        `unexpected paths: ${badPaths.join(", ") || "(none)"}`,
      );
    }
  }

  // 3. The seller manifest keeps every intel402 resource on the API host too.
  const sellerManifestText = read(SELLER_MANIFEST);
  if (sellerManifestText === null) {
    record("seller manifest exists", false, `${SELLER_MANIFEST} is missing`);
  } else {
    let manifest = null;
    try {
      manifest = JSON.parse(sellerManifestText);
    } catch (error) {
      record("seller manifest parses", false, `${SELLER_MANIFEST} is not valid JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
    if (manifest) {
      const routes = Array.isArray(manifest.routes) ? manifest.routes : [];
      const intelRoutes = routes.filter((route) => typeof route?.resource === "string" && route.resource.includes("/v1/intel402/"));
      const bad = intelRoutes.filter((route) => !isApiUrl(route.resource) || namesIntel(route.resource));
      record(
        "seller manifest keeps intel402 routes on api.paystage.xyz",
        intelRoutes.length > 0 && bad.length === 0,
        intelRoutes.length === 0
          ? `${SELLER_MANIFEST} names no /v1/intel402/ resource`
          : `intel402 resources on another host: ${bad.map((route) => route.resource).join(", ")}`,
      );
    }
  }

  // 4. No second Agentic Commerce product names intel402.xyz. When a product registry
  //    exists it must be api.paystage.xyz only; a product whose id/endpoint/iss is
  //    intel402.xyz is a second product on a second endpoint host.
  const registryText = read(PRODUCT_REGISTRY);
  if (registryText === null) {
    record(
      "product registry names no intel402.xyz product",
      true,
      `${PRODUCT_REGISTRY} is not present yet; manifest scan below still applies`,
    );
  } else {
    let registry = null;
    try {
      registry = JSON.parse(registryText);
    } catch (error) {
      record("product registry parses", false, `${PRODUCT_REGISTRY} is not valid JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
    if (registry) {
      const products = Array.isArray(registry.products) ? registry.products : [];
      const intelProducts = products.filter((product) => JSON.stringify(product).includes("intel402.xyz"));
      record(
        "product registry names no intel402.xyz product",
        intelProducts.length === 0,
        `parse product(s) on intel402.xyz: ${intelProducts.map((product) => product?.id ?? "(no id)").join(", ")}`,
      );
      record(
        "product registry has one Agentic Commerce product",
        products.length === 1 && products[0]?.id === "api.paystage.xyz",
        `expected exactly api.paystage.xyz, found ${products.map((product) => product?.id).join(", ") || "none"}`,
      );
    }
  }

  // 5. No manifest or agent-facing manifest source points an endpoint at intel402.xyz.
  for (const rel of MANIFEST_SOURCES) {
    const source = read(rel);
    if (source === null) {
      record(`manifest ${rel} exists`, false, `${rel} is missing`);
      continue;
    }
    record(`manifest ${rel} names no endpoint on intel402.xyz`, !INTEL_API_URL.test(source), `${rel} contains an API/mcp URL on intel402.xyz`);
    if (rel.endsWith(".json")) {
      let parsed = null;
      try {
        parsed = JSON.parse(source);
      } catch {
        // JSON parse failures are reported by the specific assertions above.
      }
      if (parsed) {
        const serialized = JSON.stringify(parsed);
        // Endpoint-ish keys may not use intel402.xyz as their host.
        const badEndpoint = /"(?:endpoint|endpointUrl|endpoints|resource|resources|iss|productId|product_id)"\s*:\s*(?:\[[^\]]*?"https?:\/\/intel402\.xyz[^\]]*?\]|"[^"]*intel402\.xyz[^"]*")/i.exec(serialized);
        record(
          `manifest ${rel} has no Agentic Commerce endpoint on intel402.xyz`,
          !badEndpoint,
          `${rel} declares ${badEndpoint?.[0]?.slice(0, 120) ?? "an endpoint"} on intel402.xyz`,
        );
      }
    }
  }

  return { assertions, problems };
}

/** Decode the base64 PAYMENT-REQUIRED challenge header into the x402 object. */
export function decodePaymentRequired(header) {
  if (typeof header !== "string" || header.trim() === "") return null;
  try {
    return JSON.parse(Buffer.from(header.trim(), "base64").toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Pure live-response assertions. `responses` has:
 *   intelRoutes: { [path]: number }        status for GET intel402.xyz<path>
 *   intelX402:   { status, text }          intel402.xyz/.well-known/x402
 *   intelOpenapi:{ status, text }          intel402.xyz/openapi.json
 *   apiSeller:   { status, paymentRequired } api.paystage.xyz/v1/intel402/seller?host=api.exa.ai
 *   apiX402:     { status, text }          api.paystage.xyz/.well-known/x402
 */
export function evaluateIntel402Live(responses) {
  const assertions = [];
  const problems = [];
  const record = (name, ok, detail) => {
    assertions.push({ name, ok, detail });
    if (!ok) problems.push(`${name}: ${detail}`);
  };

  for (const path of INTEL_API_PROBE_PATHS) {
    const status = responses.intelRoutes?.[path];
    record(`intel402.xyz ${path} answers 404`, status === 404, `expected 404, got ${status ?? "no response"}`);
  }

  // Discovery files stay on intel402.xyz (200) and publish routes on api.paystage.xyz only.
  const intelX402 = responses.intelX402;
  record("intel402.xyz /.well-known/x402 answers 200", intelX402?.status === 200, `expected 200, got ${intelX402?.status ?? "no response"}`);
  let intelX402Doc = null;
  try {
    intelX402Doc = intelX402?.text ? JSON.parse(intelX402.text) : null;
  } catch {
    intelX402Doc = null;
  }
  const intelX402Resources = Array.isArray(intelX402Doc?.resources) ? intelX402Doc.resources : [];
  record(
    "intel402.xyz /.well-known/x402 routes only to api.paystage.xyz",
    intelX402Resources.length > 0 && intelX402Resources.every((resource) => isApiUrl(resource) && !namesIntel(resource)),
    `resources: ${intelX402Resources.join(", ") || "none"}`,
  );

  const intelOpenapi = responses.intelOpenapi;
  record("intel402.xyz /openapi.json answers 200", intelOpenapi?.status === 200, `expected 200, got ${intelOpenapi?.status ?? "no response"}`);
  let intelOpenapiDoc = null;
  try {
    intelOpenapiDoc = intelOpenapi?.text ? JSON.parse(intelOpenapi.text) : null;
  } catch {
    intelOpenapiDoc = null;
  }
  const intelServers = Array.isArray(intelOpenapiDoc?.servers) ? intelOpenapiDoc.servers.map((s) => s?.url) : [];
  record(
    "intel402.xyz /openapi.json serves the api.paystage.xyz server",
    intelServers.length > 0 && intelServers.every((url) => isApiUrl(url) && !namesIntel(url)),
    `servers: ${intelServers.join(", ") || "none"}`,
  );

  // The paid route on the API host answers 402 with the stated payee and price.
  const apiSeller = responses.apiSeller;
  record("api.paystage.xyz /v1/intel402/seller answers 402", apiSeller?.status === 402, `expected 402, got ${apiSeller?.status ?? "no response"}`);
  const challenge = decodePaymentRequired(apiSeller?.paymentRequired);
  record("api.paystage.xyz seller returns a PAYMENT-REQUIRED challenge", challenge !== null, "PAYMENT-REQUIRED header is missing or not base64 JSON");
  const accepts = Array.isArray(challenge?.accepts) ? challenge.accepts : [];
  const expected = accepts.find(
    (accept) =>
      typeof accept?.payTo === "string" &&
      accept.payTo.toLowerCase() === EXPECTED_PAY_TO.toLowerCase() &&
      String(accept?.amount) === EXPECTED_AMOUNT &&
      String(accept?.network) === EXPECTED_NETWORK,
  );
  record(
    "api.paystage.xyz seller challenge has the stated payTo and amount",
    Boolean(expected),
    `expected payTo ${EXPECTED_PAY_TO} / amount ${EXPECTED_AMOUNT} / ${EXPECTED_NETWORK}; got ${accepts
      .map((accept) => `${accept?.payTo}/${accept?.amount}/${accept?.network}`)
      .join(" · ") || "no accepts"}`,
  );

  // The API host's own discovery manifest lists only its own routes.
  const apiX402 = responses.apiX402;
  record("api.paystage.xyz /.well-known/x402 answers 200", apiX402?.status === 200, `expected 200, got ${apiX402?.status ?? "no response"}`);
  let apiX402Doc = null;
  try {
    apiX402Doc = apiX402?.text ? JSON.parse(apiX402.text) : null;
  } catch {
    apiX402Doc = null;
  }
  const apiX402Resources = Array.isArray(apiX402Doc?.resources) ? apiX402Doc.resources : [];
  record(
    "api.paystage.xyz /.well-known/x402 lists only api.paystage.xyz resources",
    apiX402Resources.length > 0 && apiX402Resources.every((resource) => isApiUrl(resource) && !namesIntel(resource)),
    `resources on another host: ${apiX402Resources.filter((r) => !isApiUrl(r) || namesIntel(r)).join(", ") || "none"}`,
  );

  return { assertions, problems };
}

async function fetchText(url, init) {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000), ...init });
  const text = await response.text();
  return { status: response.status, text, headers: response.headers };
}

async function collectLive() {
  const [intelStatuses, intelX402, intelOpenapi, apiSeller, apiX402] = await Promise.all([
    Promise.all(INTEL_API_PROBE_PATHS.map(async (path) => [path, (await fetchText(`${INTEL_ORIGIN}${path}`)).status])),
    fetchText(`${INTEL_ORIGIN}/.well-known/x402`),
    fetchText(`${INTEL_ORIGIN}/openapi.json`),
    fetchText(`${API_ORIGIN}${SELLER_PATH}`, { method: "POST" }),
    fetchText(`${API_ORIGIN}/.well-known/x402`),
  ]);
  return {
    intelRoutes: Object.fromEntries(intelStatuses),
    intelX402,
    intelOpenapi,
    apiSeller: {
      status: apiSeller.status,
      paymentRequired: apiSeller.headers.get("payment-required"),
    },
    apiX402,
  };
}

async function main() {
  // Offline source guards need the real tree; exit 2 when a required file is unreadable.
  const source = evaluateIntel402Sources((relative) => {
    try {
      return readFileSync(resolve(ROOT, relative), "utf8");
    } catch {
      return null;
    }
  });
  for (const assertion of source.assertions) {
    console.log(`  ${assertion.ok ? "ok  " : "FAIL"} ${assertion.name}${assertion.ok ? "" : ` — ${assertion.detail}`}`);
  }
  if (source.problems.length > 0) {
    console.error(`intel402-host-split: FAIL (${source.problems.length})`);
    for (const problem of source.problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  if (LIVE) {
    let live;
    try {
      live = evaluateIntel402Live(await collectLive());
    } catch (error) {
      console.error(`intel402-host-split --live: network error — ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
    for (const assertion of live.assertions) {
      console.log(`  ${assertion.ok ? "ok  " : "FAIL"} ${assertion.name}${assertion.ok ? "" : ` — ${assertion.detail}`}`);
    }
    if (live.problems.length > 0) {
      console.error(`intel402-host-split --live: FAIL (${live.problems.length})`);
      for (const problem of live.problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    console.log(
      `intel402-host-split --live: ok — intel402.xyz serves discovery (200 on /.well-known/x402 and /openapi.json, routes on api.paystage.xyz only) and 404 on /v1/intel402/*; ` +
        `POST api.paystage.xyz${SELLER_PATH} answers 402 with payTo ${EXPECTED_PAY_TO} / ${EXPECTED_AMOUNT} (${EXPECTED_NETWORK})`,
    );
    return;
  }

  console.log(
    "intel402-host-split: ok — pages state discovery at intel402.xyz / routes at api.paystage.xyz; " +
      "discovery manifests point routes only at api.paystage.xyz; no second Agentic Commerce product or manifest names intel402.xyz",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}

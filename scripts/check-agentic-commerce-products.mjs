#!/usr/bin/env node
/**
 * Agentic Commerce product identity guard (row #1927).
 *
 * The row: do not split a property into a second Agentic Commerce product until it has its own x402
 * endpoint host. The product is `https://api.paystage.xyz` (one endpoint URL per API delivery
 * option, R702); a property becomes a product only when it serves its own x402 endpoint, with its
 * own product ID, quote-signing key and `iss` — and no property is listed while its endpoint 404s.
 *
 *   node scripts/check-agentic-commerce-products.mjs            # offline; never hits the network
 *   node scripts/check-agentic-commerce-products.mjs --live     # also probe each listed endpoint
 *
 * It reads `docs/state/agentic-commerce-products.json` (the register), the committed x402 route
 * list in `apps/hosted/src/x402-discovery.ts`, and the policy note named by the register. Exit 0
 * clean, 1 one or more problems (including an unreadable input or an unreachable `--live` probe).
 *
 * Offline failure classes:
 *   a) a product on a host other than the one registered host that is not a complete listed product
 *      (its own productId, quote-signing key, iss = endpoint URL) — a property split without a host;
 *   b) a listed product whose endpoint host has no known x402 route in the committed route list;
 *   c) a property named as a product while the register says it is not an endpoint host
 *      (intel402.xyz, api.intel402.xyz, vouchguard.app);
 *   d) a listed product missing productId, quote-signing key, or with `iss` not equal to endpointUrl;
 *   e) a property with no endpoint host of its own listed on a product (a split, even inside the
 *      shared host), or the same property on two products.
 *
 * Live failure classes (`--live`): GET on `/.well-known/x402` for each product's endpoint origin
 * answers 404 or non-2xx, cannot be resolved/reached, does not return JSON, or names no paid
 * resource under the product's endpoint URL. That last clause is the intel402 case: a discovery
 * document is not its own endpoint host. A 404 on the endpoint's bare base URL is NOT by itself a
 * failure: the valid product `https://api.paystage.xyz/` answers 404 at `/` while its POST-only
 * paid routes answer 404 to GET; `/.well-known/x402` (200, with same-host resources) is the
 * endpoint-health proxy. A `--live` network failure fails closed (exit 1).
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const REGISTER_PATH = "docs/state/agentic-commerce-products.json";
export const KNOWN_ROUTES_SOURCE = "apps/hosted/src/x402-discovery.ts";
export const POLICY_SECTION = "Policy (row 1927)";
export const POLICY_KEY_SENTENCE =
  "The single Agentic Commerce product is `https://api.paystage.xyz`; a property gets its own product only when it serves its own x402 endpoint host.";

const nonEmpty = (value) => typeof value === "string" && value.trim() !== "";

/**
 * The committed x402 route list: `X402_RESOURCES` in the hosted discovery module. The check adds
 * no URLs of its own, so the offline rule is exactly "the code says this host has a paid route".
 */
export function parseKnownX402Routes(source) {
  const base = /export const X402_BASE\s*=\s*["'`]([^"'`]+)["'`]/.exec(source)?.[1] ?? null;
  const start = source.indexOf("export const X402_RESOURCES");
  if (start < 0) return { base, routes: [] };
  const open = source.indexOf("[", start);
  const close = source.indexOf("];", open);
  if (open < 0 || close < 0) return { base, routes: [] };
  const block = source.slice(open, close);
  const routes = [];
  for (const match of block.matchAll(/`\$\{X402_BASE\}([^`]+)`/g)) {
    if (base) routes.push(new URL(match[1], base).href);
  }
  for (const match of block.matchAll(/["'`](https?:\/\/[^"'`\s]+)["'`]/g)) routes.push(match[1]);
  return { base, routes: [...new Set(routes)] };
}

const routeList = (knownRoutes) => {
  if (Array.isArray(knownRoutes)) return knownRoutes;
  if (Array.isArray(knownRoutes?.routes)) return knownRoutes.routes;
  return [];
};

/** True when `resourceUrl` is the endpoint itself or sits under its path prefix on the same origin. */
export function isUnderEndpoint(endpointUrl, resourceUrl) {
  let endpoint;
  let resource;
  try {
    endpoint = new URL(endpointUrl);
    resource = new URL(resourceUrl);
  } catch {
    return false;
  }
  if (endpoint.origin !== resource.origin) return false;
  const prefix = endpoint.pathname.replace(/\/+$/, "");
  const path = resource.pathname.replace(/\/+$/, "");
  return prefix === "" || path === prefix || path.startsWith(`${prefix}/`);
}

const labelOf = (product, index) =>
  nonEmpty(product?.name) ? `product ${product.name}` : `product[${index}]`;

/**
 * Offline audit of the register. Pure: takes the register object, the known route URLs, and the
 * policy note text; returns a list of one-line problems (empty means clean).
 */
export function auditRegister({ register, knownRoutes = [], policyNote = null } = {}) {
  const problems = [];
  if (!register || typeof register !== "object") return ["register is not a JSON object"];

  const sharedHost = nonEmpty(register.registeredEndpointHost)
    ? register.registeredEndpointHost.trim().toLowerCase()
    : null;
  if (!sharedHost) problems.push("register.registeredEndpointHost is missing");
  else if (sharedHost !== "api.paystage.xyz") {
    problems.push(
      `register.registeredEndpointHost is ${sharedHost}; row 1927 names api.paystage.xyz as the only registered Agentic Commerce endpoint host`,
    );
  }

  if (!nonEmpty(register.policyNote)) problems.push("register.policyNote must name the policy note");
  if (!nonEmpty(register.policySection)) problems.push("register.policySection must name the policy section");
  else if (register.policySection !== POLICY_SECTION) {
    problems.push(`register.policySection is "${register.policySection}"; expected "${POLICY_SECTION}"`);
  }
  if (typeof policyNote === "string") {
    const section = nonEmpty(register.policySection) ? register.policySection : POLICY_SECTION;
    if (!policyNote.includes(`## ${section}`)) {
      problems.push(`policy note has no "## ${section}" section`);
    }
    if (!policyNote.includes(POLICY_KEY_SENTENCE)) {
      problems.push("policy note does not carry the row 1927 key sentence (api.paystage.xyz is the single product; a property needs its own x402 endpoint host)");
    }
  } else {
    problems.push("policy note text was not supplied, so the documented policy cannot be checked");
  }

  if (!Array.isArray(register.candidates)) problems.push("register.candidates must be an array");
  if (!Array.isArray(register.propertiesWithoutEndpointHost)) {
    problems.push("register.propertiesWithoutEndpointHost must be an array");
  } else if (register.propertiesWithoutEndpointHost.length > 0) {
    for (const value of register.propertiesWithoutEndpointHost) {
      problems.push(
        `propertiesWithoutEndpointHost names ${JSON.stringify(value)} — a property listed as a product without an x402 endpoint host must not be in the register`,
      );
    }
  }

  const candidateByName = new Map();
  for (const [index, candidate] of (Array.isArray(register.candidates) ? register.candidates : []).entries()) {
    if (!candidate || typeof candidate !== "object" || !nonEmpty(candidate.property)) {
      problems.push(`candidate[${index}] has no property name`);
      continue;
    }
    if (typeof candidate.ownEndpointHost !== "boolean") {
      problems.push(`candidate ${candidate.property} must set ownEndpointHost to true or false`);
    }
    const names = [candidate.property, ...(Array.isArray(candidate.aliases) ? candidate.aliases : [])];
    for (const name of names) {
      if (nonEmpty(name)) candidateByName.set(name.trim().toLowerCase(), candidate);
    }
  }

  if (!Array.isArray(register.products) || register.products.length === 0) {
    problems.push("register.products must be a non-empty array");
    return problems;
  }

  const routes = routeList(knownRoutes);
  const seenIds = new Map();
  const seenKeys = new Map();
  const propertyOwner = new Map();

  for (const [index, product] of register.products.entries()) {
    const label = labelOf(product, index);
    if (!product || typeof product !== "object") {
      problems.push(`${label} is not an object`);
      continue;
    }
    if (!nonEmpty(product.endpointUrl)) {
      problems.push(`${label} has no endpointUrl`);
      continue;
    }
    let endpoint;
    try {
      endpoint = new URL(product.endpointUrl);
    } catch {
      problems.push(`${label} endpointUrl is not a URL: ${product.endpointUrl}`);
      continue;
    }
    if (endpoint.protocol !== "https:") {
      problems.push(`${label} endpointUrl must be https: ${product.endpointUrl}`);
    }

    const status = product.listingStatus;
    const listed = status === "listed";
    const pending = status === "pending listing";
    if (!listed && !pending) {
      problems.push(`${label} must set listingStatus to "listed" or "pending listing"`);
    }

    if (!nonEmpty(product.iss)) {
      problems.push(`${label} missing iss (it must equal endpointUrl character for character)`);
    } else if (product.iss !== product.endpointUrl) {
      problems.push(`${label} iss ${product.iss} must equal the endpoint URL ${product.endpointUrl} character for character`);
    }

    if (listed) {
      if (!nonEmpty(product.productId)) problems.push(`${label} is listed without a productId`);
      if (!nonEmpty(product.quoteSigningKey)) problems.push(`${label} is listed without a quote-signing key`);
    } else {
      for (const field of ["productId", "quoteSigningKey"]) {
        if (product[field] !== null && product[field] !== undefined && !nonEmpty(product[field])) {
          problems.push(`${label} ${field} is present but empty; use null while pending`);
        }
      }
    }

    if (nonEmpty(product.productId)) {
      if (seenIds.has(product.productId)) {
        problems.push(`${label} reuses productId ${product.productId} from ${seenIds.get(product.productId)}; each product needs its own`);
      } else seenIds.set(product.productId, label);
    }
    if (nonEmpty(product.quoteSigningKey)) {
      if (seenKeys.has(product.quoteSigningKey)) {
        problems.push(`${label} reuses quote-signing key ${product.quoteSigningKey} from ${seenKeys.get(product.quoteSigningKey)}; each product needs its own`);
      } else seenKeys.set(product.quoteSigningKey, label);
    }

    const secondHost = sharedHost !== null && endpoint.hostname.toLowerCase() !== sharedHost;
    if (secondHost) {
      // A second endpoint host is allowed only as its own complete, listed product.
      if (!listed) {
        problems.push(
          `${label} uses endpoint host ${endpoint.hostname} but is "${status ?? "unset"}"; a property's own host must be a listed product with its own productId, quote-signing key and iss`,
        );
      }
    }

    const properties = Array.isArray(product.properties)
      ? product.properties.filter((value) => typeof value === "string" && value.trim() !== "")
      : [];
    if (properties.length === 0) {
      problems.push(`${label} properties must name at least one property`);
    }
    for (const rawProperty of properties) {
      const property = rawProperty.trim().toLowerCase();
      const candidate = candidateByName.get(property);
      if (candidate && candidate.ownEndpointHost !== true) {
        problems.push(
          `${label} lists ${rawProperty} as a product while the register says it has no x402 endpoint host of its own (${candidate.status ?? "not an endpoint host"})`,
        );
      } else if (candidate && candidate.ownEndpointHost === true) {
        const declared = nonEmpty(candidate.endpointHost) ? candidate.endpointHost.trim().toLowerCase() : null;
        if (!declared) {
          problems.push(`${label} lists ${rawProperty} but the candidate entry has no endpointHost`);
        } else if (declared !== endpoint.hostname.toLowerCase()) {
          problems.push(
            `${label} lists ${rawProperty} with candidate endpointHost ${declared}, but the product endpoint host is ${endpoint.hostname.toLowerCase()}`,
          );
        }
      } else {
        const isSharedOwner = property === "paystage" && sharedHost !== null && endpoint.hostname.toLowerCase() === sharedHost;
        const isOwnHost = property === endpoint.hostname.toLowerCase();
        if (!isSharedOwner && !isOwnHost) {
          problems.push(
            `${label} lists ${rawProperty} as a product without its own x402 endpoint host (product endpoint is ${product.endpointUrl})`,
          );
        }
      }
      if (propertyOwner.has(property)) {
        problems.push(`${label} and ${propertyOwner.get(property)} both list property ${rawProperty}; one property, one product`);
      } else {
        propertyOwner.set(property, label);
      }
    }

    if (routes.length > 0) {
      const hasRoute = routes.some((route) => isUnderEndpoint(product.endpointUrl, route));
      if (!hasRoute) {
        problems.push(
          `${label} endpoint ${product.endpointUrl} has no known x402 route in the committed route list — a product whose endpoint returns 404 must not be listed`,
        );
      }
    } else if (sharedHost !== null) {
      problems.push("the known x402 route list is empty, so no product listing can be verified offline");
    }
  }

  return problems;
}

/** Live probe, injectable for tests (no network in the test file). */
export async function probeLive({ register, fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const problems = [];
  if (typeof fetchImpl !== "function") return ["--live needs a fetch implementation; none is available"];
  const products = Array.isArray(register?.products) ? register.products : [];
  for (const [index, product] of products.entries()) {
    const label = labelOf(product, index);
    if (!nonEmpty(product?.endpointUrl)) {
      problems.push(`${label} has no endpointUrl to probe`);
      continue;
    }
    let endpoint;
    try {
      endpoint = new URL(product.endpointUrl);
    } catch {
      problems.push(`${label} endpointUrl is not a URL: ${product.endpointUrl}`);
      continue;
    }
    const signal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
    let baseStatus = null;
    try {
      const base = await fetchImpl(endpoint.href, { method: "GET", redirect: "follow", signal });
      baseStatus = base?.status ?? null;
    } catch (error) {
      problems.push(
        `${label} live probe could not reach ${endpoint.href} (${error?.cause?.code ?? error?.name ?? error?.message ?? String(error)}) — a resolution failure fails`,
      );
      continue;
    }

    const discoveryUrl = `${endpoint.origin}/.well-known/x402`;
    let response;
    try {
      response = await fetchImpl(discoveryUrl, { method: "GET", redirect: "follow", signal });
    } catch (error) {
      problems.push(
        `${label} live probe could not reach ${discoveryUrl} (${error?.cause?.code ?? error?.name ?? error?.message ?? String(error)}) — a resolution failure fails`,
      );
      continue;
    }
    const status = Number(response?.status ?? 0);
    const ok = typeof response?.ok === "boolean" ? response.ok : status >= 200 && status < 300;
    if (status === 404) {
      problems.push(
        `${label}: ${discoveryUrl} returned 404 — a property whose endpoint answers 404 must not be listed (base ${endpoint.href} answered ${baseStatus})`,
      );
      continue;
    }
    if (!ok) {
      problems.push(`${label}: ${discoveryUrl} returned ${status} — the endpoint's x402 manifest must answer 200`);
      continue;
    }

    let document;
    try {
      document = typeof response?.json === "function" ? await response.json() : JSON.parse(await response.text());
    } catch {
      problems.push(`${label}: ${discoveryUrl} did not return JSON`);
      continue;
    }
    const resources = Array.isArray(document?.resources)
      ? document.resources.filter((resource) => typeof resource === "string")
      : [];
    const own = resources.filter((resource) => isUnderEndpoint(product.endpointUrl, resource));
    if (own.length === 0) {
      problems.push(
        `${label}: ${discoveryUrl} names no paid resource under ${product.endpointUrl} (${resources.length} resource(s) named) — a discovery pointer is not its own endpoint host`,
      );
    }
  }
  return problems;
}

async function main() {
  const live = process.argv.includes("--live");
  const problems = [];

  let register;
  try {
    register = JSON.parse(readFileSync(join(ROOT, REGISTER_PATH), "utf8"));
  } catch (error) {
    console.error(`agentic-commerce-products: cannot read ${REGISTER_PATH}: ${error.message}`);
    process.exit(1);
  }

  let knownRoutes = [];
  try {
    const source = readFileSync(join(ROOT, KNOWN_ROUTES_SOURCE), "utf8");
    knownRoutes = parseKnownX402Routes(source).routes;
    if (knownRoutes.length === 0) {
      throw new Error("X402_RESOURCES has no x402 route");
    }
  } catch (error) {
    problems.push(`cannot read the known x402 route list (${KNOWN_ROUTES_SOURCE}): ${error.message}`);
  }

  let policyNote = null;
  if (nonEmpty(register.policyNote)) {
    try {
      policyNote = readFileSync(join(ROOT, register.policyNote), "utf8");
    } catch (error) {
      problems.push(`cannot read the policy note ${register.policyNote}: ${error.message}`);
    }
  }

  problems.push(...auditRegister({ register, knownRoutes, policyNote }));
  if (live) problems.push(...(await probeLive({ register })));

  if (problems.length > 0) {
    for (const problem of problems) console.error(`  FAIL  ${problem}`);
    console.error(`agentic-commerce-products: ${problems.length} problem(s)${live ? " (live probe)" : " (offline)"}`);
    process.exit(1);
  }

  const endpoints = register.products.map((product) => product.endpointUrl).join(", ");
  console.log(
    `agentic-commerce-products: ok — ${register.products.length} product(s) on ${endpoints}${live ? " (live probe passed)" : " (offline; pass --live to probe)"}`,
  );
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();

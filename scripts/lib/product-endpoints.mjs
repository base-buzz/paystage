/**
 * #1376 — classify a product's documented endpoint by what it answered, not by the product's price line.
 *
 * R456 measured the 1,513 documented endpoints in `Kopachelli/x402-fleet-docs`: 1,495 answer 402,
 * six answer 200 (no payment challenge) and twelve answer something else (eleven 404 and one 500).
 * Five of the six 200 endpoints carry no "free" word in the product document; fleetdata's
 * `/v1/portals` says "free portal list". A product whose Price line is `$0.005 per call` is right for
 * its paid paths and wrong for the free one.
 *
 * The rules this module implements:
 *
 *   1. a 200 with no payment challenge is **free**, never "missing a 402" and never a price;
 *   2. a 402 is **paid**, and the price is the challenge amount, not a guess from the product line;
 *   3. a 404 is **missing**, never free;
 *   4. anything else (a 500, no answer) is **other**, not silently free or paid;
 *   5. a product's paid-endpoint count excludes its free, missing and other endpoints.
 *
 * The source probe is the dated catalog-products endpoint probe (R438 + R444), committed here as a
 * derived snapshot because the product view must not fetch 1,513 URLs at request time.
 */

export const PRODUCT_ENDPOINTS_SCHEMA = "paystage-product-endpoints/v1";

export const ENDPOINT_KINDS = ["paid", "free", "missing", "other"];

/** The six 200 endpoints R456 measured, pinned by product + method + documented path. */
export const REQUIRED_FREE_ENDPOINTS = [
  { product: "agentid", method: "POST", path: "/v1/verify" },
  { product: "evmrpc", method: "GET", path: "/v1/chains" },
  { product: "fleetdata", method: "GET", path: "/v1/portals" },
  { product: "llmmedia", method: "GET", path: "/v1/models" },
  { product: "llmmodels", method: "GET", path: "/v1/models" },
  { product: "venicechat", method: "GET", path: "/v1/models" },
];

/** The six products' paid-endpoint counts after excluding their free and missing paths. */
export const REQUIRED_PAID_COUNTS = {
  agentid: 1,
  evmrpc: 4,
  fleetdata: 2,
  llmmedia: 0,
  llmmodels: 0,
  venicechat: 0,
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function hasPaymentChallenge(endpoint) {
  if (Array.isArray(endpoint?.accepts)) return endpoint.accepts.length > 0;
  if (Number.isInteger(endpoint?.acceptsCount)) return endpoint.acceptsCount > 0;
  if (typeof endpoint?.hasChallenge === "boolean") return endpoint.hasChallenge;
  return false;
}

/**
 * The one classifier. `200 + no challenge` is free; `200 + a challenge` is not silently free.
 * A 404 is missing; a 402 is paid regardless of whether its challenge was readable.
 */
export function classifyEndpoint(endpoint) {
  const status = Number.isInteger(endpoint?.status) ? endpoint.status : null;
  if (status === 402) return "paid";
  if (status === 200 && !hasPaymentChallenge(endpoint)) return "free";
  if (status === 404) return "missing";
  return "other";
}

/** The smallest integer amount in a 402 accepts list, in micro-USD, or null when unreadable. */
export function amountMicroUsdFromAccepts(accepts) {
  if (!Array.isArray(accepts)) return null;
  const amounts = accepts
    .map((accept) => Number(accept?.amount ?? accept?.maxAmountRequired ?? NaN))
    .filter((value) => Number.isInteger(value) && value >= 0);
  return amounts.length > 0 ? Math.min(...amounts) : null;
}

/** Build the committed product/endpoint snapshot from the fleet snapshot and the dated endpoint probes. */
export function deriveProductEndpoints({ fleetProducts, probeProducts, meta }) {
  if (!Array.isArray(fleetProducts) || fleetProducts.length === 0) {
    throw new Error("product-endpoints: fleet products are empty");
  }
  if (!Array.isArray(probeProducts) || probeProducts.length === 0) {
    throw new Error("product-endpoints: probe products are empty");
  }
  const probes = new Map();
  for (const probe of probeProducts) {
    if (!probe || typeof probe.name !== "string" || !Array.isArray(probe.endpoints)) {
      throw new Error("product-endpoints: a probe product has no name or endpoints array");
    }
    if (probes.has(probe.name)) throw new Error(`product-endpoints: duplicate probe product ${probe.name}`);
    probes.set(probe.name, probe);
  }

  const products = [...fleetProducts]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((fleetProduct) => {
      const probe = probes.get(fleetProduct.name);
      if (!probe) throw new Error(`product-endpoints: no endpoint probe for product ${fleetProduct.name}`);
      const endpoints = probe.endpoints.map((endpoint) => {
        const status = Number.isInteger(endpoint?.status) ? endpoint.status : null;
        const accepts = Array.isArray(endpoint?.accepts) ? endpoint.accepts : [];
        const acceptsCount = accepts.length;
        const kind = classifyEndpoint({ status, accepts });
        return {
          method: String(endpoint?.method ?? "GET").toUpperCase(),
          path: String(endpoint?.path ?? ""),
          resolvedPath: String(endpoint?.resolvedPath ?? endpoint?.path ?? ""),
          url: typeof endpoint?.url === "string" ? endpoint.url : null,
          status,
          error: typeof endpoint?.error === "string" ? endpoint.error : null,
          acceptsCount,
          amountMicroUsd: kind === "paid" ? amountMicroUsdFromAccepts(accepts) : null,
          kind,
        };
      });
      const count = (kind) => endpoints.filter((endpoint) => endpoint.kind === kind).length;
      return {
        name: fleetProduct.name,
        category: fleetProduct.category ?? null,
        priceUsdc: fleetProduct.priceUsdc ?? null,
        url: fleetProduct.url,
        host: fleetProduct.host,
        path: fleetProduct.path,
        servedAs: fleetProduct.servedAs ?? (fleetProduct.host === meta.gatewayHost ? "gateway-path" : "own-host"),
        dedicatedHost: fleetProduct.dedicatedHost ?? null,
        documentedEndpoints: endpoints.length,
        paidEndpointCount: count("paid"),
        freeEndpointCount: count("free"),
        missingEndpointCount: count("missing"),
        otherEndpointCount: count("other"),
        endpoints,
      };
    });

  const sum = (kind) =>
    products.reduce((total, product) => total + product.endpoints.filter((endpoint) => endpoint.kind === kind).length, 0);

  const summary = {
    products: products.length,
    documentedEndpoints: products.reduce((total, product) => total + product.endpoints.length, 0),
    paid: sum("paid"),
    free: sum("free"),
    missing: sum("missing"),
    other: sum("other"),
  };

  if (!ISO_DATE.test(meta.measuredOn ?? "")) throw new Error("product-endpoints: measuredOn is not an ISO date");
  if (Number.isNaN(Date.parse(meta.probedAt ?? ""))) throw new Error("product-endpoints: probedAt is not a readable instant");

  return {
    schema: PRODUCT_ENDPOINTS_SCHEMA,
    measuredOn: meta.measuredOn,
    probedAt: meta.probedAt,
    source: {
      products: meta.products ?? "Kopachelli/x402-fleet-docs",
      fleetSnapshot: meta.fleetSnapshot ?? "apps/console/data/fleet-sellers.generated.json",
      probeArtifacts: meta.probeArtifacts ?? [],
      catalogCommit: meta.catalogCommit ?? null,
      rule:
        "A documented endpoint is classified by what it answered: 402 is paid at the challenge amount, 200 with no payment challenge is free, 404 is missing, anything else is other. A product's paid-endpoint count excludes free, missing and other endpoints.",
    },
    summary,
    products,
  };
}

/** Validate the small committed fixture: it must cover free, paid, missing, and a 404 that is not free. */
export function validateEndpointFixture(fixture) {
  const problems = [];
  if (!fixture || !Array.isArray(fixture.products) || fixture.products.length === 0) {
    return ["fixture has no products"];
  }
  const endpoints = fixture.products.flatMap((product) =>
    (product.endpoints ?? []).map((endpoint) => ({ product: product.name, ...endpoint })),
  );
  const kinds = new Set(endpoints.map((endpoint) => classifyEndpoint(endpoint)));
  for (const kind of ["paid", "free", "missing"]) {
    if (!kinds.has(kind)) problems.push(`fixture does not exercise the ${kind} class`);
  }
  for (const endpoint of endpoints) {
    const kind = classifyEndpoint(endpoint);
    if (endpoint.status === 200 && kind !== "free") {
      problems.push(`fixture: a 200 endpoint on ${endpoint.product} ${endpoint.path} is not free`);
    }
    if (endpoint.status === 402 && kind !== "paid") {
      problems.push(`fixture: a 402 endpoint on ${endpoint.product} ${endpoint.path} is not paid`);
    }
    if (endpoint.status === 404 && kind !== "missing") {
      problems.push(`fixture: a 404 endpoint on ${endpoint.product} ${endpoint.path} is not missing`);
    }
    if (endpoint.status === 404 && kind === "free") {
      problems.push(`fixture: a 404 endpoint on ${endpoint.product} ${endpoint.path} was labelled free`);
    }
  }
  return problems;
}

/** Validate the committed snapshot and the view's source promises. Returns human-readable problems. */
export function validateProductEndpoints({ snapshot, fixture, viewSource = "", pageSource = "", libSource = "" }) {
  const problems = [];
  const fail = (message) => problems.push(message);

  if (!snapshot || snapshot.schema !== PRODUCT_ENDPOINTS_SCHEMA) {
    fail(`snapshot schema is not ${PRODUCT_ENDPOINTS_SCHEMA}`);
    return problems;
  }
  if (!ISO_DATE.test(snapshot.measuredOn ?? "")) fail(`measuredOn is not an ISO date (${snapshot.measuredOn})`);
  if (Number.isNaN(Date.parse(snapshot.probedAt ?? ""))) fail(`probedAt is not a readable instant (${snapshot.probedAt})`);
  if (!Array.isArray(snapshot.products) || snapshot.products.length === 0) {
    fail("snapshot carries no products");
    return problems;
  }

  const byProduct = new Map();
  const summary = { products: snapshot.products.length, documentedEndpoints: 0, paid: 0, free: 0, missing: 0, other: 0 };

  for (const product of snapshot.products) {
    if (!product.name) {
      fail("a product row has no name");
      continue;
    }
    if (byProduct.has(product.name)) fail(`product ${product.name} appears twice`);
    byProduct.set(product.name, product);
    if (!Array.isArray(product.endpoints) || product.endpoints.length === 0) {
      fail(`product ${product.name} has no endpoints`);
      continue;
    }
    if (product.documentedEndpoints !== product.endpoints.length) {
      fail(`product ${product.name} documentedEndpoints is ${product.documentedEndpoints}, expected ${product.endpoints.length}`);
    }

    const counts = { paid: 0, free: 0, missing: 0, other: 0 };
    for (const endpoint of product.endpoints) {
      const kind = classifyEndpoint(endpoint);
      if (!ENDPOINT_KINDS.includes(endpoint.kind)) {
        fail(`product ${product.name} ${endpoint.method} ${endpoint.path} has invalid kind ${JSON.stringify(endpoint.kind)}`);
      }
      if (endpoint.kind !== kind) {
        fail(`product ${product.name} ${endpoint.method} ${endpoint.path} is stored as ${endpoint.kind} but status ${endpoint.status} classifies as ${kind}`);
      }
      if (!ENDPOINT_KINDS.includes(kind)) {
        fail(`product ${product.name} ${endpoint.method} ${endpoint.path} classified as invalid kind ${kind}`);
      } else {
        counts[kind] += 1;
      }
      if (kind === "free") {
        if (endpoint.status !== 200) fail(`product ${product.name} ${endpoint.path} is free but status is ${endpoint.status}`);
        if (endpoint.amountMicroUsd !== null) fail(`product ${product.name} ${endpoint.path} is free but carries a price`);
      }
      if (kind === "paid" && endpoint.status !== 402) {
        fail(`product ${product.name} ${endpoint.path} is paid but status is ${endpoint.status}`);
      }
      if (kind === "missing" && endpoint.status !== 404) {
        fail(`product ${product.name} ${endpoint.path} is missing but status is ${endpoint.status}`);
      }
      if (endpoint.status === 404 && endpoint.kind === "free") {
        fail(`product ${product.name} ${endpoint.path} answered 404 and was labelled free`);
      }
      if (!endpoint.method || !endpoint.path) fail(`product ${product.name} has an endpoint without method or path`);
    }

    if (product.paidEndpointCount !== counts.paid) {
      fail(`product ${product.name} paidEndpointCount is ${product.paidEndpointCount}, expected ${counts.paid} (free, missing and other excluded)`);
    }
    if (product.freeEndpointCount !== counts.free) {
      fail(`product ${product.name} freeEndpointCount is ${product.freeEndpointCount}, expected ${counts.free}`);
    }
    if (product.missingEndpointCount !== counts.missing) {
      fail(`product ${product.name} missingEndpointCount is ${product.missingEndpointCount}, expected ${counts.missing}`);
    }
    if (product.otherEndpointCount !== counts.other) {
      fail(`product ${product.name} otherEndpointCount is ${product.otherEndpointCount}, expected ${counts.other}`);
    }
    summary.documentedEndpoints += product.endpoints.length;
    summary.paid += counts.paid;
    summary.free += counts.free;
    summary.missing += counts.missing;
    summary.other += counts.other;
  }

  for (const key of Object.keys(summary)) {
    if (snapshot.summary?.[key] !== summary[key]) {
      fail(`summary.${key} is ${snapshot.summary?.[key]}, expected ${summary[key]}`);
    }
  }

  for (const required of REQUIRED_FREE_ENDPOINTS) {
    const product = byProduct.get(required.product);
    if (!product) {
      fail(`required product ${required.product} is absent from the snapshot`);
      continue;
    }
    const endpoint = product.endpoints.find(
      (candidate) => candidate.method === required.method && candidate.path === required.path,
    );
    if (!endpoint) {
      fail(`required endpoint ${required.product} ${required.method} ${required.path} is absent`);
      continue;
    }
    if (endpoint.status !== 200 || endpoint.kind !== "free") {
      fail(`required endpoint ${required.product} ${required.method} ${required.path} is ${endpoint.status}/${endpoint.kind}, expected 200/free`);
    }
    if (endpoint.amountMicroUsd !== null) {
      fail(`required free endpoint ${required.product} ${required.method} ${required.path} carries a price`);
    }
  }
  for (const [name, expected] of Object.entries(REQUIRED_PAID_COUNTS)) {
    const product = byProduct.get(name);
    if (!product) continue;
    if (product.paidEndpointCount !== expected) {
      fail(`${name} paid-endpoint count is ${product.paidEndpointCount}, expected ${expected}`);
    }
  }

  for (const problem of validateEndpointFixture(fixture)) fail(problem);

  if (!viewSource) {
    fail("ProductEndpointView.tsx is missing");
  } else {
    for (const marker of [
      "data-endpoint-kind",
      "data-free-endpoints",
      "data-missing-endpoints",
      "data-products-with-endpoints",
      "data-paid-endpoint-count",
    ]) {
      if (!viewSource.includes(marker)) fail(`ProductEndpointView is missing the ${marker} marker`);
    }
    for (const word of ["free", "paid", "missing"]) {
      if (!viewSource.includes(word)) fail(`ProductEndpointView does not render the ${word} label`);
    }
    if (/402\s+missing/i.test(viewSource)) fail("ProductEndpointView still uses the phrase '402 missing'");
  }
  if (!pageSource.includes("ProductEndpointView") || !pageSource.includes("PRODUCT_ENDPOINTS")) {
    fail("the /endpoints page does not render ProductEndpointView from PRODUCT_ENDPOINTS");
  }
  if (!libSource.includes("formatEndpointCount")) fail("product-endpoints.ts does not expose formatEndpointCount");

  return problems;
}

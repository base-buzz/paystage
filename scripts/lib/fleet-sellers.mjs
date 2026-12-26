/**
 * The fleet's own product list joined to the census, for 402board (#1351).
 *
 * The source row measured one seller — the Kopachelli x402 fleet — where a self-reported "476 APIs" is
 * 476 **products** on 50 documented hosts, while the 2026-12-15 census sees 364 **hosts**. A product at
 * `specfleet.kopachelli.workers.dev/<name>` is a path on one gateway host, not a host of its own, and a
 * product with no dedicated host is not counted as a host. The two counts are different units and the
 * page must never compare them as if they measured the same thing.
 *
 * This module holds the derivation and the invariants. `scripts/gen-fleet-sellers.mjs` writes the
 * committed snapshot; `scripts/check-fleet-sellers.mjs` validates it offline; the page reads it through
 * `apps/console/src/lib/fleet-sellers.ts`.
 */

export const FLEET_SCHEMA = "paystage-fleet-sellers/v1";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse the product frontmatter without a YAML dependency: the fields we need are flat `key: value` lines. */
export function parseProductDoc(text, filename) {
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  const fields = {};
  if (match) {
    for (const line of match[1].split("\n")) {
      const index = line.indexOf(":");
      if (index <= 0) continue;
      fields[line.slice(0, index).trim()] = line
        .slice(index + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
  const name = fields.name || filename.replace(/\.md$/, "");
  const url = fields.url || "";
  let host = "";
  let path = "";
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    path = parsed.pathname || "/";
  } catch {
    /* an unparseable URL is caught by validation below */
  }
  return {
    file: filename,
    name,
    url,
    host,
    path,
    endpoints: Number.isFinite(Number(fields.endpoints)) ? Number(fields.endpoints) : NaN,
    category: fields.category || null,
    priceUsdc: fields.price_usdc || null,
  };
}

/**
 * Derive one fleet snapshot from the fleet's product docs and the census host rows.
 * `meta` supplies the dates and source descriptions; every count is computed from the rows.
 */
export function deriveFleetSeller({ productDocs, censusHostRows, meta }) {
  const products = productDocs
    .map((doc) => parseProductDoc(doc.text, doc.file))
    .map((product) => {
      const dedicatedHost = meta.censusHosts.has(`${product.name}.${meta.domainSuffix}`)
        ? `${product.name}.${meta.domainSuffix}`
        : null;
      const servedAs = product.host === meta.gatewayHost ? "gateway-path" : "own-host";
      return { ...product, servedAs, dedicatedHost };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const documentedHosts = [...new Set(products.map((product) => product.host))].sort();
  const gatewayProducts = products.filter((product) => product.servedAs === "gateway-path");
  const ownHostProducts = products.filter((product) => product.servedAs === "own-host");
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);

  const censusHostRowsSorted = [...censusHostRows]
    .map((row) => ({ host: row.host.toLowerCase(), endpoints: Number(row.endpoints) }))
    .sort((a, b) => a.host.localeCompare(b.host));
  const censusHosts = new Set(censusHostRowsSorted.map((row) => row.host));
  const productNames = new Set(products.map((product) => product.name));
  const namePrefix = (host) => host.split(".")[0];
  const productNamedCensusHosts = censusHostRowsSorted.filter((row) => productNames.has(namePrefix(row.host)));
  const censusOnlyHosts = censusHostRowsSorted
    .filter((row) => row.host !== meta.gatewayHost && !productNames.has(namePrefix(row.host)))
    .map((row) => row.host);
  const gatewayCensus = censusHostRowsSorted.find((row) => row.host === meta.gatewayHost) ?? null;
  const censusEndpointsFor = new Map(censusHostRowsSorted.map((row) => [row.host, row.endpoints]));

  const sharedHostEndpointMismatches = documentedHosts.filter((host) => {
    const docsEndpoints = sum(
      products.filter((product) => product.host === host),
      "endpoints",
    );
    return censusEndpointsFor.has(host) && docsEndpoints !== censusEndpointsFor.get(host);
  }).length;

  const gatewayWithDedicated = gatewayProducts.filter((product) => product.dedicatedHost !== null).length;
  const ownWithDedicated = ownHostProducts.filter((product) => product.dedicatedHost !== null).length;
  const withoutDedicated = products.filter((product) => product.dedicatedHost === null).length;

  return {
    schema: FLEET_SCHEMA,
    definition:
      "A product is not a host: a product at a gateway path is a path on that host, not a host of its own, and a product with no dedicated host is not counted as a host. The fleet's own product list and our census are two units and two dated measurements.",
    fleets: [
      {
        id: meta.id,
        label: meta.label,
        payee: meta.payee.toLowerCase(),
        fleetClaim: {
          label: "The fleet's own list",
          source: meta.fleetSource,
          url: meta.fleetUrl,
          measuredOn: meta.fleetMeasuredOn,
          pushedAt: meta.fleetPushedAt,
          description: meta.description,
          products: products.length,
          endpoints: sum(products, "endpoints"),
          documentedHosts: documentedHosts.length,
          gatewayHost: meta.gatewayHost,
          gatewayProducts: gatewayProducts.length,
          gatewayEndpoints: sum(gatewayProducts, "endpoints"),
          ownHostProducts: ownHostProducts.length,
          ownHostEndpoints: sum(ownHostProducts, "endpoints"),
          note: "The fleet's own product docs: a product at the gateway path is counted as a product, not as a host.",
        },
        census: {
          label: "Our census",
          source: meta.censusSource,
          measuredOn: meta.censusMeasuredOn,
          probedAt: meta.censusProbedAt,
          hosts: censusHostRowsSorted.length,
          endpoints: sum(censusHostRowsSorted, "endpoints"),
          productNamedHosts: productNamedCensusHosts.length,
          gatewayHost: meta.gatewayHost,
          gatewayEndpoints: gatewayCensus ? gatewayCensus.endpoints : 0,
          censusOnlyHosts,
          hostRows: censusHostRowsSorted,
          productsWithDedicatedHost: products.filter((product) => product.dedicatedHost !== null).length,
          gatewayProductsWithDedicatedHost: gatewayWithDedicated,
          ownHostProductsWithDedicatedHost: ownWithDedicated,
          productsWithoutDedicatedHost: withoutDedicated,
          sharedHostEndpointMismatches,
          note: "Our census counts hosts, not products. A product with no dedicated host adds no host to this count.",
        },
        products,
      },
    ],
  };
}

export const FLEET_ENDPOINT_EXPANSION_SCHEMA = "fleet-endpoint-expansion/1";
export const FLEET_ENDPOINT_EXPANSION_DATE = "2026-12-18";
export const FLEET_ENDPOINT_LINES = 1513;
export const FLEET_CONCRETE_PATHS = 2144;
export const FLEET_EXPECTED_MODEL_COUNTS = Object.freeze({ llmmodels: 457, llmmedia: 20, venicechat: 140 });

/**
 * #1606 — validate the dated fleet endpoint expansion and the copy that prints it.
 *
 * A template line such as `GET /v1/session/{sid}` is one documented endpoint line and is NEVER
 * expanded. Only the four enumerable templates expand, using the day's model-list counts; the
 * expansion fails when printed without a date/read time or against a stale model count (for
 * example yesterday's 456 instead of 457 on 2026-12-18).
 */
export function validateFleetEndpointExpansion({
  expansion,
  componentSource = "",
  methodSource = "",
  snapshot = null,
} = {}) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!expansion || typeof expansion !== "object") {
    return ["fleet endpoint expansion artifact is missing"];
  }
  if (expansion.schema !== FLEET_ENDPOINT_EXPANSION_SCHEMA) {
    fail(`expansion schema is ${JSON.stringify(expansion.schema)}, expected ${FLEET_ENDPOINT_EXPANSION_SCHEMA}`);
  }
  if (!expansion.measuredOn || !ISO_DATE.test(expansion.measuredOn)) {
    fail("expansion is printed without a date (measuredOn is missing or not an ISO date)");
  } else if (expansion.measuredOn !== FLEET_ENDPOINT_EXPANSION_DATE) {
    fail(`expansion is dated ${expansion.measuredOn}, expected ${FLEET_ENDPOINT_EXPANSION_DATE}`);
  }
  if (!expansion.readAt || Number.isNaN(Date.parse(expansion.readAt))) {
    fail("expansion has no readable read time (readAt)");
  }
  const catalog = expansion.catalog ?? {};
  const detail = expansion.expansion ?? {};
  const counts = expansion.modelCounts ?? {};
  const check = (label, actual, expected) => {
    if (actual !== expected) fail(`${label} is ${JSON.stringify(actual)}, expected ${expected}`);
  };
  check("catalog.endpointLines", catalog.endpointLines, FLEET_ENDPOINT_LINES);
  check("catalog.templateLines", catalog.templateLines, 355);
  check("catalog.templateProducts", catalog.templateProducts, 212);
  check("catalog.nonTemplateLines", catalog.nonTemplateLines, 1158);
  check("catalog.enumerableTemplateLines", catalog.enumerableTemplateLines, 4);
  check("catalog.parameterisedTemplateLines", catalog.parameterisedTemplateLines, 351);
  check("expansion.linesCountedOnce", detail.linesCountedOnce, 1509);
  check("expansion.expansionPaths", detail.expansionPaths, 635);
  check("expansion.concretePaths", detail.concretePaths, FLEET_CONCRETE_PATHS);
  for (const [key, expected] of Object.entries(FLEET_EXPECTED_MODEL_COUNTS)) {
    if (counts[key] !== expected) {
      fail(`stale ${key} model count ${JSON.stringify(counts[key])} on ${FLEET_ENDPOINT_EXPANSION_DATE}; the day's input is ${expected}`);
    }
  }
  const rules = Array.isArray(detail.rules) ? detail.rules : [];
  if (rules.length !== 4) fail(`expansion has ${rules.length} enumerable rule(s), expected 4`);
  const expectedPaths = {
    mentor: 18,
    llmmodels: FLEET_EXPECTED_MODEL_COUNTS.llmmodels,
    llmmedia: FLEET_EXPECTED_MODEL_COUNTS.llmmedia,
    venicechat: FLEET_EXPECTED_MODEL_COUNTS.venicechat,
  };
  for (const product of ["mentor", "llmmodels", "llmmedia", "venicechat"]) {
    const rule = rules.find((entry) => entry.product === product);
    if (!rule) {
      fail(`expansion rules are missing ${product}`);
      continue;
    }
    if (product !== "mentor" && rule.modelCount !== FLEET_EXPECTED_MODEL_COUNTS[product]) {
      fail(`stale ${product} rule modelCount ${JSON.stringify(rule.modelCount)} on ${FLEET_ENDPOINT_EXPANSION_DATE}; expected ${FLEET_EXPECTED_MODEL_COUNTS[product]}`);
    }
    if (rule.concretePaths !== expectedPaths[product]) {
      fail(`${product} expands to ${JSON.stringify(rule.concretePaths)} concrete paths, expected ${expectedPaths[product]}`);
    }
  }
  const examples = Array.isArray(detail.parameterisedExamples) ? detail.parameterisedExamples : [];
  for (const wanted of ["GET /v1/session/{sid}", "GET /v1/job/{id}"]) {
    const example = examples.find((entry) => entry.line === wanted);
    if (!example) {
      fail(`parameterised examples are missing ${wanted}`);
      continue;
    }
    if (example.endpointLines !== 1) fail(`${wanted} is ${JSON.stringify(example.endpointLines)} endpoint line(s), expected 1`);
    if (example.concretePaths !== 1) fail(`${wanted} is expanded to ${JSON.stringify(example.concretePaths)} concrete paths, expected 1 (not expanded)`);
    if (example.expanded !== false) fail(`${wanted} is marked expanded=${JSON.stringify(example.expanded)}, expected false`);
  }
  if (snapshot?.fleets?.[0]?.fleetClaim && catalog.endpointLines !== snapshot.fleets[0].fleetClaim.endpoints) {
    fail(`expansion endpoint lines ${catalog.endpointLines} disagree with the seller snapshot's ${snapshot.fleets[0].fleetClaim.endpoints}`);
  }

  if (!componentSource) {
    fail("FleetSellerCard source is missing");
  } else {
    for (const marker of [
      "data-fleet-expansion",
      "data-fleet-endpoint-lines",
      "data-fleet-concrete-paths",
      "data-fleet-expansion-date",
      "data-fleet-model-count",
      "documented endpoint lines",
      "concrete paths",
      "expansion.concretePaths",
      "expansion.modelCounts.llmmodels",
      "expansion.measuredOn",
      "parameterisedExamples",
    ]) {
      if (!componentSource.includes(marker)) fail(`FleetSellerCard is missing the ${marker} marker or copy`);
    }
    if (!/parameterised/i.test(componentSource)) fail("FleetSellerCard does not say parameterised template lines are counted once");
    if (!/not expanded|counted once/i.test(componentSource)) fail("FleetSellerCard does not say parameterised templates are not expanded");
    if (/2,144\s+endpoints|1,513\s+addressable\s+paths/i.test(componentSource)) fail("FleetSellerCard contains a forbidden reading (2,144 endpoints / 1,513 addressable paths)");
  }
  if (!methodSource) {
    fail("402board method page source is missing");
  } else {
    for (const marker of [
      "data-method-fleet-expansion",
      "data-method-endpoint-lines",
      "data-method-concrete-paths",
      "data-method-expansion-date",
      "data-method-model-count",
      "documented endpoint lines",
      "concrete paths",
      "GET /v1/session/{sid}",
      "FLEET_ENDPOINT_EXPANSION",
    ]) {
      if (!methodSource.includes(marker)) fail(`the method page is missing the ${marker} marker or copy`);
    }
    if (!/parameterised/i.test(methodSource) || !/not expanded|counted once/i.test(methodSource)) fail("the method page does not say parameterised templates are not expanded");
    if (/2,144\s+endpoints|1,513\s+addressable\s+paths/i.test(methodSource)) fail("the method page contains a forbidden reading (2,144 endpoints / 1,513 addressable paths)");
  }
  problems.push(...validateFleetModelProbe({ expansion, componentSource, methodSource }));
  return problems;
}

/**
 * #1625 — validate the 617 per-model routes' live 402 probe and the copy that prints it.
 *
 * Every route carries its probe date, its 402 status and the amount the 402 quoted. The board
 * must print the 402 amount, never the `/v1/models` list price, where the two differ: the
 * component has to read the amount through `modelRoutePrice` and a rendered row that prints the
 * list price for a differing route fails here. A route whose 402 description names another model
 * must be marked.
 */
export function validateFleetModelProbe({ expansion, componentSource = "", methodSource = "" } = {}) {
  const problems = [];
  const fail = (message) => problems.push(message);
  const routes = Array.isArray(expansion?.modelRoutes) ? expansion.modelRoutes : null;
  const probe = expansion?.modelProbe;
  if (!routes || routes.length === 0) return ["the fleet expansion carries no per-model 402 probe routes (#1625)"];
  if (!probe || typeof probe !== "object") return ["the fleet expansion carries no modelProbe summary (#1625)"];

  const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

  for (const [index, route] of routes.entries()) {
    const where = `modelRoutes[${index}] ${JSON.stringify(route?.endpoint ?? route?.model ?? "")}`;
    if (!route || typeof route !== "object") {
      fail(`${where} is not a route object`);
      continue;
    }
    if (route.probeStatus !== 402) fail(`${where} was not probed 402 (status ${JSON.stringify(route.probeStatus)})`);
    if (!ISO_DATE.test(route.probeDate ?? "")) fail(`${where} carries no 402 probe date`);
    if (!isNumber(route.amountUsdc) || route.amountUsdc <= 0) fail(`${where} carries no live 402 amount`);
    if (!isNumber(route.listedPriceUsdc)) fail(`${where} carries no /v1/models list price`);
    if (route.priceMatchesList !== (route.listedPriceUsdc === route.amountUsdc)) {
      fail(`${where} says priceMatchesList=${JSON.stringify(route.priceMatchesList)} but its amounts ${route.listedPriceUsdc} vs ${route.amountUsdc} disagree`);
    }
    if (route.amountDiffers !== !route.priceMatchesList) {
      fail(`${where} amountDiffers=${JSON.stringify(route.amountDiffers)} disagrees with priceMatchesList=${JSON.stringify(route.priceMatchesList)}`);
    }
    const namesSame = route.descriptionModel !== null && route.descriptionModel === route.model;
    if (namesSame !== route.descriptionMatchesRequest) {
      fail(`${where} descriptionMatchesRequest=${JSON.stringify(route.descriptionMatchesRequest)} disagrees with its 402 model ${JSON.stringify(route.descriptionModel)}`);
    }
    if (route.misrouted !== !route.descriptionMatchesRequest) {
      fail(`${where} misrouted=${JSON.stringify(route.misrouted)} disagrees with descriptionMatchesRequest=${JSON.stringify(route.descriptionMatchesRequest)}`);
    }
    if (route.amountDiffers && !route.misrouted) {
      fail(`${where} quotes a different amount but is not marked as naming another model`);
    }
  }

  const count = (predicate) => routes.filter(predicate).length;
  const answer402 = count((route) => route.probeStatus === 402);
  const amountMatchesList = count((route) => route.priceMatchesList);
  const amountDiffers = count((route) => route.amountDiffers);
  const namesAnotherModel = count((route) => !route.descriptionMatchesRequest);
  const check = (label, actual, expected) => {
    if (actual !== expected) fail(`${label} is ${JSON.stringify(actual)}, expected ${expected}`);
  };
  check("modelProbe.routes", probe.routes, routes.length);
  check("modelProbe.answer402", probe.answer402, answer402);
  check("modelProbe.amountMatchesList", probe.amountMatchesList, amountMatchesList);
  check("modelProbe.amountDiffersFromList", probe.amountDiffersFromList, amountDiffers);
  check("modelProbe.descriptionNamesAnotherModel", probe.descriptionNamesAnotherModel, namesAnotherModel);
  check("modelProbe.descriptionNamesRequestedModel", probe.descriptionNamesRequestedModel, routes.length - namesAnotherModel);
  check("modelProbe.v2Header", probe.v2Header, answer402);
  check("amount matches + differs", amountMatchesList + amountDiffers, routes.length);
  if (!probe.probedAt || Number.isNaN(Date.parse(probe.probedAt))) fail("modelProbe.probedAt is not a readable instant");
  if (probe.measuredOn !== expansion.measuredOn) fail(`modelProbe.measuredOn ${probe.measuredOn} is not the expansion date ${expansion.measuredOn}`);

  const models = expansion?.modelCounts ?? {};
  const rules = Array.isArray(expansion?.expansion?.rules) ? expansion.expansion.rules : [];
  for (const [product, expected] of Object.entries(FLEET_EXPECTED_MODEL_COUNTS)) {
    const productRoutes = routes.filter((route) => route.product === product);
    check(`${product} model routes`, productRoutes.length, expected);
    const detail = probe.byProduct?.[product];
    if (!detail) {
      fail(`modelProbe.byProduct is missing ${product}`);
      continue;
    }
    check(`modelProbe.byProduct.${product}.routes`, detail.routes, productRoutes.length);
    check(`modelProbe.byProduct.${product}.amountDiffersFromList`, detail.amountDiffersFromList, productRoutes.filter((route) => route.amountDiffers).length);
    check(`modelProbe.byProduct.${product}.descriptionNamesAnotherModel`, detail.descriptionNamesAnotherModel, productRoutes.filter((route) => !route.descriptionMatchesRequest).length);
    const rule = rules.find((entry) => entry.product === product);
    if (rule && rule.modelCount !== models[product]) fail(`${product} rule modelCount ${rule.modelCount} disagrees with modelCounts ${models[product]}`);
  }
  if (models.llmmodels !== FLEET_EXPECTED_MODEL_COUNTS.llmmodels) {
    fail(`stale llmmodels model count ${JSON.stringify(models.llmmodels)} on ${FLEET_ENDPOINT_EXPANSION_DATE}; the day's input is ${FLEET_EXPECTED_MODEL_COUNTS.llmmodels}`);
  }
  const endpoints = new Set(routes.map((route) => route.endpoint));
  if (endpoints.size !== routes.length) fail(`${routes.length} model routes carry ${endpoints.size} distinct endpoints`);

  if (!componentSource) {
    fail("FleetSellerCard source is missing");
  } else {
    for (const marker of [
      "data-fleet-model-probe",
      "data-fleet-model-routes",
      "data-fleet-model-probe-402",
      "data-fleet-model-probe-differing",
      "data-fleet-model-probe-misnamed",
      "data-fleet-model-amount-differences",
      "data-fleet-model-misnamed-route",
      "data-fleet-model-402-amount",
      "data-fleet-model-probe-date",
      "modelRoutePrice",
      "expansion.readAt",
    ]) {
      if (!componentSource.includes(marker)) fail(`FleetSellerCard is missing the ${marker} marker or copy`);
    }
    if (!/dated read|read at|not a stored constant/i.test(componentSource)) fail("FleetSellerCard does not say the model count is a dated read");
    if (componentSource.includes("listedPriceUsdc")) {
      fail("FleetSellerCard reads listedPriceUsdc directly — the board must render the 402 amount through modelRoutePrice/modelRouteDifference, not the list price");
    }
    if (!componentSource.includes("route.amountUsdc")) {
      fail("FleetSellerCard does not read the live 402 amount (route.amountUsdc)");
    }
  }
  if (!methodSource || !methodSource.includes("data-method-fleet-model-probe")) {
    fail("the method page does not state the per-model 402 probe (#1625)");
  }
  return problems;
}


const UNIT_STATEMENT = /(different units|two units|not the same unit|not a host|not hosts|never hosts|not counted as a host|not a seller count)/i;

export function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(?<!:)\/\/[^\n]*/g, "");
}

/**
 * Validate the committed snapshot, its derived invariants, and the published copy.
 * Returns an array of human-readable problems; empty means every promise holds.
 */
export function validateFleetSellers({ snapshot, pageSource = "", componentSource = "", libSource = "", methodSource = "", expansion = undefined, siteSources = {} }) {
  const problems = [];
  const fail = (message) => problems.push(message);

  if (!snapshot || snapshot.schema !== FLEET_SCHEMA) fail(`snapshot schema is not ${FLEET_SCHEMA}`);
  if (!Array.isArray(snapshot?.fleets) || snapshot.fleets.length === 0) {
    fail("snapshot carries no fleet");
    return problems;
  }

  for (const fleet of snapshot.fleets) {
    const id = fleet.id ?? "fleet";
    const claim = fleet.fleetClaim;
    const census = fleet.census;
    const products = fleet.products ?? [];
    if (!/^0x[0-9a-f]{40}$/i.test(fleet.payee ?? "")) fail(`${id}: payee is not an EVM address`);

    for (const [label, value] of [
      ["fleet measuredOn", claim?.measuredOn],
      ["census measuredOn", census?.measuredOn],
    ]) {
      if (!ISO_DATE.test(value ?? "")) fail(`${id}: ${label} is not an ISO date (${value})`);
    }
    if (Number.isNaN(Date.parse(claim?.pushedAt ?? ""))) fail(`${id}: fleet pushedAt is not a readable instant`);

    if (!claim || !census) {
      fail(`${id}: fleetClaim or census is missing`);
      continue;
    }
    if (!Array.isArray(products) || products.length === 0) {
      fail(`${id}: products are empty`);
      continue;
    }

    const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
    const gatewayProducts = products.filter((p) => p.servedAs === "gateway-path");
    const ownHostProducts = products.filter((p) => p.servedAs === "own-host");
    const documentedHosts = new Set(products.map((p) => p.host));
    const censusHostRows = census.hostRows ?? [];
    const censusHosts = new Map(censusHostRows.map((row) => [row.host, row.endpoints]));

    const check = (label, actual, expected) => {
      if (actual !== expected) fail(`${id}: ${label} is ${actual}, expected ${expected}`);
    };

    check("fleet products", products.length, claim.products);
    check("fleet endpoints", sum(products, "endpoints"), claim.endpoints);
    check("documented hosts", documentedHosts.size, claim.documentedHosts);
    check("gateway products", gatewayProducts.length, claim.gatewayProducts);
    check("gateway endpoints", sum(gatewayProducts, "endpoints"), claim.gatewayEndpoints);
    check("own-host products", ownHostProducts.length, claim.ownHostProducts);
    check("own-host endpoints", sum(ownHostProducts, "endpoints"), claim.ownHostEndpoints);

    for (const product of products) {
      if (!product.name || !product.url || !product.host) fail(`${id}: a product row has no name, url or host`);
      if (!Number.isFinite(product.endpoints) || product.endpoints <= 0) fail(`${id}: product ${product.name} has no positive endpoint count`);
      if (product.servedAs === "gateway-path") {
        if (product.host !== claim.gatewayHost) fail(`${id}: gateway product ${product.name} is not on the gateway host`);
        if (product.path === "/" || product.path === "") fail(`${id}: gateway product ${product.name} has no path on the host`);
        if (product.path !== `/${product.name}`) fail(`${id}: gateway product ${product.name} path is ${product.path}`);
      } else if (product.servedAs === "own-host") {
        if (product.host === claim.gatewayHost) fail(`${id}: own-host product ${product.name} points at the gateway host`);
        if (product.path !== "/") fail(`${id}: own-host product ${product.name} has path ${product.path}`);
      } else {
        fail(`${id}: product ${product.name} has servedAs ${JSON.stringify(product.servedAs)}`);
      }
      const expectedDedicated = censusHosts.has(`${product.name}.${claim.gatewayHost.split(".").slice(1).join(".")}`)
        ? `${product.name}.${claim.gatewayHost.split(".").slice(1).join(".")}`
        : null;
      if (product.dedicatedHost !== expectedDedicated) {
        fail(`${id}: product ${product.name} dedicatedHost is ${product.dedicatedHost}, expected ${expectedDedicated}`);
      }
    }

    check("census hosts", censusHostRows.length, census.hosts);
    check("census endpoints", sum(censusHostRows, "endpoints"), census.endpoints);
    const names = new Set(products.map((p) => p.name));
    const productNamed = censusHostRows.filter((row) => names.has(row.host.split(".")[0]));
    check("demand census product-named hosts", productNamed.length, census.productNamedHosts);
    check("gateway census endpoints", censusHosts.get(census.gatewayHost) ?? 0, census.gatewayEndpoints);
    const censusOnly = censusHostRows
      .filter((row) => row.host !== census.gatewayHost && !names.has(row.host.split(".")[0]))
      .map((row) => row.host)
      .sort();
    const storedCensusOnly = [...(census.censusOnlyHosts ?? [])].sort();
    if (censusOnly.length !== storedCensusOnly.length || censusOnly.some((host, index) => host !== storedCensusOnly[index])) {
      fail(`${id}: censusOnlyHosts do not match the census rows that are not product-named hosts`);
    }
    check("products with a dedicated host", products.filter((p) => p.dedicatedHost !== null).length, census.productsWithDedicatedHost);
    check(
      "gateway products with a dedicated host",
      gatewayProducts.filter((p) => p.dedicatedHost !== null).length,
      census.gatewayProductsWithDedicatedHost,
    );
    check(
      "own-host products with a dedicated host",
      ownHostProducts.filter((p) => p.dedicatedHost !== null).length,
      census.ownHostProductsWithDedicatedHost ?? ownHostProducts.length,
    );
    check(
      "products without a dedicated host",
      products.filter((p) => p.dedicatedHost === null).length,
      census.productsWithoutDedicatedHost,
    );
    if (
      census.productsWithDedicatedHost + census.productsWithoutDedicatedHost !== products.length
    ) {
      fail(`${id}: products with and without a dedicated host do not add up to the product count`);
    }
    const mismatches = [...documentedHosts].filter((host) => {
      if (!censusHosts.has(host)) return false;
      const docsEndpoints = sum(
        products.filter((p) => p.host === host),
        "endpoints",
      );
      return docsEndpoints !== censusHosts.get(host);
    }).length;
    check("shared-host endpoint mismatches", mismatches, census.sharedHostEndpointMismatches);
  }

  // Published copy must separate the units and date both lists.
  if (!componentSource) {
    fail("FleetSellerCard source is missing");
  } else {
    for (const marker of [
      "data-fleet-products",
      "data-fleet-hosts",
      "data-fleet-claim-dated",
      "data-fleet-census-dated",
      "data-fleet-summary",
    ]) {
      if (!componentSource.includes(marker)) fail(`FleetSellerCard is missing the ${marker} marker`);
    }
    if (!/different units/i.test(componentSource)) fail("FleetSellerCard does not say products and hosts are different units");
    if (!/not a host/i.test(componentSource)) fail("FleetSellerCard does not label a gateway path as not a host");
    if (!/not counted as a host/i.test(componentSource)) fail("FleetSellerCard does not say a product with no dedicated host is not counted as a host");
    if (!/measuredOn/.test(componentSource)) fail("FleetSellerCard does not read measuredOn from the dated snapshot");
    if (!/pushedAt/.test(componentSource)) fail("FleetSellerCard does not read the fleet list's pushedAt date");
    if (!/documented endpoint lines/i.test(componentSource)) fail("FleetSellerCard does not call the fleet's 1,513 endpoints documented endpoint lines");
    if (/2,144\s+endpoints|1,513\s+addressable\s+paths/i.test(componentSource)) fail("FleetSellerCard contains a forbidden reading (2,144 endpoints / 1,513 addressable paths)");
  }
  if (!pageSource.includes("FleetSellerCard") || !pageSource.includes("fleetForPayee")) {
    fail("the seller page does not render FleetSellerCard for a fleet payee");
  }
  if (!libSource.includes("fleetForPayee")) fail("fleet-sellers.ts does not expose fleetForPayee");

  // No page may compare "N APIs" to "M hosts" without naming the units as different.
  for (const [rel, source] of Object.entries(siteSources)) {
    if (!rel.endsWith(".tsx")) continue;
    const copy = stripComments(source);
    const mentionsApis = /\bAPIs?\b/.test(copy);
    const mentionsHosts = /\bhosts?\b/i.test(copy);
    if (mentionsApis && mentionsHosts && !UNIT_STATEMENT.test(copy)) {
      fail(`${rel} mentions APIs and hosts without saying they are different units`);
    }
    if (/2,144\s+endpoints|1,513\s+addressable\s+paths/i.test(copy)) {
      fail(`${rel} contains a forbidden reading (2,144 endpoints / 1,513 addressable paths)`);
    }
  }

  if (expansion !== undefined) {
    problems.push(
      ...validateFleetEndpointExpansion({ expansion, componentSource, methodSource, snapshot }),
    );
  }

  return problems;
}


/**
 * The per-resource manifest price beside a 402 (#1532 / R507).
 *
 * A doc with no `x-*` mark is not price-less: of the four no-mark 402 docs R506 read, three publish a
 * `/.well-known/x402` manifest, and R507 found the price in it in **three different shapes**, each one
 * agreeing with the live 402:
 *
 *   - `resources[].price_usd`              maraventanoindex.com      9/9  (a USD number on each resource)
 *   - top-level `accepts[].amount`          latam.brunopompeo.com.br  2/2  (an atomic USDC amount for the manifest)
 *   - a `pricing` URL → `routes[].price`    toolguard.grindfree.net   1/1  (a separate pricing file)
 *
 * Three rules this module encodes, so a later edit cannot quietly break the agreement it reports:
 *
 *   - **A USD manifest price maps to micro-USD (`round(usd × 1e6)`)** and is compared with the 402's
 *     `accepts[0].amount`. An `accepts[].amount` is already atomic micro-USDC, so it is compared as it is.
 *     The conversion is decimal-string arithmetic, never floating point.
 *   - **A missing price is never agreement.** `priceAgrees` is true only when the manifest price and the
 *     measured 402 amount both exist and are equal; no manifest price or no probe is `null`, a mismatch is `false`.
 *   - **`GET-or-POST` is two methods, not an invalid one.** maraventano's `method` field is that literal
 *     string; a probe must try GET and POST, never an HTTP method named `GET-or-POST` (which answers 400).
 *
 * The 402 challenge stays the authority for pay/deny; the manifest price is a discovery figure for sorting.
 * Pure and offline: the capture script supplies the fetched documents, the tests supply fixtures.
 */

/** The three shapes a no-mark manifest was observed to use. */
export const MANIFEST_PRICE_SHAPES = Object.freeze({
  RESOURCES_PRICE_USD: "resources[].price_usd",
  ACCEPTS_AMOUNT: "accepts[].amount",
  PRICING_ROUTES_PRICE: "pricing -> routes[].price",
});

export const MANIFEST_PRICE_SHAPE_ORDER = Object.freeze([
  MANIFEST_PRICE_SHAPES.RESOURCES_PRICE_USD,
  MANIFEST_PRICE_SHAPES.ACCEPTS_AMOUNT,
  MANIFEST_PRICE_SHAPES.PRICING_ROUTES_PRICE,
]);

/** The literal method string some manifests use for "either method" (R507: maraventanoindex.com). */
export const EITHER_METHOD = "GET-or-POST";

/** Atomic micro-USDC per USD. USDC has six decimals. */
export const MICRO_USD_PER_USD = 1_000_000;

const RESOURCE_FIELDS = ["resource", "url", "endpoint"];
const PRICING_PATH_FIELDS = ["path", "route", "endpoint", "resource"];

/**
 * `GET-or-POST` (any case, `GET or POST`, `GET|POST`, `GET/POST`) means GET and POST.
 * Anything else is the one method written, or none.
 */
export function methodsOf(method) {
  if (typeof method !== "string") return { methods: [], methodEither: false, raw: null };
  const raw = method.trim();
  if (raw === "") return { methods: [], methodEither: false, raw: null };
  const normalized = raw
    .toUpperCase()
    .replace(/\s*\|\s*|\s+OR\s+|-OR-|\s*\/\s*/g, "-");
  if (normalized === "GET-POST" || normalized === "POST-GET") {
    return { methods: ["GET", "POST"], methodEither: true, raw };
  }
  return { methods: [raw.toUpperCase()], methodEither: false, raw };
}

function decimalToMicro(text) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (match === null) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > 6) return null;
  const micro = `${match[1]}${fraction.padEnd(6, "0")}`.replace(/^0+(?=\d)/, "");
  const n = Number(micro);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** A USD price (number or numeric string, `$` and commas tolerated) as micro-USD, or null. */
export function usdToMicroUsd(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return decimalToMicro(String(value));
  }
  if (typeof value !== "string") return null;
  return decimalToMicro(value.trim().replace(/^\$\s*/, "").replace(/,/g, ""));
}

/** An atomic amount (digits string or integer number) as micro-USD, or null. A decimal is not atomic. */
export function atomicToMicroUsd(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? value : null;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function resolveUrl(raw, origin) {
  try {
    return new URL(raw, `${origin}/`).toString();
  } catch {
    return null;
  }
}

function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function resourceUrl(entry, origin) {
  if (typeof entry === "string") {
    const text = entry.trim();
    const methodMatch = /^([A-Za-z|-]+(?:\s+or\s+[A-Za-z]+)?)\s+(\S+)$/.exec(text);
    return resolveUrl(methodMatch ? methodMatch[2] : text, origin);
  }
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    for (const field of RESOURCE_FIELDS) {
      if (typeof entry[field] === "string" && entry[field].trim() !== "") return resolveUrl(entry[field].trim(), origin);
    }
  }
  return null;
}

function resourceMethod(entry) {
  if (typeof entry === "string") {
    const methodMatch = /^([A-Za-z|-]+(?:\s+or\s+[A-Za-z]+)?)\s+\S+$/.exec(entry.trim());
    return methodMatch ? methodMatch[1] : null;
  }
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    for (const field of ["method", "httpMethod", "methods"]) {
      const value = entry[field];
      if (typeof value === "string" && value.trim() !== "") return value;
      if (Array.isArray(value) && value.length > 0) return value.join("-");
    }
  }
  return null;
}

function pricingRoutes(pricing) {
  const list = Array.isArray(pricing?.routes)
    ? pricing.routes
    : Array.isArray(pricing?.endpoints)
      ? pricing.endpoints
      : Array.isArray(pricing?.items)
        ? pricing.items
        : [];
  return list.filter((entry) => entry && typeof entry === "object");
}

/** The price a pricing-file route names, as micro-USD, keeping the key and raw value it was read from. */
function routePrice(route) {
  for (const key of ["price", "price_usd", "amount", "cost"]) {
    const value = route?.[key];
    if (value === undefined || value === null || value === "") continue;
    const usd = usdToMicroUsd(value);
    if (usd !== null) return { key, raw: value, micro: usd };
    const atomic = atomicToMicroUsd(value);
    if (atomic !== null) return { key, raw: value, micro: atomic };
  }
  return null;
}

/**
 * Read the per-resource manifest prices from whichever shape a manifest uses.
 *
 * `manifest` is the parsed `/.well-known/x402`; `pricing` is the parsed pricing file when the manifest
 * named one (the caller fetches it). Returns the shape that supplied the prices (or null), one entry per
 * listed resource with its URL, method(s), raw price and the price mapped to micro-USD, and the notes a
 * reader should see (a resource with no price, a pricing route the manifest does not list, an unread file).
 */
export function readManifestPriceShape(manifest, { host, pricing = null } = {}) {
  const origin = `https://${String(host ?? "")
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase()}`;
  const notes = [];
  const resources = Array.isArray(manifest?.resources)
    ? manifest.resources
    : Array.isArray(manifest?.items)
      ? manifest.items
      : [];
  const pricingUrl = typeof manifest?.pricing === "string" && manifest.pricing.trim() !== "" ? manifest.pricing.trim() : null;

  let shape = null;
  if (resources.some((entry) => entry && typeof entry === "object" && entry.price_usd !== undefined)) {
    shape = MANIFEST_PRICE_SHAPES.RESOURCES_PRICE_USD;
  } else if (Array.isArray(manifest?.accepts) && manifest.accepts.length > 0) {
    shape = MANIFEST_PRICE_SHAPES.ACCEPTS_AMOUNT;
  } else if (pricingUrl !== null) {
    shape = MANIFEST_PRICE_SHAPES.PRICING_ROUTES_PRICE;
  }

  /** The price per URL from the shapes that are not per-resource fields. */
  const priced = new Map();
  if (shape === MANIFEST_PRICE_SHAPES.ACCEPTS_AMOUNT) {
    const first = manifest.accepts[0] ?? {};
    const amount = atomicToMicroUsd(first.amount ?? first.maxAmountRequired);
    if (amount === null) notes.push("accepts[] carries no atomic amount");
    for (const entry of resources) {
      const url = resourceUrl(entry, origin);
      if (!url) continue;
      priced.set(url, {
        priceKey: first.amount !== undefined ? "accepts[0].amount" : "accepts[0].maxAmountRequired",
        rawPrice: first.amount ?? first.maxAmountRequired ?? null,
        manifestAmountMicroUsd: amount,
      });
    }
  }
  if (shape === MANIFEST_PRICE_SHAPES.PRICING_ROUTES_PRICE) {
    if (pricing === null) {
      notes.push("the manifest names a pricing URL but the pricing file was not read");
    } else {
      for (const route of pricingRoutes(pricing)) {
        let rawPath = null;
        for (const field of PRICING_PATH_FIELDS) {
          if (typeof route[field] === "string" && route[field].trim() !== "") {
            rawPath = route[field].trim();
            break;
          }
        }
        if (rawPath === null) continue;
        const url = resolveUrl(rawPath, origin);
        if (!url) continue;
        const price = routePrice(route);
        const previous = priced.get(url);
        if (price === null) {
          if (!previous) priced.set(url, { priceKey: null, rawPrice: null, manifestAmountMicroUsd: null });
          continue;
        }
        if (previous && previous.manifestAmountMicroUsd !== null) {
          notes.push(`${pathOf(url)} is priced twice in the pricing file; the first price is kept`);
          continue;
        }
        priced.set(url, { priceKey: `routes[].${price.key}`, rawPrice: price.raw, manifestAmountMicroUsd: price.micro });
      }
    }
  }

  const out = [];
  const seen = new Set();
  for (const entry of resources) {
    const url = resourceUrl(entry, origin);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const method = methodsOf(resourceMethod(entry));
    const isObject = entry !== null && typeof entry === "object" && !Array.isArray(entry);
    const fromMap = priced.get(url) ?? null;
    let rawPrice = fromMap?.rawPrice ?? null;
    let priceKey = fromMap?.priceKey ?? null;
    let manifestAmountMicroUsd = fromMap?.manifestAmountMicroUsd ?? null;
    if (shape === MANIFEST_PRICE_SHAPES.RESOURCES_PRICE_USD) {
      if (isObject && entry.price_usd !== undefined) {
        rawPrice = entry.price_usd;
        priceKey = "price_usd";
        manifestAmountMicroUsd = usdToMicroUsd(entry.price_usd);
        if (manifestAmountMicroUsd === null) {
          notes.push(`${pathOf(url)}: price_usd ${JSON.stringify(entry.price_usd)} is not a positive USD amount`);
        }
      } else {
        notes.push(`${pathOf(url)}: listed with no price_usd`);
      }
    }
    out.push({
      url,
      path: pathOf(url),
      method: method.raw,
      methods: method.methods,
      methodEither: method.methodEither,
      priceShape: shape,
      rawPrice,
      priceKey,
      manifestAmountMicroUsd,
    });
  }

  if (shape === MANIFEST_PRICE_SHAPES.PRICING_ROUTES_PRICE) {
    for (const url of priced.keys()) {
      if (!seen.has(url)) notes.push(`${pathOf(url)} is priced in the pricing file but not listed in resources[]`);
    }
  }

  return { shape, pricingUrl, resources: out, notes };
}

/** A short human label for a shape, for a page or a row. */
export function shapeLabel(shape) {
  return MANIFEST_PRICE_SHAPE_ORDER.includes(shape) ? shape : "no manifest price shape";
}

/**
 * Compare one resource's manifest price with its measured 402 amount.
 *
 * `priceAgrees` is true only when both exist and are equal. A missing manifest price or a missing probe
 * is `null`, not true: agreement is measured, never assumed. A mismatch is `false`.
 */
export function compareManifestPrice(manifestAmountMicroUsd, challengeAmountMicroUsd) {
  if (manifestAmountMicroUsd === null || manifestAmountMicroUsd === undefined) return null;
  if (challengeAmountMicroUsd === null || challengeAmountMicroUsd === undefined) return null;
  return manifestAmountMicroUsd === challengeAmountMicroUsd;
}

/** The capture's summary re-derived from its hosts, so a page never retypes a total. */
export function summarizeManifestPrice(hosts) {
  const list = Array.isArray(hosts) ? hosts : [];
  const resources = list.flatMap((host) => (Array.isArray(host?.resources) ? host.resources : []));
  const byShape = {};
  for (const shape of MANIFEST_PRICE_SHAPE_ORDER) {
    const hostRows = list.filter((host) => host?.manifestShape === shape);
    const shapeResources = hostRows.flatMap((host) => (Array.isArray(host.resources) ? host.resources : []));
    byShape[shape] = {
      hosts: hostRows.length,
      resources: shapeResources.length,
      agree: shapeResources.filter((resource) => resource?.priceAgrees === true).length,
    };
  }
  const agree = resources.filter((resource) => resource?.priceAgrees === true).length;
  const disagree = resources.filter((resource) => resource?.priceAgrees === false).length;
  return {
    hosts: list.length,
    resources: resources.length,
    measured: agree + disagree,
    agree,
    disagree,
    unmeasured: resources.filter((resource) => resource?.priceAgrees === null || resource?.priceAgrees === undefined).length,
    eitherMethodResources: resources.filter((resource) => resource?.methodEither === true).length,
    byShape,
  };
}

/**
 * The one published agreement sentence, with the read date. It is derived, never typed: a host that stops
 * agreeing changes the sentence, and a resource with no measured 402 is counted as unmeasured, never as
 * agreement. "12 of 12" is over the resources whose price was measured against a 402.
 */
export function agreementSentence(capture) {
  const hosts = Array.isArray(capture?.hosts) ? capture.hosts : [];
  const summary = summarizeManifestPrice(hosts);
  const readAt = capture?.readAt ?? capture?.at ?? "an unrecorded date";
  const parts = hosts.map((host) => {
    const resources = Array.isArray(host?.resources) ? host.resources : [];
    const agree = resources.filter((resource) => resource?.priceAgrees === true).length;
    const measured = resources.filter((resource) => resource?.priceAgrees === true || resource?.priceAgrees === false).length;
    const unmeasured = resources.length - measured;
    return `${host.host} ${shapeLabel(host.manifestShape)} ${agree}/${measured}` + (unmeasured > 0 ? ` (${unmeasured} unmeasured)` : "");
  });
  const unmeasuredNote =
    summary.unmeasured > 0 ? ` · ${summary.unmeasured} listed resource${summary.unmeasured === 1 ? "" : "s"} unmeasured (no 402 to compare)` : "";
  return (
    `${summary.agree} of ${summary.measured} measured resources agree with the 402 across ${summary.hosts} hosts (read ${readAt})` +
    (parts.length > 0 ? ` · ${parts.join(" · ")}` : "") +
    unmeasuredNote +
    "."
  );
}

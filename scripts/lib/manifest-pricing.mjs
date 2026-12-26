/**
 * The manifest `pricing` field reader (#1533, R508).
 *
 * A `/.well-known/x402` manifest may carry a `pricing` field in three shapes, and this module reads all three:
 *
 *   - a **URL string** naming a pricing file (`pricing.md`, `/pricing`, …) — the file is fetched and its
 *     entries are compared with the manifest's routes. The route count is shown with the read date.
 *   - an **object** or an **array** inline — parsed as a price map, never as a route list.
 *
 * The rule the done-when turns on: a pricing-file entry whose method+path is in the manifest but which names a
 * **variant** (a parenthetical qualifier such as "js rendering needed") is `variant-only` — listed, never counted
 * as a route. An entry with no manifest route at all is `unlisted` and is also not a route. The 402 challenge
 * stays the authority over every price read here: a pricing file is a published price source, not a settlement.
 *
 * Pure: no network. The capture in `data/manifest-pricing/` is the dated evidence; this module re-derives from it.
 */

export const MANIFEST_PRICING_CAPTURE_SCHEMA = "paystage-manifest-pricing-capture/v1";
export const MANIFEST_PRICING_READING_SCHEMA = "paystage-manifest-pricing/1";
export const MANIFEST_PRICING_VIEW_SCHEMA = "paystage-manifest-pricing-view/1";

/** The three shapes a `pricing` field is read in. */
export const PRICING_SHAPES = { URL: "url", OBJECT: "object", ARRAY: "array" };

/** How one pricing-file entry relates to the manifest. Only MANIFEST_ROUTE is a route. */
export const PRICING_ENTRY_CLASSES = {
  MANIFEST_ROUTE: "manifest-route",
  VARIANT_ONLY: "variant-only",
  UNLISTED: "unlisted",
};

export const PRICING_DEFINITION =
  "A manifest's pricing field is a published price source in three shapes: a URL to a pricing file, an inline object, " +
  "or an inline array. A URL file's route count is shown with the read date; an inline object/array is a price map, " +
  "not a route list. A pricing-file entry that names a variant of a manifest route is variant-only, listed but never " +
  "counted as a route; an entry with no manifest route is unlisted, also not a route. The 402 challenge stays the authority.";

/** A price from a raw value: 0.02, "$0.05 USDC", "0.02" are prices; "cost_plus", prose and "0.02 or 0.04" are not. */
export function parsePriceAmount(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text === "" || /\bor\b/i.test(text)) return null;
  const match = /\$?\s*(\d+(?:\.\d+)?)/.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/**
 * A price from one key/value pair of a price map. A numeric value is a price only when it is small enough to be
 * dollars or the key names a money field — a `platform_fee_bps: 100` or a unit count is metadata, not a price.
 */
export function priceFromPair(key, raw) {
  const direct = parsePriceAmount(raw);
  if (direct === null) return null;
  if (typeof raw === "number" && direct >= 100 && !/usd|price|amount|cost|charge/i.test(String(key))) return null;
  return direct;
}

/** The shape of a `pricing` field: url, object, array, or null when absent/other. */
export function pricingShape(pricing) {
  if (typeof pricing === "string" && pricing.trim() !== "") return PRICING_SHAPES.URL;
  if (Array.isArray(pricing)) return PRICING_SHAPES.ARRAY;
  if (pricing && typeof pricing === "object") return PRICING_SHAPES.OBJECT;
  return null;
}

/** One route key: method, path, query and a parenthetical variant, from "POST /v1/extract (js rendering needed)". */
export function parseRouteKey(rawKey) {
  if (typeof rawKey !== "string") return null;
  let rest = rawKey.trim();
  if (rest === "") return null;
  let method = null;
  const methodMatch = /^([A-Z]{3,7})\s+(.*)$/.exec(rest);
  if (methodMatch) {
    method = methodMatch[1];
    rest = methodMatch[2].trim();
  }
  let variant = null;
  const paren = /\(([^)]*)\)/.exec(rest);
  if (paren) {
    variant = paren[1].trim() || null;
    rest = rest.replace(paren[0], "").trim();
  }
  let query = "";
  const q = rest.indexOf("?");
  if (q >= 0) {
    query = rest.slice(q);
    rest = rest.slice(0, q);
  }
  rest = rest.replace(/[.,;:]+$/, "");
  if (!rest.startsWith("/")) return null;
  return { rawKey, method, path: rest, query, variant };
}

/**
 * The manifest's routes as unique `METHOD path` keys. A bare resource string is GET, the HTTP default.
 */
export function manifestRouteKeys(routes) {
  const keys = new Set();
  for (const route of Array.isArray(routes) ? routes : []) {
    if (!route) continue;
    const path = typeof route === "string" ? route : route.path;
    if (typeof path !== "string" || !path.startsWith("/")) continue;
    const method = (typeof route === "object" && route.method ? String(route.method) : "GET").toUpperCase();
    keys.add(`${method} ${path}`);
  }
  return [...keys].sort();
}

/** An inline object/array `pricing` as a price map: one entry per key, arrays keyed by their non-price fields. */
export function inlinePriceMap(pricing) {
  const entries = [];
  const push = (key, raw) => {
    entries.push({ key: String(key), raw, priceUsd: priceFromPair(key, raw) });
  };
  if (Array.isArray(pricing)) {
    for (const item of pricing) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const priceField = Object.keys(item).find((k) => /^(amount|price|priceUsd|price_usd|usd|cost)$/i.test(k));
        const label = Object.entries(item)
          .filter(([k]) => k !== priceField)
          .map(([, v]) => String(v))
          .join("/");
        push(label || `entry ${entries.length + 1}`, priceField ? item[priceField] : null);
      } else {
        push(`entry ${entries.length + 1}`, item);
      }
    }
  } else if (pricing && typeof pricing === "object") {
    for (const [key, raw] of Object.entries(pricing)) push(key, raw);
  }
  const priceMap = {};
  for (const entry of entries) {
    if (entry.priceUsd === null) continue;
    const existing = priceMap[entry.key];
    if (existing === undefined) priceMap[entry.key] = entry.priceUsd;
    else priceMap[entry.key] = Array.isArray(existing) ? [...existing, entry.priceUsd] : [existing, entry.priceUsd];
  }
  return { shape: Array.isArray(pricing) ? PRICING_SHAPES.ARRAY : PRICING_SHAPES.OBJECT, entries, priceMap };
}

/** The price entries of a JSON pricing file: a prices/price/pricing/routes container, else its priced top-level keys. */
export function jsonPricingEntries(json) {
  if (!json || typeof json !== "object" || Array.isArray(json)) return [];
  for (const field of ["prices", "price", "pricing", "routes", "items"]) {
    const container = json[field];
    if (container && typeof container === "object" && !Array.isArray(container)) {
      return Object.entries(container).map(([key, raw]) => ({ rawKey: key, raw }));
    }
    if (Array.isArray(container)) {
      return container.flatMap((item, index) =>
        item && typeof item === "object"
          ? [{ rawKey: item.route ?? item.path ?? item.resource ?? `entry ${index + 1}`, raw: item.price ?? item.amount ?? item.priceUsd ?? null }]
          : [],
      );
    }
  }
  return Object.entries(json)
    .filter(([, raw]) => priceFromPair("", raw) !== null)
    .map(([key, raw]) => ({ rawKey: key, raw }));
}

/** The priced lines of a markdown pricing file: a code span naming a route and a $amount on the same line. */
export function markdownPricingEntries(text) {
  const entries = [];
  for (const line of String(text ?? "").split("\n")) {
    const span = /`([^`]+)`/.exec(line);
    if (!span) continue;
    const price = /\$\s*(\d+(?:\.\d+)?)/.exec(line.slice(span.index + span[0].length));
    if (!price) continue;
    entries.push({ rawKey: span[1].trim(), raw: Number(price[1]), line: line.trim() });
  }
  return entries;
}

/** Read a pricing file's entries: JSON when it parses, markdown/plain otherwise. */
export function readPricingFile(file) {
  const text = typeof file?.text === "string" ? file.text : "";
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  const format = json ? "json" : "markdown";
  const entries = json ? jsonPricingEntries(json) : markdownPricingEntries(text);
  return { format, entries };
}

/** True when the manifest listed the path without an explicit method, which is a GET by the HTTP default. */
function manifestMethodUnspecified(manifestKeys, path) {
  return manifestKeys.includes(`GET ${path}`);
}

/** Classify one pricing entry against the manifest routes. Only a plain manifest route is counted. */
export function classifyPricingEntry(entry, manifestKeys) {
  const parsed = parseRouteKey(entry.rawKey);
  if (!parsed) {
    return { ...entry, ...parsed, routeKey: String(entry.rawKey), inManifest: false, classification: PRICING_ENTRY_CLASSES.UNLISTED, countedAsRoute: false };
  }
  // A manifest resource may name no method (a bare URL), so a path match is enough unless the manifest
  // listed the path under an explicit method other than the entry's.
  const samePath = manifestKeys.filter((key) => key.endsWith(` ${parsed.path}`));
  const inManifest =
    samePath.length > 0 &&
    (parsed.method === null || samePath.some((key) => key === `${parsed.method} ${parsed.path}`) || manifestMethodUnspecified(manifestKeys, parsed.path));
  const classification = !inManifest
    ? PRICING_ENTRY_CLASSES.UNLISTED
    : parsed.variant !== null
      ? PRICING_ENTRY_CLASSES.VARIANT_ONLY
      : PRICING_ENTRY_CLASSES.MANIFEST_ROUTE;
  return {
    ...entry,
    ...parsed,
    routeKey: `${parsed.method ?? "ANY"} ${parsed.path}`,
    priceUsd: priceFromPair(parsed.path, entry.raw),
    inManifest,
    classification,
    countedAsRoute: classification === PRICING_ENTRY_CLASSES.MANIFEST_ROUTE,
  };
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Read one host's `pricing` field. `input` is a capture host: `{ host, readAt, manifestRoutes, pricing, pricingFile }`.
 * Returns the reading record the page and the guard both read.
 */
export function readManifestPricing(input) {
  const host = String(input?.host ?? "").trim().toLowerCase();
  const readAt = typeof input?.readAt === "string" && input.readAt !== "" ? input.readAt : null;
  const date = readAt ? readAt.slice(0, 10) : "undated";
  const manifestKeys = manifestRouteKeys(input?.manifestRoutes);
  const pricing = input?.pricing;
  const shape = pricingShape(pricing);
  const reading = {
    schema: MANIFEST_PRICING_READING_SCHEMA,
    host,
    origin: `https://${host}`,
    readAt,
    field: "pricing",
    shape,
    present: shape !== null,
    pricingUrl: shape === PRICING_SHAPES.URL ? new URL(String(pricing), `https://${host}/`).toString() : null,
    manifestRouteCount: manifestKeys.length,
    manifestRoutes: manifestKeys,
    file: null,
    entries: [],
    routes: [],
    routeCount: 0,
    variantOnly: [],
    variantOnlyCount: 0,
    priceMap: {},
    priceMapEntries: 0,
    display: "",
    detail: "",
  };

  if (shape === PRICING_SHAPES.URL) {
    const file = input?.pricingFile ?? null;
    const fileRead = readPricingFile(file);
    reading.file = {
      url: reading.pricingUrl,
      status: file?.status ?? null,
      contentType: file?.contentType ?? null,
      format: fileRead.format,
      readAt: date,
    };
    reading.entries = fileRead.entries.map((entry) => classifyPricingEntry(entry, manifestKeys));
    reading.routes = [...new Set(reading.entries.filter((entry) => entry.countedAsRoute).map((entry) => entry.routeKey))].sort();
    reading.routeCount = reading.routes.length;
    reading.variantOnly = reading.entries.filter((entry) => !entry.countedAsRoute);
    reading.variantOnlyCount = reading.variantOnly.length;
    for (const entry of reading.entries) {
      if (entry.priceUsd === null) continue;
      const existing = reading.priceMap[entry.routeKey];
      if (existing === undefined) reading.priceMap[entry.routeKey] = entry.priceUsd;
      else reading.priceMap[entry.routeKey] = Array.isArray(existing) ? [...existing, entry.priceUsd] : [existing, entry.priceUsd];
    }
    reading.priceMapEntries = Object.keys(reading.priceMap).length;
    reading.display = `pricing file · ${plural(reading.routeCount, "route")}${reading.variantOnlyCount > 0 ? ` · ${reading.variantOnlyCount} variant-only` : ""} · read ${date}`;
    const variants = reading.variantOnly.map((entry) => entry.rawKey);
    reading.detail =
      `The manifest names pricing at ${reading.pricingUrl}; the file was read ${date} with ` +
      `${plural(reading.routeCount, "route")} matching manifest resources` +
      (reading.variantOnlyCount > 0
        ? ` and ${plural(reading.variantOnlyCount, "variant-only entry", "variant-only entries")} (${variants.join(", ")}) listed but not counted as routes`
        : "") +
      `. The 402 challenge stays the authority.`;
    return reading;
  }

  if (shape === PRICING_SHAPES.OBJECT || shape === PRICING_SHAPES.ARRAY) {
    const map = inlinePriceMap(pricing);
    reading.entries = map.entries;
    reading.priceMap = map.priceMap;
    reading.priceMapEntries = Object.keys(map.priceMap).length;
    const keyCount = map.entries.length;
    const priced = `${plural(reading.priceMapEntries, "entry", "entries")}${keyCount > reading.priceMapEntries ? ` of ${keyCount} keys` : ""}`;
    reading.display = `pricing ${shape} · price map ${priced} · read ${date}`;
    reading.detail =
      `Inline ${shape} pricing parsed as a price map (${priced}); ` +
      `a price map is not a route list and the 402 challenge stays the authority.`;
    return reading;
  }

  reading.display = `no pricing field · read ${date}`;
  reading.detail = "The manifest carries no pricing field; only its resources are a route list.";
  return reading;
}

/** Read every captured host and derive the published summary line. Pure over the capture. */
export function buildManifestPricing(capture) {
  if (!capture || typeof capture !== "object") throw new Error("manifest-pricing: capture is not an object");
  if (capture.schema !== MANIFEST_PRICING_CAPTURE_SCHEMA) {
    throw new Error(`manifest-pricing: capture schema is ${JSON.stringify(capture.schema)}, expected ${MANIFEST_PRICING_CAPTURE_SCHEMA}`);
  }
  if (!Array.isArray(capture.hosts)) throw new Error("manifest-pricing: capture has no hosts[]");
  const readings = capture.hosts.map(readManifestPricing);
  const cohort = Array.isArray(capture.cohort?.hosts) ? capture.cohort.hosts : [];
  const readAt = typeof capture.readAt === "string" ? capture.readAt : null;
  const date = readAt ? readAt.slice(0, 10) : "undated";
  const shapes = { url: 0, object: 0, array: 0 };
  for (const reading of readings) if (reading.shape) shapes[reading.shape] += 1;
  const withPricing = readings.filter((reading) => reading.present).length;
  const urlHostsWithRoutes = readings.filter((reading) => reading.shape === PRICING_SHAPES.URL && reading.routeCount > 0).length;
  const variantOnlyEntries = readings.reduce((n, reading) => n + reading.variantOnlyCount, 0);
  const urlNames = readings.filter((reading) => reading.shape === PRICING_SHAPES.URL).map((reading) => reading.pricingUrl);
  const notPricingJson = urlNames.length > 0 && urlNames.every((url) => !/\/pricing\.json$/i.test(String(url)));
  const summary = {
    scanned: cohort.length,
    withPricing,
    shapes,
    urlHostsWithRoutes,
    variantOnlyEntries,
    notPricingJson,
    readAt: date,
    cohortLine:
      `${withPricing} of ${cohort.length} manifests carry a pricing field — ` +
      `${shapes.url} URL, ${shapes.object} object, ${shapes.array} array (read ${date}) · ` +
      `${plural(variantOnlyEntries, "variant-only pricing-file entry", "variant-only pricing-file entries")} listed, never counted as routes` +
      (notPricingJson ? " · pricing is not a pricing.json" : "") +
      ".",
  };
  return {
    schema: MANIFEST_PRICING_VIEW_SCHEMA,
    readAt,
    definition: PRICING_DEFINITION,
    cohort: { source: capture.cohort?.source ?? null, definition: capture.cohort?.definition ?? null, hosts: cohort.length },
    summary,
    hosts: readings,
  };
}

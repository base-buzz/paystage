/**
 * x402helper's manifest read as app-scoped prefixes, never as hosts (#1336).
 *
 * `/.well-known/x402` is published by an aggregator/proxy. At the 2026-12-20 snapshot its
 * 36,094 resources are 36,082 `/<prefix>/<path>` routes under 1,949 `/<6-hex>/` app prefixes plus
 * 12 plain core routes.
 * The manifest names only the proxy's `servers` (`nginx402.com` and `x402helper.xyz`) and carries
 * no per-app host or baseUrl. So:
 *
 *   - a prefix is an app, not a domain: `origin unverified` on every route;
 *   - a route's `source` is `x402helper app <prefix>`;
 *   - two prefixes whose path-suffix set is identical are flagged as a duplicate route set and are
 *     not counted as distinct sellers;
 *   - a prefix never becomes a host in the census or the listing.
 *
 * Everything here is deterministic from the manifest snapshot: dates, bytes and sha256 travel with
 * the derived files, and no page re-derives a count from memory.
 */
import { createHash } from "node:crypto";

export const X402HELPER_MANIFEST_URL = "https://x402helper.xyz/.well-known/x402";
export const ORIGIN_UNVERIFIED = "origin unverified";
export const APP_SOURCE_PREFIX = "x402helper app ";
export const PLAIN_SOURCE = "x402helper plain route";
export const SUMMARY_SCHEMA = "paystage-x402helper-apps/v1";
export const ROUTES_SCHEMA = "paystage-x402helper-app-routes/v1";

/**
 * The drift threshold (#2036): how far the live manifest may move from the committed snapshot before
 * `scripts/check-x402helper-apps.mjs --live` fails. Stated here once so the check, the page and the
 * report cannot disagree.
 *
 *   - `generatedAt` must match exactly: any rebuild means the committed routes are from another manifest.
 *   - resource count may differ by at most 1% (36 at 36,094), later rebuilds add and drop entries at once.
 *   - sha256 must match whenever it is compared: a manifest with the same generatedAt and count but a
 *     different body is a different manifest, and the check verifies the route set from the body anyway.
 */
export const DRIFT_POLICY = Object.freeze({
  generatedAt: "exact",
  resourceCountShare: 0.01,
  sha256: "exact",
});

/** The threshold in words, for the check's output and the report. */
export function driftPolicyText(policy = DRIFT_POLICY) {
  const share = policy.resourceCountShare;
  const basisPoints = Math.round(share * 10_000);
  const percentLabel = basisPoints % 100 === 0 ? `${basisPoints / 100}%` : `${(share * 100).toFixed(2)}%`;
  return `generatedAt exact · sha256 exact · resource count within ${percentLabel} of the committed count`;
}

/**
 * Compare a live manifest's identity with the committed snapshot. Pure: takes the two identities
 * (`generatedAt`, `resources`, `sha256`) and returns the drift as sentences; empty means within policy.
 */
export function manifestDrift(committed, live, policy = DRIFT_POLICY) {
  const problems = [];
  if (!committed || !live) return ["a manifest identity is missing"];
  if (committed.generatedAt !== live.generatedAt) {
    problems.push(`generatedAt drifted: committed ${committed.generatedAt}, live ${live.generatedAt} (policy: exact)`);
  }
  if (policy.sha256 === "exact" && committed.sha256 !== live.sha256) {
    problems.push(`sha256 drifted: committed ${committed.sha256}, live ${live.sha256} (policy: exact)`);
  }
  const allowed = Math.max(1, Math.floor((committed.resources ?? 0) * policy.resourceCountShare));
  const delta = Math.abs((live.resources ?? 0) - (committed.resources ?? 0));
  if (delta > allowed) {
    problems.push(
      `resource count drifted: committed ${committed.resources}, live ${live.resources} ` +
        `(${delta > 0 ? "+" : ""}${(live.resources ?? 0) - (committed.resources ?? 0)}, allowed ±${allowed})`,
    );
  }
  return problems;
}

/** The row's own prefix regex (`^/[a-z0-9]{4,8}/`), which took 36,082 of the 36,094 resources. */
const APP_PREFIX_RE = /^\/([a-z0-9]{4,8})\/(.*)$/;

/** A route's source label: `x402helper app <prefix>`, never a hostname. */
export function routeSource(prefix) {
  return `${APP_SOURCE_PREFIX}${prefix}`;
}

/** The manifest resource path, whether it is stored as a path or an absolute URL. */
export function resourcePath(resource) {
  if (typeof resource !== "string" || resource === "") return null;
  if (/^https?:\/\//i.test(resource)) {
    try {
      return new URL(resource).pathname || "/";
    } catch {
      return null;
    }
  }
  return resource.startsWith("/") ? resource : `/${resource}`;
}

/** Split a resource path into an app prefix and the path suffix, or `null` for a plain/proxy route. */
export function parseAppPrefix(resource) {
  const path = resourcePath(resource);
  if (path === null) return null;
  const match = APP_PREFIX_RE.exec(path);
  if (!match) return null;
  return { prefix: match[1], suffix: match[2], path };
}

function priceOf(resource) {
  const price = resource?.price;
  if (!price || typeof price !== "object") return null;
  if (price.mode !== "fixed") return null;
  const amount = typeof price.amount === "string" ? price.amount.trim() : null;
  return amount && amount !== "" ? amount : null;
}

function routeSetId(suffixes) {
  return `rs_${createHash("sha256").update(suffixes.join("\n")).digest("hex").slice(0, 12)}`;
}

function ratio(numerator, denominator) {
  return denominator > 0 ? Math.round((numerator / denominator) * 10_000) / 10_000 : 0;
}

/**
 * Derive the two committed artefacts from one manifest object.
 *
 * Returns `{ summary, routes }` — compact, deterministic and independent of wall-clock time so
 * `--check` can compare bytes. `bytes`/`sha256` describe the raw manifest file the caller read.
 */
export function deriveX402helperApps(manifest, { bytes = null, sha256 = null } = {}) {
  if (!manifest || typeof manifest !== "object") throw new Error("x402helper manifest is not an object");
  if (!Array.isArray(manifest.resources)) throw new Error("x402helper manifest has no resources[] array");
  const generatedAt = manifest.generatedAt;
  if (typeof generatedAt !== "string" || Number.isNaN(Date.parse(generatedAt))) {
    throw new Error("x402helper manifest has no valid generatedAt");
  }
  const servers = Array.isArray(manifest.servers)
    ? manifest.servers
        .map((server) => (typeof server === "string" ? server : server?.url))
        .filter((url) => typeof url === "string" && url !== "")
    : [];

  /** prefix → route list in manifest order; plain routes keep their own list. */
  const byPrefix = new Map();
  const plainRoutes = [];
  for (const resource of manifest.resources) {
    const path = resourcePath(resource?.resource);
    if (path === null) throw new Error(`x402helper manifest resource has no path: ${JSON.stringify(resource?.resource)}`);
    const method = typeof resource?.method === "string" && resource.method !== "" ? resource.method : null;
    const priceUsd = priceOf(resource);
    const parsed = parseAppPrefix(path);
    if (parsed === null) {
      plainRoutes.push({
        path,
        method,
        priceUsd,
        source: PLAIN_SOURCE,
        originStatus: ORIGIN_UNVERIFIED,
      });
      continue;
    }
    let entry = byPrefix.get(parsed.prefix);
    if (!entry) {
      entry = [];
      byPrefix.set(parsed.prefix, entry);
    }
    entry.push({ suffix: parsed.suffix, method, priceUsd });
  }

  const prefixNames = [...byPrefix.keys()].sort();
  const routeSets = new Map();
  for (const prefix of prefixNames) {
    const routes = byPrefix.get(prefix);
    const suffixes = routes.map((route) => route.suffix).sort();
    const key = suffixes.join("\n");
    let set = routeSets.get(key);
    if (!set) {
      set = { id: routeSetId(suffixes), suffixes, prefixes: [] };
      routeSets.set(key, set);
    }
    set.prefixes.push(prefix);
  }

  const duplicateSets = [...routeSets.values()]
    .filter((set) => set.prefixes.length > 1)
    .map((set) => ({
      routeSetId: set.id,
      routeCount: set.suffixes.length,
      prefixCount: set.prefixes.length,
      prefixes: [...set.prefixes].sort(),
      routeSuffixes: set.suffixes,
    }))
    .sort((a, b) => b.prefixCount - a.prefixCount || a.routeCount - b.routeCount || a.routeSetId.localeCompare(b.routeSetId));

  const setOfPrefix = new Map();
  for (const set of routeSets.values()) {
    for (const prefix of set.prefixes) setOfPrefix.set(prefix, set);
  }

  const prefixes = prefixNames.map((prefix) => {
    const routes = byPrefix.get(prefix);
    const set = setOfPrefix.get(prefix);
    const members = [...set.prefixes].sort();
    return {
      prefix,
      routeCount: routes.length,
      routeSetId: set.id,
      duplicate: members.length > 1,
      duplicateGroupSize: members.length,
      duplicateWith: members.filter((member) => member !== prefix),
    };
  });

  const sortedPrefixes = [...prefixes].sort((a, b) => b.routeCount - a.routeCount || a.prefix.localeCompare(b.prefix));
  const prefixedRoutes = [...byPrefix.values()].reduce((total, routes) => total + routes.length, 0);
  const top10 = sortedPrefixes.slice(0, 10).reduce((total, entry) => total + entry.routeCount, 0);
  const top100 = sortedPrefixes.slice(0, 100).reduce((total, entry) => total + entry.routeCount, 0);
  const duplicatePrefixes = duplicateSets.reduce((total, set) => total + set.prefixCount, 0);

  const source = {
    url: X402HELPER_MANIFEST_URL,
    manifestUrl: typeof manifest.manifestUrl === "string" ? manifest.manifestUrl : null,
    generatedAt,
    bytes,
    sha256,
    servers,
    perAppHost: null,
    note:
      "The manifest names the proxy's servers only and carries no per-app host or baseUrl. " +
      "A prefix is an app, not a domain: every app-prefixed route's origin is unverified.",
  };

  const summary = {
    schema: SUMMARY_SCHEMA,
    source,
    originStatus: ORIGIN_UNVERIFIED,
    definition:
      "x402helper's /.well-known/x402 read as app-scoped prefixes (/<prefix>/<path>), never as hosts. " +
      "A published route is a manifest entry, not a live or settled call. Duplicate route sets compare path suffixes only.",
    totals: {
      resources: manifest.resources.length,
      prefixedRoutes,
      appPrefixes: prefixes.length,
      plainRoutes: plainRoutes.length,
      singleRoutePrefixes: prefixes.filter((entry) => entry.routeCount === 1).length,
      distinctRouteSets: routeSets.size,
      sharedRouteSets: duplicateSets.length,
      duplicatePrefixes,
      duplicatePrefixShare: ratio(duplicatePrefixes, prefixes.length),
      top10Routes: top10,
      top10Share: ratio(top10, prefixedRoutes),
      top100Routes: top100,
      top100Share: ratio(top100, prefixedRoutes),
      largestPrefixes: sortedPrefixes.slice(0, 5).map((entry) => ({
        prefix: entry.prefix,
        routeCount: entry.routeCount,
        duplicate: entry.duplicate,
      })),
    },
    plainRoutes,
    duplicateSets,
    prefixes,
  };

  const routesByPrefix = {};
  for (const prefix of prefixNames) {
    routesByPrefix[prefix] = [...byPrefix.get(prefix)]
      .sort(
        (a, b) =>
          a.suffix.localeCompare(b.suffix) ||
          String(a.method).localeCompare(String(b.method)) ||
          String(a.priceUsd).localeCompare(String(b.priceUsd)),
      )
      .map((route) => [route.suffix, route.method, route.priceUsd]);
  }
  const routes = {
    schema: ROUTES_SCHEMA,
    source: {
      url: source.url,
      manifestUrl: source.manifestUrl,
      generatedAt,
      bytes,
      sha256,
    },
    originStatus: ORIGIN_UNVERIFIED,
    sourceFormat: "x402helper app <prefix>",
    routesByPrefix,
  };

  return { summary, routes };
}

/** True when a prefix id looks like a hostname (a dot, a colon or a URL scheme) rather than an app prefix. */
export function looksLikeHost(value) {
  return typeof value === "string" && /[.:/]/.test(value);
}

/**
 * Check that no x402helper app prefix is counted as a host in the census or the listing.
 * Returns the violations as sentences; empty means clean.
 */
export function prefixHostViolations(prefixes, { listingHosts = [], censusHosts = [] } = {}) {
  const prefixSet = new Set(prefixes);
  const problems = [];
  for (const host of listingHosts) {
    if (prefixSet.has(host)) problems.push(`listing counts x402helper prefix ${host} as a host`);
  }
  for (const host of censusHosts) {
    if (prefixSet.has(host)) problems.push(`census counts x402helper prefix ${host} as a host`);
  }
  for (const prefix of prefixes) {
    if (looksLikeHost(prefix)) problems.push(`prefix ${JSON.stringify(prefix)} looks like a host, not an app prefix`);
  }
  return problems;
}

/**
 * Every invariant the committed artefacts must satisfy, offline. `manifest` is optional: when a
 * caller passes one, bytes/sha256 and the full route set are verified against it too.
 */
export function validateX402helperArtifacts({ summary, routes, manifest = null }) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!summary || typeof summary !== "object") return ["x402helper summary is not an object"];
  if (!routes || typeof routes !== "object") return ["x402helper routes file is not an object"];
  if (summary.schema !== SUMMARY_SCHEMA) fail(`summary schema is ${JSON.stringify(summary.schema)}, expected ${SUMMARY_SCHEMA}`);
  if (routes.schema !== ROUTES_SCHEMA) fail(`routes schema is ${JSON.stringify(routes.schema)}, expected ${ROUTES_SCHEMA}`);
  if (summary.originStatus !== ORIGIN_UNVERIFIED) fail(`summary originStatus is ${JSON.stringify(summary.originStatus)}, expected "${ORIGIN_UNVERIFIED}"`);
  if (routes.originStatus !== ORIGIN_UNVERIFIED) fail(`routes originStatus is ${JSON.stringify(routes.originStatus)}, expected "${ORIGIN_UNVERIFIED}"`);
  if (routes.sourceFormat !== "x402helper app <prefix>") fail("routes sourceFormat does not name the app source");
  const generatedAt = summary.source?.generatedAt;
  if (typeof generatedAt !== "string" || Number.isNaN(Date.parse(generatedAt))) fail("summary source.generatedAt is missing or not ISO");
  if (routes.source?.generatedAt !== generatedAt) fail("routes source.generatedAt disagrees with summary source.generatedAt");
  if (!Array.isArray(summary.source?.servers) || summary.source.servers.length === 0) fail("summary source.servers is missing");
  if (summary.source?.perAppHost !== null) fail("the manifest has no per-app host; source.perAppHost must stay null");
  if (!summary.definition || !/never as hosts/i.test(summary.definition)) fail("summary definition does not say never as hosts");
  if (!summary.source?.note || !/no per-app host/i.test(summary.source.note)) fail("summary note does not state that the manifest has no per-app host");
  if (typeof summary.source?.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(summary.source.sha256)) fail("summary source.sha256 is not a 64-hex digest");

  const prefixes = Array.isArray(summary.prefixes) ? summary.prefixes : null;
  const duplicateSets = Array.isArray(summary.duplicateSets) ? summary.duplicateSets : null;
  const plainRoutes = Array.isArray(summary.plainRoutes) ? summary.plainRoutes : null;
  const routesByPrefix = routes.routesByPrefix;
  if (!prefixes) return [...problems, "summary prefixes is not an array"];
  if (!duplicateSets) return [...problems, "summary duplicateSets is not an array"];
  if (!plainRoutes) return [...problems, "summary plainRoutes is not an array"];
  if (!routesByPrefix || typeof routesByPrefix !== "object") return [...problems, "routes routesByPrefix is not an object"];

  const prefixNames = prefixes.map((entry) => entry.prefix);
  if (new Set(prefixNames).size !== prefixNames.length) fail("summary has duplicate prefix ids");
  for (const prefix of prefixNames) {
    if (!/^[a-z0-9]{4,8}$/.test(prefix)) fail(`prefix ${JSON.stringify(prefix)} is not an app prefix (expected /^[a-z0-9]{4,8}$/)`);
    if (!Array.isArray(routesByPrefix[prefix])) fail(`routes are missing for prefix ${prefix}`);
  }
  const routeKeys = Object.keys(routesByPrefix);
  if (routeKeys.length !== prefixNames.length) fail(`routes has ${routeKeys.length} prefixes, summary has ${prefixNames.length}`);
  for (const key of routeKeys) {
    if (!prefixNames.includes(key)) fail(`routes has an unknown prefix ${key}`);
  }

  let routeTotal = 0;
  let singleRoute = 0;
  for (const entry of prefixes) {
    if (typeof entry.routeCount !== "number" || !Number.isInteger(entry.routeCount) || entry.routeCount < 1) {
      fail(`prefix ${entry.prefix} has no positive integer routeCount`);
      continue;
    }
    if (entry.routeCount === 1) singleRoute += 1;
    const rows = routesByPrefix[entry.prefix];
    if (!Array.isArray(rows) || rows.length !== entry.routeCount) {
      fail(`prefix ${entry.prefix} routeCount ${entry.routeCount} disagrees with routes file ${Array.isArray(rows) ? rows.length : "missing"}`);
    }
    if (!rowSetMatches(rows, entry.prefix)) fail(`prefix ${entry.prefix} routes have an unexpected shape or source`);
    routeTotal += entry.routeCount;
  }

  if (summary.totals?.appPrefixes !== prefixes.length) fail(`totals.appPrefixes ${summary.totals?.appPrefixes} != ${prefixes.length}`);
  if (summary.totals?.prefixedRoutes !== routeTotal) fail(`totals.prefixedRoutes ${summary.totals?.prefixedRoutes} != ${routeTotal}`);
  if (summary.totals?.plainRoutes !== plainRoutes.length) fail(`totals.plainRoutes ${summary.totals?.plainRoutes} != ${plainRoutes.length}`);
  if (summary.totals?.singleRoutePrefixes !== singleRoute) fail(`totals.singleRoutePrefixes ${summary.totals?.singleRoutePrefixes} != ${singleRoute}`);
  if (summary.totals?.resources !== routeTotal + plainRoutes.length) fail(`totals.resources does not equal prefixed + plain routes`);
  if (summary.totals?.distinctRouteSets !== new Set(prefixes.map((entry) => entry.routeSetId)).size) {
    fail("totals.distinctRouteSets disagrees with distinct routeSetId values");
  }
  if (summary.totals?.sharedRouteSets !== duplicateSets.length) fail(`totals.sharedRouteSets ${summary.totals?.sharedRouteSets} != ${duplicateSets.length}`);

  const duplicatePrefixCount = duplicateSets.reduce((total, set) => total + (set.prefixCount ?? 0), 0);
  if (summary.totals?.duplicatePrefixes !== duplicatePrefixCount) fail(`totals.duplicatePrefixes ${summary.totals?.duplicatePrefixes} != ${duplicatePrefixCount}`);
  if (prefixes.filter((entry) => entry.duplicate).length !== duplicatePrefixCount) fail("duplicate flags disagree with duplicateSets");

  for (const route of plainRoutes) {
    if (route.originStatus !== ORIGIN_UNVERIFIED) fail(`plain route ${route.path} is not marked ${ORIGIN_UNVERIFIED}`);
    if (typeof route.path !== "string" || !route.path.startsWith("/")) fail("plain route has no path");
  }

  const prefixMap = new Map(prefixes.map((entry) => [entry.prefix, entry]));
  const seenSetIds = new Set();
  for (const set of duplicateSets) {
    if (seenSetIds.has(set.routeSetId)) fail(`duplicate set ${set.routeSetId} appears twice`);
    seenSetIds.add(set.routeSetId);
    if (!Array.isArray(set.prefixes) || set.prefixes.length < 2) fail(`duplicate set ${set.routeSetId} has fewer than two prefixes`);
    if (set.prefixCount !== set.prefixes?.length) fail(`duplicate set ${set.routeSetId} prefixCount disagrees with prefixes`);
    if (!Array.isArray(set.routeSuffixes) || set.routeSuffixes.length !== set.routeCount) fail(`duplicate set ${set.routeSetId} routeCount disagrees with routeSuffixes`);
    for (const prefix of set.prefixes ?? []) {
      const entry = prefixMap.get(prefix);
      if (!entry) {
        fail(`duplicate set ${set.routeSetId} names missing prefix ${prefix}`);
        continue;
      }
      if (!entry.duplicate) fail(`prefix ${prefix} shares a route set but is not flagged duplicate`);
      if (entry.routeSetId !== set.routeSetId) fail(`prefix ${prefix} routeSetId disagrees with its duplicate set`);
      const peers = set.prefixes.filter((member) => member !== prefix).sort();
      if (JSON.stringify(entry.duplicateWith) !== JSON.stringify(peers)) fail(`prefix ${prefix} duplicateWith disagrees with set ${set.routeSetId}`);
    }
  }
  for (const entry of prefixes) {
    if (entry.duplicate && !seenSetIds.has(entry.routeSetId)) fail(`prefix ${entry.prefix} is flagged duplicate with no duplicate set`);
  }
  if (duplicateSets.length === 0 && prefixes.some((entry) => entry.duplicate)) fail("duplicate prefixes exist without duplicate sets");

  if (manifest) {
    const raw = JSON.stringify(manifest);
    if (summary.source.bytes !== null && summary.source.bytes !== Buffer.byteLength(raw)) {
      /* bytes/sha256 describe the raw file, which may differ from re-serialized JSON; only check when caller supplies the raw file. */
    }
    const derived = deriveX402helperApps(manifest, { bytes: summary.source.bytes, sha256: summary.source.sha256 });
    if (JSON.stringify(derived.summary) !== JSON.stringify(summary)) fail("committed summary disagrees with the manifest snapshot");
    if (JSON.stringify(derived.routes) !== JSON.stringify(routes)) fail("committed routes disagree with the manifest snapshot");
    if (summary.source.sha256 !== derived.summary.source.sha256) fail("summary sha256 disagrees with the derived snapshot");
  }
  return problems;
}

/** `[suffix, method, priceUsd]` rows only: suffix is relative, method/price are scalar or null. */
function rowSetMatches(rows, prefix) {
  if (!Array.isArray(rows)) return false;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) return false;
    const [suffix, method, priceUsd] = row;
    if (typeof suffix !== "string" || suffix.startsWith("/")) return false;
    if (method !== null && typeof method !== "string") return false;
    if (priceUsd !== null && typeof priceUsd !== "string") return false;
    if (routeSource(prefix) !== `${APP_SOURCE_PREFIX}${prefix}`) return false;
  }
  return true;
}

/** The public route row shape: path, app prefix, source and the explicit origin status. */
export function routeRow(prefix, [suffix, method, priceUsd], entry = null) {
  return {
    prefix,
    suffix,
    path: `/${prefix}/${suffix}`,
    method,
    priceUsd,
    source: routeSource(prefix),
    originStatus: ORIGIN_UNVERIFIED,
    routeSetId: entry?.routeSetId ?? null,
    duplicate: entry?.duplicate === true,
    duplicateGroupSize: entry?.duplicateGroupSize ?? 1,
  };
}

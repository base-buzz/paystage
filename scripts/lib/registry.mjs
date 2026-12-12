/**
 * One place that knows the MCP registry's query surface, so no caller has to remember the tombstone rule.
 *
 * Facts (R296, measured 2026-12-13 against `/openapi.json` and the live `v0` API):
 *
 *   - `/v0/servers` takes `cursor`, `limit`, `updated_since`, `search`, `version`, `include_deleted`.
 *     It has **no `status` parameter**, and an unknown parameter is silently ignored — so
 *     `?status=deleted` answers 200 with the ordinary active rows and looks like a working filter.
 *   - A withdrawn server is absent from the default listing and present only with
 *     `include_deleted=true` (and then carries `_meta["…/official"].status === "deleted"`).
 *     `updated_since` forces the tombstone on, which is why a delta crawl can see deletions.
 *   - `/v0/servers/{name}/versions` answers 404 for a deleted name **and** for a name that never
 *     existed. 404 therefore cannot answer "does this exist", and no code here uses it that way:
 *     existence is a membership test against the listing the crawl itself indexed.
 */

export const REGISTRY_ORIGIN = "registry.modelcontextprotocol.io";
export const OFFICIAL_META = "io.modelcontextprotocol.registry/official";

/** The status a row carries, read from the `_meta` block the registry documents. */
export function entryStatus(entry) {
  return entry?._meta?.[OFFICIAL_META]?.status ?? null;
}

/** A tombstone is still a row; it is not a live server and must not enter a live sample. */
export function isDeleted(entry) {
  return entryStatus(entry) === "deleted";
}

/**
 * Normalise a registry request URL: every listing and every by-name versions call asks for tombstones,
 * and no request may carry `status=` (the API would ignore it and return the unfiltered list).
 *
 * Throws rather than silently repairing `status=`: a caller that wrote that filter believes it selected
 * something, and quietly dropping the parameter would leave the belief in place.
 */
export function registryUrl(raw) {
  const url = new URL(raw);
  if (url.hostname !== REGISTRY_ORIGIN) return raw;
  if (url.searchParams.has("status")) {
    throw new Error(`registry request carries status= (not a registry parameter, silently ignored): ${raw}`);
  }
  if (url.pathname === "/v0/servers" || url.pathname.startsWith("/v0/servers/")) {
    url.searchParams.set("include_deleted", "true");
  }
  return url.toString();
}

/** Build a listing URL with the tombstone flag always on. `updatedSince` is the delta path. */
export function listingUrl({ search, limit = 100, updatedSince, cursor, version } = {}) {
  const url = new URL(`https://${REGISTRY_ORIGIN}/v0/servers`);
  if (search !== undefined) url.searchParams.set("search", search);
  if (limit !== undefined) url.searchParams.set("limit", String(limit));
  if (version !== undefined) url.searchParams.set("version", version);
  if (updatedSince) url.searchParams.set("updated_since", updatedSince);
  if (cursor) url.searchParams.set("cursor", cursor);
  url.searchParams.set("include_deleted", "true");
  return url.toString();
}

/**
 * Latest version for one exact server name, from a listing payload.
 *
 * Membership is the point: an entry that is absent from a listing that includes tombstones is either
 * deleted-and-beyond-the-index or was never listed, and the two are indistinguishable — so callers say
 * "not in the listing", never "never existed". Deleted rows are excluded from a *current version* answer.
 */
export function latestVersionFromListing(payload, name, { includeDeleted = false } = {}) {
  const entries = (payload?.servers ?? []).filter((entry) => entry?.server?.name === name);
  const versions = entries
    .filter((entry) => includeDeleted || !isDeleted(entry))
    .map((entry) => entry.server?.version)
    .filter(Boolean);
  if (versions.length === 0) return null;
  return versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
}

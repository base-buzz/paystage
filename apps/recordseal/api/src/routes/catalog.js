/**
 * GET /v1/catalog — the public RecordSeal catalogue manifest, read-only and unauthenticated.
 *
 * Rows and fields are the source of truth in apps/recordseal/catalog/manifest.jsonl; the
 * Worker serves a generated copy (catalog.manifest.json, written by
 * apps/recordseal/catalog/emit-api-catalog.mjs) because it has no filesystem. The API test
 * suite asserts this endpoint and the manifest agree.
 *
 * Query parameters:
 *   limit   integer 1..100, default 50
 *   offset  integer >= 0, default 0
 */
import CATALOGUE_ROWS from "./catalog.manifest.json" with { type: "json" };

export const CATALOG_SCHEMA = "recordseal.catalog.v1";
export const CATALOG_DEFAULT_LIMIT = 50;
export const CATALOG_MAX_LIMIT = 100;

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function error(status, code, message) {
  return json(status, { error: { code, message } });
}

function parseInteger(raw) {
  if (!/^(0|[1-9][0-9]*)$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

export function handleCatalog(request) {
  const url = new URL(request.url);

  let limit = CATALOG_DEFAULT_LIMIT;
  const limitRaw = url.searchParams.get("limit");
  if (limitRaw !== null) {
    const parsed = parseInteger(limitRaw);
    if (parsed === null || parsed < 1 || parsed > CATALOG_MAX_LIMIT) {
      return error(400, "invalid_request", `limit must be an integer between 1 and ${CATALOG_MAX_LIMIT}.`);
    }
    limit = parsed;
  }

  let offset = 0;
  const offsetRaw = url.searchParams.get("offset");
  if (offsetRaw !== null) {
    const parsed = parseInteger(offsetRaw);
    if (parsed === null) {
      return error(400, "invalid_request", "offset must be a non-negative integer.");
    }
    offset = parsed;
  }

  const total = CATALOGUE_ROWS.length;
  const rows = CATALOGUE_ROWS.slice(offset, offset + limit);
  const nextOffset = offset + rows.length < total ? offset + rows.length : null;

  return json(200, {
    schema: CATALOG_SCHEMA,
    rows,
    pagination: {
      limit,
      offset,
      total,
      returned: rows.length,
      next_offset: nextOffset,
      has_more: nextOffset !== null,
    },
  });
}

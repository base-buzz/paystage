/**
 * One pager for every script that walks an API publishing a `total` (#733).
 *
 * R88 found the defect this module exists for: the observatory reports `total` in every response,
 * and the 2026-12-01 capture walked 125 providers short of it — 4,948 rows recorded against a
 * reported 5,073. Nothing failed, because the loop trusted that it had reached the end. A number
 * derived from that read was published as a market figure.
 *
 * The rules here are deliberately narrow:
 *
 *  1. **A walk is verified against the API's own total on its last page**, not against "the loop
 *     stopped finding rows". An exact fit returns the rows; any other result throws.
 *  2. **The failure is named.** `PartialWalkError` is a short walk and carries `fetched` and
 *     `total`, and its message prints both with thousands separators: `fetched 4,948 of 5,073`.
 *     `PageCapError` is a walk that would exceed the page cap; `MissingTotalError` is a response
 *     with no numeric total, which cannot be verified at all.
 *  3. **The cap is a bound, not a suggestion.** A growing population cannot turn one script into an
 *     unbounded loop; the cap fails loudly and names the cap, and the caller raises it deliberately.
 *  4. **No network in tests.** `fetchJson` is injected, so the fixtures exercise the page loop, the
 *     assertion, the cap and the message without a socket.
 *
 * The page URL preserves any existing query parameters and sets `limit` / `offset`. A caller that
 * needs different parameter names passes its own `fetchJson`, which receives the base URL, offset
 * and limit and can build the request however that API spells it.
 */

/** Thousands-separated in the one place every message uses, so `4,948` cannot drift to `4948`. */
const COUNTS = new Intl.NumberFormat("en-US");

/** Format a count for a message. A non-number is printed as-is rather than invented as zero. */
export function formatCount(value) {
  return typeof value === "number" && Number.isFinite(value) ? COUNTS.format(value) : String(value);
}

/** Base class so a caller can catch every pager refusal without catching the API's own errors. */
export class VerifiedPagerError extends Error {
  constructor(name, message, details = {}) {
    super(message);
    this.name = name;
    Object.assign(this, details);
  }
}

/**
 * The walk did not fetch the number of rows the API said it would.
 *
 * `fetched` and `total` are on the error, not just in the message, so a caller can log or store
 * the two numbers without parsing prose. A short walk is a `PartialWalkError`; an over-fetch is the
 * same mismatch with a different name because "we got more than the API claims" is a different bug.
 */
export class WalkMismatchError extends VerifiedPagerError {
  constructor({ fetched, total, label = "verified-pager", unit = " rows", source = null }) {
    const where = source ? ` from ${source}` : "";
    super(
      "WalkMismatchError",
      `${label}: COUNT MISMATCH — fetched ${formatCount(fetched)} of ${formatCount(total)}${unit}${where}; ` +
        "refusing a walk that does not match the reported total",
      { fetched, total, label, source },
    );
  }
}

/** A short walk: the named failure from R88. Its message carries both counts. */
export class PartialWalkError extends WalkMismatchError {
  constructor({ fetched, total, label = "verified-pager", unit = " rows", source = null }) {
    super({ fetched, total, label, unit, source });
    this.name = "PartialWalkError";
    this.message =
      `${label}: PARTIAL WALK — fetched ${formatCount(fetched)} of ${formatCount(total)}${unit}` +
      `${source ? ` from ${source}` : ""}; refusing to return a short read`;
  }
}

/** The walk would need more pages than the caller allowed. The cap is named, with progress so far. */
export class PageCapError extends VerifiedPagerError {
  constructor({ pages, maxPages, fetched, total, label = "verified-pager", unit = " rows", source = null }) {
    const totalText = Number.isFinite(total) ? ` of ${formatCount(total)}${unit}` : "";
    super(
      "PageCapError",
      `${label}: PAGE CAP — fetched ${formatCount(fetched)}${totalText} in ${formatCount(pages)} page(s)` +
        `${source ? ` from ${source}` : ""}; cap is ${formatCount(maxPages)} page(s), so the walk cannot be completed`,
      { pages, maxPages, fetched, total, label, source },
    );
  }
}

/** No numeric total in the response: a walk against it cannot be verified, so it is refused. */
export class MissingTotalError extends VerifiedPagerError {
  constructor({ label = "verified-pager", source = null, body = undefined }) {
    super(
      "MissingTotalError",
      `${label}: the response publishes no numeric total${source ? ` (${source})` : ""}; ` +
        "a walk cannot be verified against a total it was not given",
      { label, source, body },
    );
  }
}

/** The API changed its reported total mid-walk. That makes every offset after it suspect. */
export class TotalChangedError extends VerifiedPagerError {
  constructor({ first, seen, label = "verified-pager", source = null }) {
    super(
      "TotalChangedError",
      `${label}: the reported total changed mid-walk (${formatCount(first)} then ${formatCount(seen)})` +
        `${source ? ` from ${source}` : ""}; refusing offsets that were computed against the first total`,
      { first, seen, label, source },
    );
  }
}

/** The default page reader. Tests inject their own; nothing here runs under `node --test`. */
async function defaultFetchJson(url, { timeoutMs = 30_000 } = {}) {
  const response = await fetch(url, {
    headers: { "user-agent": "paystage-verified-pager/1.0 (+https://paystage.xyz)" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
  return response.json();
}

/** Default rows field: the shapes the observatory and similar list endpoints publish. */
function defaultSelectRows(body) {
  if (Array.isArray(body)) return body;
  const rows = body?.providers ?? body?.rows ?? body?.items ?? body?.data;
  if (!Array.isArray(rows)) throw new Error("verified-pager: the response carries no array of rows (providers/rows/items/data)");
  return rows;
}

/** Default total field: `total`, then the two common aliases. */
function defaultReadTotal(body) {
  return body?.total ?? body?.totalCount ?? body?.totalElements;
}

/** Append `limit`/`offset` to the URL without dropping parameters the endpoint already carries. */
export function pageUrl(url, { offset, limit }) {
  const target = new URL(url);
  target.searchParams.set("limit", String(limit));
  target.searchParams.set("offset", String(offset));
  return target.toString();
}

/**
 * Walk every page and return the rows only when the walk is whole.
 *
 * @param {object} options
 * @param {string} options.url                   the list endpoint
 * @param {Function} [options.fetchJson]         `(url, { offset, limit }) => parsed body`; injected in tests
 * @param {number} [options.pageSize=100]        rows requested per page
 * @param {number} [options.maxPages=200]        hard cap; a walk that would exceed it throws PageCapError
 * @param {(body:any)=>any[]} [options.selectRows] reads the rows from a response
 * @param {(body:any)=>number} [options.readTotal]  reads the API's reported total
 * @param {string} [options.label]               prefix for every error message
 * @param {string} [options.unit]                e.g. " providers"
 * @param {number} [options.timeoutMs]           passed to the default fetcher
 * @returns {Promise<{rows:any[], total:number, pages:number, complete:true}>}
 */
export async function walkVerifiedPages({
  url,
  fetchJson = defaultFetchJson,
  pageSize = 100,
  maxPages = 200,
  selectRows = defaultSelectRows,
  readTotal = defaultReadTotal,
  label = "verified-pager",
  unit = " rows",
  timeoutMs = 30_000,
} = {}) {
  if (typeof url !== "string" || url === "") throw new TypeError("verified-pager: url is required");
  if (!Number.isInteger(pageSize) || pageSize <= 0) throw new TypeError("verified-pager: pageSize must be a positive integer");
  if (!Number.isInteger(maxPages) || maxPages <= 0) throw new TypeError("verified-pager: maxPages must be a positive integer");

  const rows = [];
  let total = null;
  let pages = 0;

  for (let offset = 0; ; offset += pageSize) {
    if (pages >= maxPages) {
      throw new PageCapError({ pages, maxPages, fetched: rows.length, total, label, unit, source: url });
    }

    const body = await fetchJson(pageUrl(url, { offset, limit: pageSize }), { offset, limit: pageSize });
    pages += 1;

    const reported = Number(readTotal(body));
    if (!Number.isFinite(reported) || reported < 0) {
      throw new MissingTotalError({ label, source: url, body });
    }
    if (total === null) {
      total = reported;
    } else if (reported !== total) {
      throw new TotalChangedError({ first: total, seen: reported, label, source: url });
    }

    const pageRows = selectRows(body);
    rows.push(...pageRows);

    if (rows.length > total) {
      throw new WalkMismatchError({ fetched: rows.length, total, label, unit, source: url });
    }
    if (offset + pageSize >= total) break;
    // A page that returns nothing before the total is reached cannot make progress; stop here and
    // let the assertion below name the shortfall rather than spinning to the cap.
    if (pageRows.length === 0) break;
  }

  assertComplete({ fetched: rows.length, total, label, unit, source: url });
  return { rows, total, pages, complete: true };
}

/**
 * The assertion, usable on its own by a walker whose loop already exists (the detail walk over a
 * known population). Throws `PartialWalkError` for a short read and `WalkMismatchError` for an
 * over-read; both carry the two counts.
 */
export function assertComplete({ fetched, total, label = "verified-pager", unit = " rows", source = null } = {}) {
  if (!Number.isInteger(fetched) || fetched < 0) {
    throw new TypeError(`verified-pager: fetched must be a non-negative integer, got ${String(fetched)}`);
  }
  const expected = Number(total);
  if (!Number.isFinite(expected) || expected < 0) {
    throw new MissingTotalError({ label, source });
  }
  if (fetched < expected) throw new PartialWalkError({ fetched, total: expected, label, unit, source });
  if (fetched > expected) throw new WalkMismatchError({ fetched, total: expected, label, unit, source });
  return true;
}

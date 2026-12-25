/**
 * Read the Coinbase CDP Bazaar discovery index without depending on the ops volume.
 *
 * The ops tree lost its collector scripts in the 2026-11-28 empty-tree incident, and the measurement refresh
 * (#1947) could not run any of its documented commands. This is the repo-side reader: two shapes the
 * measurements need, one request budget and one rule about a walk that closes.
 *
 *   - `fetchSample` reads a fixed number of pages in the index's own order (the /lab demand counter's
 *     five pages of 100).
 *   - `walkCatalogue` reads every page and retries the whole walk when `pagination.total` moves mid-walk,
 *     because offsets computed against a moving total are not a snapshot.
 *
 * A failed page throws. A short last page is returned with the actual count, never padded; the caller must
 * record what it read and what the API reported, and the pages show both.
 */

export const DISCOVERY_URL =
  process.env.PAYSTAGE_DISCOVERY_URL ?? "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pageUrl(offset, limit) {
  const url = new URL(DISCOVERY_URL);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("offset", String(offset));
  return url.toString();
}

export async function fetchJson(url, { timeoutMs = 30_000, retries = 3 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 160)}`);
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(1_500 * attempt);
    }
  }
  throw new Error(`bazaar-discovery: request failed after ${retries} attempts — ${lastError?.message ?? lastError}`);
}

function rowsOf(body) {
  if (Array.isArray(body?.items)) return body.items;
  if (Array.isArray(body?.resources)) return body.resources;
  return [];
}

function totalOf(body) {
  const total = Number(body?.pagination?.total ?? body?.total);
  return Number.isFinite(total) ? total : null;
}

/** First `pages` pages of `perPage` in the index's own order. */
export async function fetchSample({ pages = 5, perPage = 100, delayMs = 150 } = {}) {
  const items = [];
  let total = null;
  let pagesRead = 0;
  for (let page = 0; page < pages; page += 1) {
    const body = await fetchJson(pageUrl(page * perPage, perPage));
    const rows = rowsOf(body);
    const reported = totalOf(body);
    if (total === null) total = reported;
    items.push(...rows);
    pagesRead += 1;
    if (rows.length < perPage) break;
    if (page + 1 < pages) await sleep(delayMs);
  }
  return {
    url: DISCOVERY_URL,
    perPage,
    pagesRequested: pages,
    pagesRead,
    total,
    fetchedAt: new Date().toISOString(),
    items,
  };
}

/** Every page of the index. A moving total restarts the walk; the result names the attempt that closed. */
export async function walkCatalogue({ limit = 1_000, delayMs = 100, attempts = 5 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const fetchedAt = new Date().toISOString();
    try {
      const items = [];
      let total = null;
      let pagesRead = 0;
      for (let offset = 0; ; offset += limit) {
        const body = await fetchJson(pageUrl(offset, limit));
        const rows = rowsOf(body);
        const reported = totalOf(body);
        if (total === null) total = reported;
        if (reported !== null && total !== null && reported !== total) {
          throw new Error(`pagination.total moved ${total} → ${reported} at offset ${offset}`);
        }
        items.push(...rows);
        pagesRead += 1;
        if (rows.length < limit) break;
        if (total !== null && items.length >= total) break;
        await sleep(delayMs);
      }
      return {
        url: DISCOVERY_URL,
        limit,
        pagesRead,
        totalReported: total,
        fetchedAt,
        attempts: attempt,
        items,
      };
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(2_000);
    }
  }
  throw new Error(`bazaar-discovery: the catalogue walk never closed — ${lastError?.message ?? lastError}`);
}

/** Median of the finite numbers, or null when the sample has none. */
export function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Lower-cased Base USDC asset address. */
export const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

/** The first accept on Base paying USDC, or null. */
export function baseUsdcAccept(item) {
  const accepts = Array.isArray(item?.accepts) ? item.accepts : [];
  return (
    accepts.find(
      (accept) =>
        String(accept?.network ?? "").toLowerCase() === "eip155:8453" &&
        String(accept?.asset ?? "").toLowerCase() === BASE_USDC,
    ) ?? null
  );
}

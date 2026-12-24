/**
 * Content negotiation for `/lists` (#1173).
 *
 * The deny lists already exist as a rendered page and as a generated manifest; the only thing missing was an API
 * spelling. `Accept: application/json` (or `?format=json`) on `/lists` serves the same rows as JSON, derived from the
 * same manifest the page renders. A browser sends `text/html`, so it keeps the HTML page; an explicit JSON preference
 * wins when both are named with equal or lower quality for HTML.
 */
export function acceptsListsJson(accept: string | null | undefined): boolean {
  if (!accept) return false;
  let jsonQuality = -1;
  let htmlQuality = -1;
  for (const part of accept.split(",")) {
    const [rawType, ...params] = part.trim().toLowerCase().split(";");
    if (!rawType) continue;
    let quality = 1;
    for (const param of params) {
      const match = /^\s*q\s*=\s*([0-9.]+)\s*$/.exec(param);
      if (match) {
        const parsed = Number(match[1]);
        quality = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (rawType === "application/json") jsonQuality = Math.max(jsonQuality, quality);
    else if (rawType === "text/html" || rawType === "application/xhtml+xml") {
      htmlQuality = Math.max(htmlQuality, quality);
    }
  }
  return jsonQuality > 0 && jsonQuality >= htmlQuality;
}

/** Whether a request to `/lists` asked for the JSON representation. */
export function wantsListsJson(options: {
  pathname: string;
  method: string;
  accept: string | null | undefined;
  format: string | null | undefined;
}): boolean {
  if (options.pathname !== "/lists") return false;
  if (options.method !== "GET" && options.method !== "HEAD") return false;
  if (options.format?.toLowerCase() === "json") return true;
  return acceptsListsJson(options.accept);
}

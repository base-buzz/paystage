/**
 * Count a host's own published routes from its OpenAPI document or x402 manifest (#1289 / R402).
 *
 * The board's census `endpoints` is a probe count — a handful of endpoints the x402 Observatory recorded for a
 * host. A host that publishes a large OpenAPI or `/.well-known/x402` file is making a different claim: its own
 * list of routes. The file can be hundreds of megabytes (x402helper.xyz's OpenAPI is 172 MB), so this module
 * counts paths in a bounded prefix and marks the result as a floor when the read was truncated. It never parses
 * the whole document and it never follows a second host's list on the host's behalf.
 *
 * The scanner is a small JSON state machine over the prefix. It counts:
 *   - keys of the root `paths` object (OpenAPI), or
 *   - elements of the root `resources` array (x402 manifest).
 *
 * A truncated prefix yields the complete entries seen before the cut. That is a floor, not a total, and every
 * record keeps `truncated` and the response's full `contentLength` beside the count.
 */

/** The default byte budget: the 62.5 MB slice R402 read from x402helper's OpenAPI. */
export const DEFAULT_BYTE_BUDGET = 62_500_000;

const isWhitespace = (ch) => ch === " " || ch === "\n" || ch === "\r" || ch === "\t";

/**
 * Scan a JSON prefix and count root `paths` keys or root `resources` array elements.
 * Returns `{ routes, key }`; `key` is `"paths"` or `"resources"` when that root member was found, else null.
 */
export function scanRouteCount(text) {
  const source = String(text ?? "");
  let index = 0;
  const length = source.length;

  /** Read the next JSON string token, starting at the opening quote. Undecoded raw content is enough for keys. */
  function readString() {
    let out = "";
    index += 1; // opening quote
    while (index < length) {
      const ch = source[index];
      if (ch === "\\") {
        const next = source[index + 1];
        if (next === undefined) return { closed: false, value: out };
        if (next === "u") {
          out += source.slice(index, index + 6);
          index += 6;
        } else {
          out += next;
          index += 2;
        }
        continue;
      }
      if (ch === '"') {
        index += 1;
        return { closed: true, value: out };
      }
      out += ch;
      index += 1;
    }
    return { closed: false, value: out };
  }

  /** Skip a primitive token (number, true, false, null). */
  function skipPrimitive() {
    while (index < length) {
      const ch = source[index];
      if (isWhitespace(ch) || ch === "," || ch === "}" || ch === "]") break;
      index += 1;
    }
  }

  /** Frame: { type: "object"|"array", state, lastKey, isPaths, isResources } */
  const stack = [];
  let routes = 0;
  let foundKey = null;
  let rootFrame = null;

  const top = () => stack[stack.length - 1];

  /** A value starts in the current frame; update its parser state and maybe count array elements. */
  function valueStarted() {
    const frame = top();
    if (!frame) return;
    if (frame.state !== "value" && frame.state !== "valueOrEnd") return;
    if (frame.isResources) routes += 1;
    frame.state = "commaOrEnd";
  }

  while (index < length) {
    const ch = source[index];
    if (isWhitespace(ch)) {
      index += 1;
      continue;
    }
    if (ch === '"') {
      const frame = top();
      if (frame && frame.type === "object" && (frame.state === "keyOrEnd" || frame.state === "key")) {
        const { closed, value } = readString();
        if (!closed) break;
        frame.lastKey = value;
        if (frame.isPaths) routes += 1;
        if (frame === rootFrame && (value === "paths" || value === "resources")) foundKey = value;
        frame.state = "colon";
      } else {
        const { closed } = readString();
        if (!closed) break;
        valueStarted();
      }
      continue;
    }
    if (ch === "{") {
      const parent = top();
      const isRoot = parent === undefined;
      const startsPaths = parent && parent === rootFrame && parent.lastKey === "paths";
      valueStarted();
      const frame = { type: "object", state: "keyOrEnd", lastKey: null, isPaths: Boolean(startsPaths), isResources: false };
      stack.push(frame);
      if (isRoot) rootFrame = frame;
      index += 1;
      continue;
    }
    if (ch === "[") {
      const parent = top();
      const startsResources = parent && parent === rootFrame && parent.lastKey === "resources";
      valueStarted();
      stack.push({ type: "array", state: "valueOrEnd", lastKey: null, isPaths: false, isResources: Boolean(startsResources) });
      index += 1;
      continue;
    }
    if (ch === "}") {
      if (top()?.type === "object") stack.pop();
      index += 1;
      continue;
    }
    if (ch === "]") {
      if (top()?.type === "array") stack.pop();
      index += 1;
      continue;
    }
    if (ch === ":") {
      const frame = top();
      if (frame && frame.state === "colon") frame.state = "value";
      index += 1;
      continue;
    }
    if (ch === ",") {
      const frame = top();
      if (frame) frame.state = frame.type === "object" ? "keyOrEnd" : "valueOrEnd";
      index += 1;
      continue;
    }
    // A primitive value (number / true / false / null).
    if (top() && (top().state === "value" || top().state === "valueOrEnd")) {
      valueStarted();
      skipPrimitive();
      if (index < length && source[index] === ",") continue;
      continue;
    }
    index += 1;
  }

  return { routes, key: foundKey };
}

/**
 * Normalize a host's capture into the committed record. Kept pure so the guard can re-derive `countIsFloor` and
 * `routesPublished` from the stored byte counts.
 */
export function derivePublishedRoute(host, capture) {
  const h = String(host ?? "").trim().toLowerCase();
  if (!h) throw new Error("published-routes: a record needs a host");
  if (!capture || typeof capture !== "object") throw new Error(`published-routes: ${h} has no capture`);
  if (capture.kind === "none") {
    return {
      host: h,
      kind: "none",
      readOn: capture.readOn,
      checked: Array.isArray(capture.checked) ? capture.checked : [],
      reason: capture.reason ?? "no published route list found",
    };
  }
  if (!Number.isInteger(capture.routesPublished) || capture.routesPublished < 0) {
    throw new Error(`published-routes: ${h} routesPublished is not a non-negative integer`);
  }
  const bytesRead = Number.isInteger(capture.bytesRead) && capture.bytesRead >= 0 ? capture.bytesRead : null;
  const contentLength = Number.isInteger(capture.contentLength) && capture.contentLength > 0 ? capture.contentLength : null;
  const truncated = Boolean(capture.truncated) || (contentLength !== null && bytesRead !== null && bytesRead < contentLength);
  return {
    host: h,
    kind: capture.kind,
    sourceUrl: capture.sourceUrl,
    readOn: capture.readOn,
    routesPublished: capture.routesPublished,
    countIsFloor: truncated,
    bytesRead,
    contentLength,
    truncated,
    status: Number.isInteger(capture.status) ? capture.status : null,
  };
}

/** Render a byte count as MB to one decimal, for prose beside a truncated spec read. */
export function formatMegabytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  const mb = bytes / 1_000_000;
  return mb >= 100 ? mb.toFixed(0) : mb.toFixed(1);
}

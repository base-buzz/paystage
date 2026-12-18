/**
 * What `/api/mint/inspect` actually saw.
 *
 * The route is not a proxy and does not render the source. It reports facts a person can check: the final URL after
 * redirects, the status, the content type, the title, the number of bytes read, and which machine-readable surfaces
 * the origin advertises. A field we could not read is `null` with a reason, never a plausible-looking default.
 *
 * Every step is guarded by `url-guard.ts` — the initial URL, every redirect target, and every advertised-surface
 * probe. The body is capped and the whole call is capped at five seconds; a body over the cap is refused rather than
 * truncated, because a title read from half a document is a fact about half a document.
 */
import { countSnapshotRows } from "./tier";
import {
  createDohResolver,
  resolveTarget,
  validateUrl,
  type HostResolver,
} from "./url-guard";
import { INSPECT_MAX_BYTES } from "./limits";

export { INSPECT_MAX_BYTES };

export const INSPECT_TIMEOUT_MS = 5_000;
export const INSPECT_MAX_REDIRECTS = 3;
const SURFACE_TIMEOUT_MS = 3_000;
const MAX_TITLE_LENGTH = 300;

/** The probes are the conventional discovery paths, not a guess about this particular site. */
export const SURFACE_CANDIDATES = [
  { path: "/openapi.json", label: "OpenAPI description" },
  { path: "/.well-known/x402", label: "x402 discovery document" },
  { path: "/.well-known/agent-registration.json", label: "agent registration document" },
  { path: "/llms.txt", label: "llms.txt" },
] as const;

export interface SurfaceCheck {
  path: string;
  label: string;
  status: number | null;
  contentType: string | null;
  found: boolean;
  /** Why the probe could not say, when it could not. Never a guess. */
  note: string | null;
}

export type InspectFailure =
  | "not_a_string"
  | "empty"
  | "too_long"
  | "invalid_url"
  | "bad_scheme"
  | "credentials"
  | "private_host"
  | "private_target"
  | "dns_failed"
  | "too_many_redirects"
  | "body_too_large"
  | "timeout"
  | "unreachable"
  | "bad_response";

export interface InspectResult {
  ok: true;
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string | null;
  title: string | null;
  /** Bytes of the document body actually read. Not `content-length`, which can lie. */
  bytes: number;
  /** Rows counted from a structured body, or null when the document has no readable row count. */
  rows: number | null;
  bodyKind: "html" | "json" | "text" | "binary";
  /** The captured body, present only when the caller asked to snapshot it (dataset mints). */
  body?: Uint8Array;
  redirects: string[];
  surfaces: SurfaceCheck[];
  inspectedAt: string;
}

export type InspectOutcome =
  | InspectResult
  | { ok: false; reason: InspectFailure; detail: string; url?: string; status?: number };

export interface InspectDeps {
  fetch: typeof fetch;
  resolve: HostResolver;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Keep the body on the result so a dataset mint can store the exact bytes it inspected. */
  captureBody?: boolean;
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function isEmptyAnswer(status: number): boolean {
  return status === 204 || status === 205 || status === 304;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}

function timeoutFailure(url: URL): InspectOutcome {
  return { ok: false, reason: "timeout", detail: "the source did not answer within 5 seconds", url: url.href };
}

/**
 * Read at most `maxBytes` of the body. A declared length over the cap is refused before a byte is read; an undeclared
 * one is counted as it arrives and the read is cancelled the moment it crosses the cap.
 */
async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: "body_too_large" }> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, reason: "body_too_large" };

  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) return { ok: false, reason: "body_too_large" };
    return { ok: true, bytes: buffer };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "body_too_large" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

function decodeTitle(html: string): string | null {
  const match = /<title[^>]*>([\s\S]{0,2000}?)<\/title>/i.exec(html);
  if (!match) return null;
  const title = match[1]
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
  return title || null;
}

function classifyBody(contentType: string | null, text: string): InspectResult["bodyKind"] {
  const type = (contentType ?? "").toLowerCase();
  if (type.includes("html") || /^\s*<(!doctype|html|head|body|title)/i.test(text)) return "html";
  if (type.includes("json")) return "json";
  if (type.startsWith("text/") || type.includes("xml") || type.includes("javascript")) return "text";
  if (!type) {
    const trimmed = text.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
    if (trimmed.startsWith("<")) return "html";
    return "text";
  }
  return "binary";
}

/** A GET whose only product is a status: the body is cancelled as soon as the headers arrive. */
async function probeSurface(
  origin: string,
  candidate: (typeof SURFACE_CANDIDATES)[number],
  deps: InspectDeps,
): Promise<SurfaceCheck> {
  const url = new URL(candidate.path, origin);
  const base = { path: candidate.path, label: candidate.label };
  try {
    const response = await deps.fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(Math.min(SURFACE_TIMEOUT_MS, deps.timeoutMs ?? INSPECT_TIMEOUT_MS)),
      headers: { accept: "application/json, text/plain;q=0.9, */*;q=0.8", "user-agent": "mint402-inspect/1" },
    });
    await response.body?.cancel().catch(() => undefined);
    const found = (response.status >= 200 && response.status < 400) || isRedirect(response.status);
    return {
      ...base,
      status: response.status,
      contentType: response.headers.get("content-type"),
      found,
      note: found ? null : `answered ${response.status}`,
    };
  } catch (error) {
    const timedOut = errorName(error) === "TimeoutError" || errorName(error) === "AbortError";
    return {
      ...base,
      status: null,
      contentType: null,
      found: false,
      note: timedOut ? "did not answer within 3 seconds" : "the probe did not answer",
    };
  }
}

/**
 * The inspector. `deps` is required rather than defaulted so a caller cannot accidentally pick up the ambient fetch
 * without also choosing a resolver: the two are one decision.
 */
export async function inspectSource(raw: unknown, deps: InspectDeps): Promise<InspectOutcome> {
  const validated = validateUrl(raw);
  if (!validated.ok) {
    return { ok: false, reason: validated.reason as InspectFailure, detail: validated.detail };
  }

  const timeoutMs = deps.timeoutMs ?? INSPECT_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? INSPECT_MAX_BYTES;
  const maxRedirects = deps.maxRedirects ?? INSPECT_MAX_REDIRECTS;
  const requestedUrl = validated.url.href;
  const redirects: string[] = [];
  let current = validated.url;

  for (let hop = 0; ; hop += 1) {
    const resolved = await resolveTarget(current, deps.resolve);
    if (!resolved.ok) {
      return {
        ok: false,
        reason: resolved.reason === "private_address" ? "private_target" : "dns_failed",
        detail: resolved.detail,
        url: current.href,
      };
    }

    let response: Response;
    try {
      response = await deps.fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.7",
          "user-agent": "mint402-inspect/1 (+https://mint402.xyz)",
        },
      });
    } catch (error) {
      if (errorName(error) === "TimeoutError" || errorName(error) === "AbortError") return timeoutFailure(current);
      return { ok: false, reason: "unreachable", detail: "the source did not answer", url: current.href };
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) {
        return {
          ok: false,
          reason: "bad_response",
          detail: `redirect ${response.status} did not carry a location`,
          url: current.href,
          status: response.status,
        };
      }
      if (hop >= maxRedirects) {
        return {
          ok: false,
          reason: "too_many_redirects",
          detail: `more than ${maxRedirects} redirects`,
          url: current.href,
          status: response.status,
        };
      }

      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return { ok: false, reason: "bad_response", detail: "redirect target is not a URL", url: current.href };
      }
      const nextValid = validateUrl(next.href);
      if (!nextValid.ok) {
        return {
          ok: false,
          reason: nextValid.reason === "private_host" ? "private_target" : (nextValid.reason as InspectFailure),
          detail: `redirect target refused: ${nextValid.detail}`,
          url: current.href,
          status: response.status,
        };
      }
      redirects.push(current.href);
      current = nextValid.url;
      continue;
    }

    if (isEmptyAnswer(response.status)) {
      return {
        ok: true,
        requestedUrl,
        finalUrl: current.href,
        status: response.status,
        contentType: response.headers.get("content-type"),
        title: null,
        bytes: 0,
        rows: null,
        bodyKind: "text",
        redirects,
        surfaces: [],
        inspectedAt: new Date().toISOString(),
      };
    }

    const body = await readCapped(response, maxBytes);
    if (!body.ok) {
      return {
        ok: false,
        reason: "body_too_large",
        detail: `the source body is larger than ${maxBytes} bytes`,
        url: current.href,
        status: response.status,
      };
    }

    const contentType = response.headers.get("content-type");
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(body.bytes);
    const kind = classifyBody(contentType, decoded);
    const text = kind === "binary" ? "" : decoded;
    const title = kind === "html" ? decodeTitle(text) : null;
    const rows = countSnapshotRows(body.bytes, contentType, kind);

    const surfaces =
      response.status < 400
        ? await Promise.all(SURFACE_CANDIDATES.map((candidate) => probeSurface(current.origin, candidate, deps)))
        : [];

    return {
      ok: true,
      requestedUrl,
      finalUrl: current.href,
      status: response.status,
      contentType,
      title,
      bytes: body.bytes.byteLength,
      rows,
      bodyKind: kind,
      ...(deps.captureBody ? { body: body.bytes } : {}),
      redirects,
      surfaces,
      inspectedAt: new Date().toISOString(),
    };
  }
}

/** The production inspector: the platform fetch plus DNS-over-HTTPS. */
export function inspectSourceDefault(
  raw: unknown,
  options: { maxBytes?: number; captureBody?: boolean } = {},
): Promise<InspectOutcome> {
  return inspectSource(raw, {
    fetch,
    resolve: createDohResolver(fetch),
    maxBytes: options.maxBytes,
    captureBody: options.captureBody,
  });
}

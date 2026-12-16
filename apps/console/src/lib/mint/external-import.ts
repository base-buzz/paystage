/**
 * Import a route from an `x402.json` document.
 *
 * The seller pastes the URL of their manifest (or just their domain, in which case we try
 * `<origin>/.well-known/x402.json` and then `<origin>/x402.json`). We fetch it once through the same SSRF guard the
 * inspector uses, read at most 256 KB, and map the route fields into the registration form. Nothing is saved by this
 * step: it prefills the form, and the seller still submits the route deliberately.
 *
 * Different sellers publish slightly different manifest shapes. The parser reads the common spellings (`routes`,
 * `endpoints`, `resources`, `accepts`, `paymentOptions`, `payTo`/`pay_to`, `priceUsd`/`price`, …) and never invents a
 * value that was not in the document.
 */
import { normaliseNetwork } from "@/lib/x402-networks";

import { createDohResolver, resolveTarget, validateUrl, type HostResolver } from "./url-guard";

export const IMPORT_TIMEOUT_MS = 5_000;
export const IMPORT_MAX_BYTES = 256 * 1024;
export const IMPORT_MAX_REDIRECTS = 3;

export interface X402RouteDraft {
  serviceName: string | null;
  endpointUrl: string;
  method: string;
  description: string | null;
  price: string | null;
  payTo: string | null;
  networks: string[];
  tags: string[];
  exampleUrl: string | null;
  parameters: string | null;
  responseFormat: string | null;
  responseExample: string | null;
  rateLimit: string | null;
}

export type ImportFailureReason =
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
  | "bad_response"
  | "invalid_json"
  | "no_routes";

export type ImportOutcome =
  | { ok: true; sourceUrl: string; routes: X402RouteDraft[] }
  | { ok: false; reason: ImportFailureReason; detail: string; url?: string; status?: number };

export interface ImportDeps {
  fetch: typeof fetch;
  resolve: HostResolver;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function stringMeta(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (value === undefined || value === null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

function parseTagsValue(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  const tags: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const tag = entry.trim().replace(/^#/, "");
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags.slice(0, 20);
}

function atomicToUsd(raw: unknown): string | null {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isSafeInteger(n)) return null;
  const whole = Math.floor(n / 1_000_000);
  const fraction = String(n % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""}`;
}

function usdPrice(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  return /^\d+(?:\.\d{1,6})?$/.test(text) ? text : null;
}

const PRICE_USD_KEYS = ["priceUsd", "price_usd", "price"];
const PRICE_ATOMIC_KEYS = ["amountAtomic", "amount_atomic", "maxAmountRequired", "amount"];

function readPrice(route: Record<string, unknown>, option: Record<string, unknown> | null): string | null {
  for (const key of PRICE_USD_KEYS) {
    if (route[key] !== undefined) {
      const parsed = usdPrice(route[key]);
      if (parsed) return parsed;
    }
  }
  for (const key of PRICE_ATOMIC_KEYS) {
    if (route[key] !== undefined) {
      const parsed = atomicToUsd(route[key]);
      if (parsed) return parsed;
    }
  }
  if (option) {
    for (const key of PRICE_USD_KEYS) {
      if (option[key] !== undefined) {
        const parsed = usdPrice(option[key]);
        if (parsed) return parsed;
      }
    }
    for (const key of PRICE_ATOMIC_KEYS) {
      if (option[key] !== undefined) {
        const parsed = atomicToUsd(option[key]);
        if (parsed) return parsed;
      }
    }
  }
  return null;
}

function readPayTo(route: Record<string, unknown>, option: Record<string, unknown> | null): string | null {
  return firstString(route, ["payTo", "pay_to", "payoutAddress", "payout_address"]) ??
    (option ? firstString(option, ["payTo", "pay_to", "payoutAddress", "payout_address"]) : null);
}

function readNetworks(route: Record<string, unknown>, options: Record<string, unknown>[]): string[] {
  const candidates: unknown[] = [];
  if (Array.isArray(route.networks)) candidates.push(...route.networks);
  if (typeof route.network === "string") candidates.push(route.network);
  for (const option of options) {
    if (typeof option.network === "string") candidates.push(option.network);
    if (Array.isArray(option.networks)) candidates.push(...option.networks);
  }
  const out: string[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const value = normaliseNetwork(candidate);
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

/** Resolve a path/relative reference without letting `URL` hex-encode `{param}` placeholders. */
function resolveEndpointUrl(ref: string, base: string | null): string | null {
  const text = ref.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (!base) return null;
  try {
    const baseUrl = new URL(base);
    if (text.startsWith("/")) return `${baseUrl.origin}${text}`;
    const resolved = new URL(text, baseUrl).href;
    return resolved.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
  } catch {
    return null;
  }
}

function manifestBase(doc: Record<string, unknown>, sourceUrl: string): string | null {
  const base = firstString(doc, ["baseUrl", "base_url", "origin", "serviceUrl", "service_url", "website", "url"]);
  if (base) {
    try {
      const url = new URL(base);
      // A manifest's `url` may itself be an endpoint; use its origin as the base for relative paths.
      return url.origin;
    } catch {
      // fall through to the document's own origin
    }
  }
  try {
    return new URL(sourceUrl).origin;
  } catch {
    return null;
  }
}

function readOptionArray(route: Record<string, unknown>): Record<string, unknown>[] {
  const raw = route.accepts ?? route.paymentOptions ?? route.payment_options ?? route.payments ?? route.payOptions;
  if (!Array.isArray(raw)) return [];
  return raw.map(asObject).filter((entry): entry is Record<string, unknown> => entry !== null);
}

/**
 * Parse a manifest document into route drafts. Pure: no fetch and no storage, so the shape rules are tested offline.
 */
export function parseX402Json(
  document: unknown,
  sourceUrl: string,
): { ok: true; routes: X402RouteDraft[] } | { ok: false; error: string } {
  const topArray = Array.isArray(document) ? document : null;
  const doc = asObject(document) ?? {};
  const base = manifestBase(doc, sourceUrl);
  const name =
    firstString(doc, ["serviceName", "service_name", "name", "title"]) ??
    (asObject(doc.service) ? firstString(asObject(doc.service)!, ["name", "title"]) : null);
  const description = firstString(doc, ["description", "summary", "about"]);
  const manifestTags = parseTagsValue(doc.tags ?? doc.labels ?? doc.keywords);
  const manifestPayTo = firstString(doc, ["payTo", "pay_to", "payoutAddress", "payout_address"]);
  const manifestNetworks = readNetworks(doc, []);

  let rawRoutes: unknown[] | null = topArray;
  if (!rawRoutes) {
    for (const key of ["routes", "endpoints", "resources", "items", "services", "apis"]) {
      if (Array.isArray(doc[key])) {
        rawRoutes = doc[key] as unknown[];
        break;
      }
    }
  }
  if (!rawRoutes && doc.paths && asObject(doc.paths)) {
    rawRoutes = Object.entries(doc.paths as Record<string, unknown>).map(([path, value]) => {
      const entry = asObject(value) ?? {};
      return { path, ...entry };
    });
  }
  if (
    !rawRoutes &&
    (doc.endpoint || doc.resource || doc.accepts || doc.paymentOptions || doc.payment_options || doc.price || doc.amount)
  ) {
    rawRoutes = [doc];
  }
  if (!rawRoutes || rawRoutes.length === 0) return { ok: false, error: "the document contains no routes or endpoints" };

  const drafts: X402RouteDraft[] = [];
  for (const raw of rawRoutes) {
    const route = typeof raw === "string" ? { url: raw } : asObject(raw);
    if (!route) continue;

    const explicitUrl = firstString(route, [
      "endpointUrl",
      "endpoint_url",
      "url",
      "endpoint",
      "resource",
      "fullUrl",
      "full_url",
      "href",
    ]);
    const path = firstString(route, ["path", "route", "endpointPath", "endpoint_path"]);
    const routeBase = firstString(route, ["baseUrl", "base_url"]) ?? base;
    let endpointUrl: string | null = null;
    if (explicitUrl) endpointUrl = resolveEndpointUrl(explicitUrl, routeBase);
    if (!endpointUrl && path) endpointUrl = resolveEndpointUrl(path, routeBase);
    if (!endpointUrl) continue;

    const options = readOptionArray(route);
    const firstOption = options[0] ?? null;
    const methodRaw = firstString(route, ["method", "httpMethod", "http_method"])?.toUpperCase() ?? "GET";
    const method = ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(methodRaw) ? methodRaw : "GET";

    const routeNetworks = readNetworks(route, options);
    const networks = routeNetworks.length > 0 ? routeNetworks : manifestNetworks;

    const draft: X402RouteDraft = {
      serviceName: firstString(route, ["serviceName", "service_name"]) ?? name,
      endpointUrl,
      method,
      description: firstString(route, ["description", "summary"]) ?? description,
      price: readPrice(route, firstOption),
      payTo: readPayTo(route, firstOption) ?? manifestPayTo,
      networks,
      tags: parseTagsValue(route.tags ?? route.labels).length > 0 ? parseTagsValue(route.tags ?? route.labels) : manifestTags,
      exampleUrl:
        resolveEndpointUrl(
          firstString(route, [
            "exampleUrl",
            "example_url",
            "exampleRequestUrl",
            "example_request_url",
            "exampleRequest",
            "example_request",
            "example",
            "callUrl",
            "call_url",
          ]) ?? "",
          routeBase,
        ) ?? endpointUrl,
      parameters: stringMeta(route.parameters ?? route.params ?? route.inputs ?? route.arguments),
      responseFormat: stringMeta(route.responseFormat ?? route.response_format ?? route.contentType ?? route.mimeType),
      responseExample: stringMeta(
        route.responseExample ?? route.response_example ?? route.exampleResponse ?? route.example_response,
      ),
      rateLimit: stringMeta(route.rateLimit ?? route.rate_limit ?? route.rate),
    };
    drafts.push(draft);
  }

  if (drafts.length === 0) return { ok: false, error: "the document's routes did not name a callable URL" };
  return { ok: true, routes: drafts };
}

/** Candidate URLs for the pasted input: a path is used as given; a bare domain tries the two common manifest paths. */
export function x402JsonCandidates(raw: unknown):
  | { ok: true; urls: string[] }
  | { ok: false; reason: ImportFailureReason; detail: string } {
  if (typeof raw !== "string") return { ok: false, reason: "not_a_string", detail: "url must be a string" };
  const text = raw.trim();
  if (!text) return { ok: false, reason: "empty", detail: "url is required" };
  if (text.length > 2048) return { ok: false, reason: "too_long", detail: "url is longer than 2,048 characters" };

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  const withScheme = hasScheme ? text : `https://${text}`;
  const validated = validateUrl(withScheme);
  if (!validated.ok) {
    const reason = (validated.reason === "private_host" ? "private_host" : validated.reason) as ImportFailureReason;
    return { ok: false, reason, detail: validated.detail };
  }

  const url = validated.url;
  const explicitPath = hasScheme
    ? url.pathname !== "/" && url.pathname !== ""
    : text.includes("/");
  if (explicitPath) return { ok: true, urls: [url.href] };
  return {
    ok: true,
    urls: [`${url.origin}/.well-known/x402.json`, `${url.origin}/x402.json`],
  };
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

async function readCappedBytes(
  response: Response,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false };
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    return buffer.byteLength > maxBytes ? { ok: false } : { ok: true, bytes: buffer };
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
        return { ok: false };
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

async function fetchDocument(urlText: string, deps: ImportDeps): Promise<
  | { ok: true; sourceUrl: string; document: unknown }
  | { ok: false; reason: ImportFailureReason; detail: string; url?: string; status?: number }
> {
  const timeoutMs = deps.timeoutMs ?? IMPORT_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? IMPORT_MAX_BYTES;
  const maxRedirects = deps.maxRedirects ?? IMPORT_MAX_REDIRECTS;
  let currentValidated = validateUrl(urlText);
  if (!currentValidated.ok) {
    return { ok: false, reason: currentValidated.reason as ImportFailureReason, detail: currentValidated.detail };
  }
  let current = currentValidated.url;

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
          accept: "application/json, text/plain;q=0.9, */*;q=0.8",
          "user-agent": "mint402-import/1 (+https://mint402.xyz)",
        },
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        return { ok: false, reason: "timeout", detail: "the x402.json document did not answer within 5 seconds", url: current.href };
      }
      return { ok: false, reason: "unreachable", detail: "the x402.json document did not answer", url: current.href };
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) {
        return { ok: false, reason: "bad_response", detail: `redirect ${response.status} carried no location`, url: current.href, status: response.status };
      }
      if (hop >= maxRedirects) {
        return { ok: false, reason: "too_many_redirects", detail: `more than ${maxRedirects} redirects`, url: current.href, status: response.status };
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return { ok: false, reason: "bad_response", detail: "redirect target is not a URL", url: current.href };
      }
      currentValidated = validateUrl(next.href);
      if (!currentValidated.ok) {
        return {
          ok: false,
          reason: (currentValidated.reason === "private_host" ? "private_host" : currentValidated.reason) as ImportFailureReason,
          detail: `redirect target refused: ${currentValidated.detail}`,
          url: current.href,
          status: response.status,
        };
      }
      current = currentValidated.url;
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      await response.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        reason: "bad_response",
        detail: `the x402.json URL answered ${response.status}`,
        url: current.href,
        status: response.status,
      };
    }

    const bytes = await readCappedBytes(response, maxBytes);
    if (!bytes.ok) {
      return { ok: false, reason: "body_too_large", detail: `the x402.json document is larger than ${maxBytes} bytes`, url: current.href, status: response.status };
    }
    let document: unknown;
    try {
      document = JSON.parse(new TextDecoder("utf-8", { fatal: false }).decode(bytes.bytes));
    } catch {
      return { ok: false, reason: "invalid_json", detail: "the x402.json URL did not answer JSON", url: current.href, status: response.status };
    }
    return { ok: true, sourceUrl: current.href, document };
  }
}

/** Fetch, parse and return the routes a pasted `x402.json` (or domain) advertises. */
export async function importX402Json(raw: unknown, deps: ImportDeps): Promise<ImportOutcome> {
  const candidates = x402JsonCandidates(raw);
  if (!candidates.ok) return { ok: false, reason: candidates.reason, detail: candidates.detail };

  let lastFailure: Extract<ImportOutcome, { ok: false }> | null = null;
  for (const candidate of candidates.urls) {
    const fetched = await fetchDocument(candidate, deps);
    if (!fetched.ok) {
      lastFailure = fetched;
      continue;
    }
    const parsed = parseX402Json(fetched.document, fetched.sourceUrl);
    if (!parsed.ok) {
      lastFailure = {
        ok: false,
        reason: "no_routes",
        detail: parsed.error,
        url: fetched.sourceUrl,
      };
      continue;
    }
    return { ok: true, sourceUrl: fetched.sourceUrl, routes: parsed.routes };
  }
  return lastFailure ?? { ok: false, reason: "unreachable", detail: "the x402.json document could not be read" };
}

/** Production importer: platform fetch plus DNS-over-HTTPS. */
export function importX402JsonDefault(raw: unknown): Promise<ImportOutcome> {
  return importX402Json(raw, { fetch, resolve: createDohResolver(fetch) });
}

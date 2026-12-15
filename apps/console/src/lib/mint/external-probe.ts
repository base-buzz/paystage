/**
 * Probe one registered external endpoint.
 *
 * One GET (or the route's method) through the same SSRF guard the inspector uses: public addresses only, redirects
 * followed at most three times through the guard, a five-second timeout and a small body cap. The probe reads the
 * x402 challenge the seller's server actually returns and records whether its `accepts[]` names the seller's
 * registered payTo. It does not call the endpoint again later and it does not proxy any answer.
 *
 * A probe is a dated observation, not verification: the result says what the server answered on that day.
 */
import { parseChallenge } from "./challenge";
import { createDohResolver, resolveTarget, validateUrl, type HostResolver } from "./url-guard";

export const PROBE_TIMEOUT_MS = 5_000;
export const PROBE_MAX_BYTES = 32 * 1024;
export const PROBE_MAX_REDIRECTS = 3;

export interface ProbeDeps {
  fetch: typeof fetch;
  resolve: HostResolver;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export interface ExternalProbeResult {
  /** True only when the seller's server actually answered an HTTP response. */
  probed: boolean;
  status: number | null;
  challenged: boolean;
  at: string;
  /** The payTo named by the challenge (the matching accept when there is one, otherwise the first). */
  payTo: string | null;
  network: string | null;
  amountAtomic: string | null;
  matchedPayTo: boolean;
  detail: string | null;
  finalUrl: string | null;
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "";
}

async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    return new TextDecoder("utf-8", { fatal: false }).decode(buffer.slice(0, maxBytes));
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      const slice = value.byteLength > remaining ? value.slice(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (slice.byteLength < value.byteLength) {
        await reader.cancel().catch(() => undefined);
        break;
      }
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
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

function failed(at: string, detail: string): ExternalProbeResult {
  return {
    probed: false,
    status: null,
    challenged: false,
    at,
    payTo: null,
    network: null,
    amountAtomic: null,
    matchedPayTo: false,
    detail,
    finalUrl: null,
  };
}

export async function probeExternalEndpoint(
  target: { url: string; method?: string; payTo: string },
  deps: ProbeDeps,
): Promise<ExternalProbeResult> {
  const at = new Date().toISOString();
  const timeoutMs = deps.timeoutMs ?? PROBE_TIMEOUT_MS;
  const maxBytes = deps.maxBytes ?? PROBE_MAX_BYTES;
  const maxRedirects = deps.maxRedirects ?? PROBE_MAX_REDIRECTS;

  const validated = validateUrl(target.url);
  if (!validated.ok) return failed(at, `${validated.detail}`);

  let current = validated.url;
  let method = (target.method ?? "GET").toUpperCase();

  for (let hop = 0; ; hop += 1) {
    const resolved = await resolveTarget(current, deps.resolve);
    if (!resolved.ok) {
      return failed(at, resolved.reason === "private_address" ? `refused: ${resolved.detail}` : resolved.detail);
    }

    let response: Response;
    try {
      response = await deps.fetch(current, {
        method,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: "application/json, */*;q=0.8",
          "user-agent": "mint402-probe/1 (+https://mint402.xyz)",
        },
      });
    } catch (error) {
      const name = errorName(error);
      if (name === "TimeoutError" || name === "AbortError") {
        return failed(at, `the endpoint did not answer within ${Math.round(timeoutMs / 1000)} seconds`);
      }
      return failed(at, "the endpoint did not answer");
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) return failed(at, `redirect ${response.status} carried no location`);
      if (hop >= maxRedirects) return failed(at, `more than ${maxRedirects} redirects`);
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return failed(at, "redirect target is not a URL");
      }
      const nextValidated = validateUrl(next.href);
      if (!nextValidated.ok) return failed(at, `redirect target refused: ${nextValidated.detail}`);
      current = nextValidated.url;
      if (response.status === 301 || response.status === 302 || response.status === 303) method = "GET";
      continue;
    }

    const bodyText = response.status === 402 ? await readCappedText(response, maxBytes) : "";
    if (response.status !== 402) {
      await response.body?.cancel().catch(() => undefined);
      return {
        probed: true,
        status: response.status,
        challenged: false,
        at,
        payTo: null,
        network: null,
        amountAtomic: null,
        matchedPayTo: false,
        detail: `answered ${response.status}, not 402`,
        finalUrl: current.href,
      };
    }

    const facts = parseChallenge(response.status, response.headers, bodyText, at);
    const match = facts.accepts.find(
      (accept) => typeof accept.payTo === "string" && accept.payTo.toLowerCase() === target.payTo.toLowerCase(),
    );
    const selected = match ?? facts.accepts[0] ?? null;
    const payTo = selected?.payTo ?? facts.payTo;
    const network = selected?.network ?? facts.network;
    const amountAtomic = selected?.amountAtomic ?? facts.amountAtomic;
    return {
      probed: true,
      status: response.status,
      challenged: facts.challenged,
      at,
      payTo,
      network,
      amountAtomic,
      matchedPayTo: Boolean(match),
      detail: facts.challenged ? null : (facts.detail ?? "answered 402 without a readable payment challenge"),
      finalUrl: current.href,
    };
  }
}

/** Production probe: platform fetch plus DNS-over-HTTPS. */
export function probeExternalEndpointDefault(target: { url: string; method?: string; payTo: string }): Promise<ExternalProbeResult> {
  return probeExternalEndpoint(target, { fetch, resolve: createDohResolver(fetch) });
}

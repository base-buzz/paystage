/**
 * The free self-assay behind `POST /v1/intel402/assay` (#1308).
 *
 * A seller — or anyone about to pay a seller — can ask what their own endpoint (or a chosen host or URL)
 * answers right now, without paying for the dated certificate. This module is the read-only half: it sends
 * **one unpaid request** to the target, reads the response, and reports what the probe saw.
 *
 * It is deliberately **not** a certificate:
 *  - no payment is ever signed or sent to the target;
 *  - nothing is looked up in the seller snapshot, so the answer is a live observation, not the dated record;
 *  - the response carries no `price_paid` and no `receipt`.
 *
 * The paid certificate (`/v1/intel402/seller`, $0.02) is unchanged. The probe only observes the endpoint's
 * own answer — whether it returns 402, which x402 dialect it speaks, and the price band it advertises.
 */

/** How long one outbound probe may take, in milliseconds. Stated on the site and in the response notes. */
export const INTEL402_ASSAY_TIMEOUT_MS = 5_000;
/** Largest response body read from the target; enough for a JSON 402 body, bounded so a huge body cannot exhaust the Worker. */
export const INTEL402_ASSAY_MAX_BODY_BYTES = 65_536;
/** The outbound probe never follows redirects: a redirect is an answer about this URL, not permission to chase another host. */
const ASSAY_METHODS = new Set(["GET", "POST"]);

export interface AssayTarget {
  url: string;
  host: string;
  method: "GET" | "POST";
}

export type AssayTargetError = { error: "invalid_query" | "invalid_target"; field: string; detail: string };

function isIpv4Literal(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Refuse loopback, link-local, private and metadata addresses before any request leaves the Worker.
 *
 * The assay is an outbound fetch driven by caller input, so without this guard it would be a server-side
 * request forgery primitive against private networks. Hostnames are checked lexically here; a public DNS
 * name that resolves to a private address is still possible in a Worker without a resolver, so the
 * documented limit is stated rather than hidden.
 */
export function isBlockedAssayHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return true;
  if (host.includes(":")) {
    if (host === "::1" || host === "::" || host === "0:0:0:0:0:0:0:1") return true;
    if (host.startsWith("::ffff:")) return true;
    if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe8") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")) {
      return true;
    }
  }
  if (isIpv4Literal(host)) {
    const parts = host.split(".").map((part) => Number(part));
    if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }
  // A single-label host has no public suffix and is most likely internal; the `host` input already requires a dotted name.
  if (!host.includes(".") && !host.includes(":")) return true;
  return false;
}

/**
 * Turn the caller's input into one probe target. A host defaults to its HTTPS root; a URL keeps its path and
 * query exactly as supplied. Only http and https are accepted, and no credentials are allowed in the URL.
 */
export function resolveAssayTarget(input: { url?: string; host?: string; method?: string }):
  | { ok: true; target: AssayTarget }
  | { ok: false; problem: AssayTargetError } {
  const rawUrl = input.url?.trim();
  const rawHost = input.host?.trim();
  if (!rawUrl && !rawHost) {
    return {
      ok: false,
      problem: {
        error: "invalid_query",
        field: "url",
        detail: "Pass ?url=<absolute URL> or ?host=<DNS name> to probe one endpoint.",
      },
    };
  }

  let candidate: URL;
  try {
    if (rawUrl) {
      candidate = new URL(rawUrl.includes("://") ? rawUrl : `https://${rawUrl.replace(/^\/+/, "")}`);
    } else {
      const host = (rawHost ?? "").toLowerCase();
      const stripped = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split("/")[0]?.split(":")[0] ?? "";
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(stripped)) {
        return {
          ok: false,
          problem: {
            error: "invalid_query",
            field: "host",
            detail: "`host` must be a DNS name, with or without a scheme.",
          },
        };
      }
      candidate = new URL(`https://${stripped}/`);
    }
  } catch {
    return {
      ok: false,
      problem: {
        error: "invalid_query",
        field: rawUrl ? "url" : "host",
        detail: "`url` must be an absolute http(s) URL, e.g. https://api.example.com/fetch.",
      },
    };
  }

  if (candidate.protocol !== "http:" && candidate.protocol !== "https:") {
    return {
      ok: false,
      problem: {
        error: "invalid_query",
        field: "url",
        detail: "Only http and https URLs can be probed.",
      },
    };
  }
  if (candidate.username || candidate.password) {
    return {
      ok: false,
      problem: {
        error: "invalid_query",
        field: "url",
        detail: "A probe URL must not carry credentials.",
      },
    };
  }
  if (isBlockedAssayHost(candidate.hostname)) {
    return {
      ok: false,
      problem: {
        error: "invalid_target",
        field: rawUrl ? "url" : "host",
        detail: "Loopback, private-network and metadata hosts are not probed.",
      },
    };
  }

  const requestedMethod = (input.method ?? "POST").trim().toUpperCase();
  if (!ASSAY_METHODS.has(requestedMethod)) {
    return {
      ok: false,
      problem: {
        error: "invalid_query",
        field: "method",
        detail: "`method` must be GET or POST; the assay sends one unpaid request.",
      },
    };
  }

  return {
    ok: true,
    target: {
      url: candidate.toString(),
      host: candidate.hostname.toLowerCase(),
      method: requestedMethod as "GET" | "POST",
    },
  };
}

function decodeChallengeText(text: string): Record<string, unknown> | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** `PAYMENT-REQUIRED` is base64 JSON in x402 v2; a proxy may hand it over as raw JSON or base64url. */
function decodeChallengeHeader(value: string | null): Record<string, unknown> | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const direct = decodeChallengeText(value);
  if (direct !== null) return direct;
  try {
    const text = Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return decodeChallengeText(text);
  } catch {
    return null;
  }
}

function amountFieldOf(entry: Record<string, unknown>): "maxAmountRequired" | "amount" | null {
  if (Object.prototype.hasOwnProperty.call(entry, "maxAmountRequired")) return "maxAmountRequired";
  if (Object.prototype.hasOwnProperty.call(entry, "amount")) return "amount";
  return null;
}

/** Which protocol version wrote this payload: explicit `x402Version` wins, field names are the fallback. */
function challengeVersionOf(payload: Record<string, unknown> | null): 1 | 2 | null {
  if (!payload) return null;
  const explicit = Number(payload.x402Version);
  if (explicit === 1 || explicit === 2) return explicit;
  const accepts = Array.isArray(payload.accepts) ? payload.accepts : [];
  const first = accepts[0];
  if (first && typeof first === "object" && !Array.isArray(first)) {
    const entry = first as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(entry, "maxAmountRequired")) return 1;
    if (Object.prototype.hasOwnProperty.call(entry, "amount")) return 2;
  }
  if (Object.prototype.hasOwnProperty.call(payload, "maxAmountRequired")) return 1;
  if (Object.prototype.hasOwnProperty.call(payload, "amount")) return 2;
  return null;
}

interface ParsedAccept {
  scheme?: string;
  network?: string;
  asset?: string;
  payTo?: string;
  amount_atomic?: string;
}

function acceptsOf(payload: Record<string, unknown> | null): ParsedAccept[] {
  if (!payload) return [];
  const accepts = Array.isArray(payload.accepts) ? payload.accepts : [];
  const entries = accepts.filter((entry): entry is Record<string, unknown> =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
  const topLevelField = amountFieldOf(payload);
  if (entries.length === 0 && topLevelField !== null) entries.push(payload);
  return entries.map((entry) => {
    const field = amountFieldOf(entry);
    const amount = field === null ? undefined : entry[field];
    const out: ParsedAccept = {};
    if (typeof entry.scheme === "string") out.scheme = entry.scheme;
    if (typeof entry.network === "string") out.network = entry.network;
    if (typeof entry.asset === "string") out.asset = entry.asset;
    if (typeof entry.payTo === "string") out.payTo = entry.payTo;
    if (amount !== undefined && amount !== null) out.amount_atomic = String(amount);
    return out;
  });
}

interface ParsedChallenge {
  version: 1 | 2 | null;
  source: "header" | "body" | null;
  accepts: ParsedAccept[];
}

function parseChallenge(headers: Headers, body: string): ParsedChallenge {
  const headerRaw = headers.get("payment-required") ?? headers.get("x-payment-required");
  const fromHeader = decodeChallengeHeader(headerRaw);
  const fromBody = decodeChallengeText(body);
  const headerAccepts = acceptsOf(fromHeader);
  const bodyAccepts = acceptsOf(fromBody);
  if (fromHeader !== null && headerAccepts.length > 0) {
    return { version: challengeVersionOf(fromHeader), source: "header", accepts: headerAccepts };
  }
  if (fromBody !== null && bodyAccepts.length > 0) {
    return { version: challengeVersionOf(fromBody), source: "body", accepts: bodyAccepts };
  }
  const payload = fromHeader ?? fromBody;
  return {
    version: challengeVersionOf(payload),
    source: fromHeader !== null ? "header" : fromBody !== null ? "body" : null,
    accepts: [],
  };
}

function atomicToUsd(amount: string): number | null {
  const trimmed = amount.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  try {
    const atomic = BigInt(trimmed);
    const whole = atomic / 1_000_000n;
    const fraction = atomic % 1_000_000n;
    if (whole > 1_000_000_000n) return null;
    return Number(whole) + Number(fraction) / 1_000_000;
  } catch {
    return null;
  }
}

interface PriceBand {
  min_atomic: string;
  max_atomic: string;
  min_usd?: number;
  max_usd?: number;
}

function priceBandOf(accepts: ParsedAccept[]): PriceBand | null {
  const amounts: Array<{ text: string; value: bigint; usd: number | null }> = [];
  for (const accept of accepts) {
    if (typeof accept.amount_atomic !== "string" || !/^\d+$/.test(accept.amount_atomic.trim())) continue;
    const text = accept.amount_atomic.trim();
    amounts.push({ text, value: BigInt(text), usd: atomicToUsd(text) });
  }
  if (amounts.length === 0) return null;
  amounts.sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  const min = amounts[0]!;
  const max = amounts[amounts.length - 1]!;
  const band: PriceBand = { min_atomic: min.text, max_atomic: max.text };
  if (min.usd !== null) band.min_usd = min.usd;
  if (max.usd !== null) band.max_usd = max.usd;
  return band;
}

/** Read at most `limit` bytes of a response body, so a huge upstream body cannot exhaust memory. */
async function readLimitedBody(response: Response, limit: number): Promise<string> {
  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    const text = await response.text();
    return text.length > limit ? text.slice(0, limit) : text;
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = limit - total;
      const slice = value.length > remaining ? value.subarray(0, remaining) : value;
      total += slice.length;
      out += decoder.decode(slice, { stream: total < limit });
      if (value.length > remaining) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* a body that cannot be cancelled is already bounded by the read limit */
    }
  }
  return out;
}

export interface AssayDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

export interface AssayObservation {
  target: { url: string; host: string; method: "GET" | "POST" };
  answer: Record<string, unknown>;
  notes: string[];
}

const ASSAY_USER_AGENT = "paystage-intel402-assay/1.0 (+https://intel402.xyz/assay)";

/**
 * Send exactly one unpaid request to the target and describe what came back.
 *
 * This is read-only in the sense that matters to a seller: no payment header is attached, no body the
 * endpoint would bill for is sent beyond an empty JSON object, and no redirects are followed. A response
 * that cannot be read is reported as unreachable/timeout, never guessed into a challenge.
 */
export async function runAssay(target: AssayTarget, deps: AssayDeps = {}): Promise<AssayObservation> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? INTEL402_ASSAY_TIMEOUT_MS;
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const notes: string[] = [
    "free read-only probe against the live endpoint; no payment was sent and no certificate was issued",
    "the dated seller certificate is a separate paid call: POST /v1/intel402/seller at $0.02",
    `one ${target.method} request, no retries; timeout ${timeoutMs} ms; redirects are not followed`,
  ];

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      const error = new Error(`no answer within ${timeoutMs} ms`);
      error.name = "TimeoutError";
      reject(error);
    }, timeoutMs);
  });

  try {
    const init: RequestInit = {
      method: target.method,
      headers: {
        accept: "application/json, */*",
        "user-agent": ASSAY_USER_AGENT,
        ...(target.method === "POST" ? { "content-type": "application/json" } : {}),
      },
      ...(target.method === "POST" ? { body: "{}" } : {}),
      redirect: "manual",
      signal: controller.signal,
    };
    const response = await Promise.race([fetchImpl(target.url, init), timeout]);
    const bodyText = await Promise.race([readLimitedBody(response, INTEL402_ASSAY_MAX_BODY_BYTES), timeout]);
    const elapsedMs = Math.max(0, now() - startedAt);
    const challenge = parseChallenge(response.headers, bodyText);
    const band = priceBandOf(challenge.accepts);
    const answers402 = response.status === 402;
    const liveness = answers402 ? "answers_402" : "answered_without_402";
    const dialect = challenge.version === 2 ? "v2" : challenge.version === 1 ? "v1" : "none";

    const answer: Record<string, unknown> = {
      live: answers402,
      liveness,
      answers_402: answers402,
      status: response.status,
      elapsed_ms: elapsedMs,
      dialect,
      ...(challenge.version !== null ? { x402_version: challenge.version } : {}),
      ...(challenge.source !== null ? { challenge_source: challenge.source } : {}),
      ...(challenge.accepts.length > 0 ? { accepts: challenge.accepts } : {}),
      ...(band !== null ? { price_band: band } : {}),
    };

    if (answers402 && challenge.accepts.length === 0) {
      notes.push("the endpoint answered 402 but no x402 challenge could be decoded from PAYMENT-REQUIRED or the body");
    } else if (answers402 && challenge.version === 1) {
      notes.push("the endpoint answered x402 v1, not v2");
    } else if (answers402 && challenge.version === 2) {
      notes.push("the endpoint answered an x402 v2 challenge");
    } else if (!answers402) {
      notes.push(`the endpoint answered HTTP ${response.status}, not 402; this is not an x402 challenge`);
    }
    if (band !== null) {
      notes.push("atomic amounts are quoted as advertised; USD fields assume 6-decimal USDC and are arithmetic, not a settlement");
    }
    if (band === null && answers402) {
      notes.push("no advertised price could be read from the challenge");
    }
    notes.push("a 402 means the endpoint answered a payment challenge; it is not a promise that its output is correct or safe");

    return { target, answer, notes };
  } catch (error) {
    const elapsedMs = Math.max(0, now() - startedAt);
    const name = error instanceof Error ? error.name : "";
    const timedOut = name === "TimeoutError" || name === "AbortError";
    const liveness = timedOut ? "timeout" : "unreachable";
    notes.push(
      timedOut
        ? `no HTTP response within ${timeoutMs} ms; liveness is unknown`
        : "no HTTP response was received; liveness is unknown",
    );
    notes.push("a 402 means the endpoint answered a payment challenge; it is not a promise that its output is correct or safe");
    return {
      target,
      answer: {
        live: false,
        liveness,
        answers_402: false,
        elapsed_ms: elapsedMs,
        dialect: "none",
      },
      notes,
    };
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

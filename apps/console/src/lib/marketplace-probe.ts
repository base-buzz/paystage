/**
 * The live half of the marketplace listing gate (#1172).
 *
 * One submission causes two reads:
 *
 *   1. the submitted resource is fetched once and its 402 challenge parsed; the listing passes only
 *      when there is a readable 402 with a positive price, a network and a `payTo` that resolves to
 *      a seller address (`resolvePayee`);
 *   2. on a pass, the origin's three discovery files (`/openapi.json`, `/.well-known/x402`,
 *      `/llms.txt`) are probed so the directory can show them per listing.
 *
 * Conservative like `board-probe.ts`: redirects are not followed, the timeout is short, and a body
 * that is not JSON is not mined as a challenge. No payment is made or held here.
 */
import {
  MARKETPLACE_FILES,
  custodyFor,
  ensureDiscoveryFiles,
  gateChallenge,
  parseChallenge,
  readDiscoveryFindings,
  type MarketDiscoveryFile,
  type MarketListing,
} from "./marketplace";

export type MarketProbeOutcome = "challenged" | "no-challenge" | "unreachable";

export interface MarketProbeGate {
  ok: boolean;
  reason: string | null;
  payee: string | null;
}

export interface MarketProbeResult {
  url: string;
  host: string;
  origin: string;
  outcome: MarketProbeOutcome;
  probedAt: string;
  status: number | null;
  payTo: string | null;
  network: string | null;
  priceUsdc: string | null;
  detail: string | null;
  challengeBytes: number | null;
  gate: MarketProbeGate;
  discovery: MarketDiscoveryFile[];
  listing: MarketListing | null;
}

const TIMEOUT_MS = 10_000;
const PROBE_HEADERS = {
  accept: "application/json, text/plain, */*",
  "user-agent": "402board-probe/1 (+https://402board.com/method)",
} as const;

type FetchLike = typeof fetch;

function looksLikeHtml(text: string): boolean {
  return /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(text);
}

/**
 * Read the three discovery files from one origin. A missing or unreadable file is recorded as
 * `published: false` with its status — never dropped and never guessed.
 */
export async function probeDiscoveryFiles(
  origin: string,
  fetchImpl: FetchLike = fetch,
): Promise<MarketDiscoveryFile[]> {
  const results = await Promise.all(
    MARKETPLACE_FILES.map(async (spec): Promise<MarketDiscoveryFile> => {
      const url = `${origin}${spec.path}`;
      const base: MarketDiscoveryFile = {
        id: spec.id,
        label: spec.label,
        path: spec.path,
        url,
        status: null,
        published: false,
        statesPrice: false,
        statesPayee: null,
        bytes: null,
        contentType: null,
      };
      try {
        const res = await fetchImpl(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: PROBE_HEADERS,
          cache: "no-store",
        });
        const text = await res.text().catch(() => "");
        const contentType = res.headers.get("content-type");
        const bytes = new TextEncoder().encode(text).length;
        let published = false;
        if (res.status === 200) {
          if (spec.id === "llms") {
            published = text.trim() !== "" && !looksLikeHtml(text);
          } else {
            try {
              const parsed = JSON.parse(text) as unknown;
              published = parsed !== null && typeof parsed === "object";
            } catch {
              published = false;
            }
          }
        }
        const findings = published ? readDiscoveryFindings(text, contentType) : { statesPrice: false, statesPayee: null };
        return {
          ...base,
          status: res.status,
          published,
          statesPrice: findings.statesPrice,
          statesPayee: findings.statesPayee,
          bytes,
          contentType,
        };
      } catch {
        return base;
      }
    }),
  );
  return results;
}

/** Fetch the resource once and produce the gate verdict, the legacy probe fields and (on a pass) the listing. */
export async function inspectMarketSeller(url: string, fetchImpl: FetchLike = fetch): Promise<MarketProbeResult> {
  const parsedUrl = new URL(url);
  const host = parsedUrl.hostname.toLowerCase();
  const origin = parsedUrl.origin;
  const probedAt = new Date().toISOString();
  const base = {
    url,
    host,
    origin,
    probedAt,
  };

  let res: Response;
  try {
    res = await fetchImpl(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: PROBE_HEADERS,
      cache: "no-store",
    });
  } catch {
    const reason = "the URL did not answer within 10 seconds — there is no live 402 to list";
    return {
      ...base,
      outcome: "unreachable",
      status: null,
      payTo: null,
      network: null,
      priceUsdc: null,
      detail: "no answer within 10 seconds",
      challengeBytes: null,
      gate: { ok: false, reason, payee: null },
      discovery: [],
      listing: null,
    };
  }

  const body = await res.text().catch(() => "");
  const header = res.headers.get("payment-required") ?? res.headers.get("x-payment-required");
  const parsed = parseChallenge(res.status, header, body);
  const gate = gateChallenge(parsed, res.status);

  const outcome: MarketProbeOutcome = parsed.challenged ? "challenged" : "no-challenge";
  const first = parsed.first;
  const payTo = first?.payTo ?? null;
  const network = first?.network ?? null;
  const priceUsdc = first?.priceUsdc ?? null;

  if (!gate.ok || !gate.candidate) {
    return {
      ...base,
      outcome,
      status: res.status,
      payTo,
      network,
      priceUsdc,
      detail: gate.reason ?? "the listing gate refused this resource",
      challengeBytes: parsed.challengeBytes || null,
      gate: { ok: false, reason: gate.reason ?? "the listing gate refused this resource", payee: null },
      discovery: [],
      listing: null,
    };
  }

  const chosen = gate.candidate;
  const payee = chosen.payee.address;
  if (!payee || !chosen.priceAtomic || !chosen.priceUsdc || !chosen.network) {
    const reason = "the 402 challenge passed no usable payee, price or network to the listing";
    return {
      ...base,
      outcome,
      status: res.status,
      payTo,
      network,
      priceUsdc,
      detail: reason,
      challengeBytes: parsed.challengeBytes || null,
      gate: { ok: false, reason, payee: null },
      discovery: [],
      listing: null,
    };
  }

  const discovery = ensureDiscoveryFiles(origin, await probeDiscoveryFiles(origin, fetchImpl));
  const listing: MarketListing = {
    schema: "402board-marketplace-listing/v1",
    host,
    resource: url,
    origin,
    method: "GET",
    payee,
    network: chosen.network,
    asset: chosen.asset,
    scheme: chosen.scheme,
    priceAtomic: chosen.priceAtomic,
    priceUsd: chosen.priceUsdc,
    priceUnit: "request",
    challengeBytes: Math.max(1, parsed.challengeBytes),
    probedAt,
    discovery,
    custody: custodyFor(payee),
  };

  return {
    ...base,
    outcome,
    status: res.status,
    payTo: chosen.payTo ?? payee,
    network: chosen.network,
    priceUsdc: chosen.priceUsdc,
    detail: null,
    challengeBytes: listing.challengeBytes,
    gate: { ok: true, reason: null, payee },
    discovery,
    listing,
  };
}

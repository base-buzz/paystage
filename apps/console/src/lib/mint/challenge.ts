/**
 * Reading an x402 402 the way a receipt has to read it.
 *
 * x402 v2 carries the terms in a base64 `PAYMENT-REQUIRED` header; some servers put the same JSON in the body. Both
 * are accepted, the header first, and a 402 with neither is **not** a challenge — it is an answer that said "pay" and
 * never said how. That distinction is the difference between a receipt and a placeholder.
 */
export interface ChallengeAccept {
  scheme: string | null;
  network: string | null;
  asset: string | null;
  payTo: string | null;
  /** The advertised amount in the asset's atomic units, exactly as the challenge wrote it. */
  amountAtomic: string | null;
  amountField: string | null;
  maxTimeoutSeconds: number | null;
}

export interface ChallengeFacts {
  /** A 402 that carries readable payment terms. */
  challenged: boolean;
  status: number;
  header: string | null;
  /** The `WWW-Authenticate` header, when the server sends one. x402 v2 does not require it. */
  wwwAuthenticate: string | null;
  source: "header" | "body" | null;
  payload: Record<string, unknown> | null;
  x402Version: number | null;
  accepts: ChallengeAccept[];
  network: string | null;
  asset: string | null;
  payTo: string | null;
  amountAtomic: string | null;
  capturedAt: string;
  detail: string | null;
}

function decodeBase64Json(value: string): unknown {
  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    try {
      return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    } catch {
      return null;
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readAccept(raw: unknown): ChallengeAccept | null {
  const entry = asRecord(raw);
  if (!entry) return null;
  const amount = entry.amount ?? entry.maxAmountRequired;
  return {
    scheme: typeof entry.scheme === "string" ? entry.scheme : null,
    network: typeof entry.network === "string" ? entry.network : null,
    asset: typeof entry.asset === "string" ? entry.asset : null,
    payTo: typeof entry.payTo === "string" ? entry.payTo : null,
    amountAtomic:
      typeof amount === "string" ? amount : typeof amount === "number" && Number.isFinite(amount) ? String(amount) : null,
    amountField: entry.amount !== undefined ? "amount" : entry.maxAmountRequired !== undefined ? "maxAmountRequired" : null,
    maxTimeoutSeconds: typeof entry.maxTimeoutSeconds === "number" ? entry.maxTimeoutSeconds : null,
  };
}

/**
 * Parse one response into facts. No field is inferred: a missing `payTo` is null, not shortened or defaulted.
 */
export function parseChallenge(
  status: number,
  headers: Headers,
  bodyText: string,
  capturedAt: string = new Date().toISOString(),
): ChallengeFacts {
  const header = headers.get("payment-required") ?? headers.get("x-payment-required");
  const wwwAuthenticate = headers.get("www-authenticate");
  const headerPayload = header ? asRecord(decodeBase64Json(header)) : null;

  let bodyPayload: Record<string, unknown> | null = null;
  try {
    bodyPayload = asRecord(JSON.parse(bodyText));
  } catch {
    bodyPayload = null;
  }

  const source: ChallengeFacts["source"] = headerPayload ? "header" : bodyPayload ? "body" : null;
  const payload = headerPayload ?? bodyPayload;
  const acceptsRaw = payload && Array.isArray(payload.accepts) ? payload.accepts : [];
  const accepts = acceptsRaw.map(readAccept).filter((entry): entry is ChallengeAccept => entry !== null);
  const first = accepts[0] ?? null;
  const challenged = status === 402 && (header !== null || accepts.length > 0);

  return {
    challenged,
    status,
    header,
    wwwAuthenticate,
    source,
    payload,
    x402Version: payload && typeof payload.x402Version === "number" ? payload.x402Version : null,
    accepts,
    network: first?.network ?? null,
    asset: first?.asset ?? null,
    payTo: first?.payTo ?? null,
    amountAtomic: first?.amountAtomic ?? null,
    capturedAt,
    detail:
      status !== 402
        ? `the endpoint answered ${status}, not 402`
        : challenged
          ? null
          : "the endpoint answered 402 without a readable payment challenge",
  };
}

/** `3000` atomic USDC → `0.003`. Returns null when the amount is not a safe integer. */
export function atomicUsdc(amountAtomic: string | null): number | null {
  if (!amountAtomic || !/^\d+$/.test(amountAtomic)) return null;
  const value = Number(amountAtomic);
  if (!Number.isSafeInteger(value)) return null;
  return value / 1_000_000;
}

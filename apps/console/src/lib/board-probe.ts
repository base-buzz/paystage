/**
 * What a stranger's URL actually is, asked once (#599).
 *
 * Three outcomes and no more: `challenged` (it answered 402 with a payment challenge), `no-challenge` (it answered, but not with a challenge), `unreachable`
 * (we could not get an answer). The row is labelled by **this**, never by what the submitter said — that is the whole point of the row, and the reason the
 * label carries `probed_at`.
 *
 * Deliberately conservative: redirects are not followed (a redirect chain is where an SSRF check goes to die), the timeout is short, and a body that is not
 * JSON is not parsed.
 *
 * #1653: the result also carries the quote identity against the called URL — the quote's
 * `resource.url` and description, whether the path differs (path-diff / relative), whether the
 * host is a canonical alias (canonical-host, not a mismatch), a scheme difference, or no
 * resource.url at all (mostly v1-body).
 */
import { classifyEnvelopeResponse, type EnvelopeClass } from "@/lib/envelope-class";
import { classifyQuoteResponse, type QuoteIdentityClass } from "@/lib/quote-identity";

export type ProbeOutcome = "challenged" | "no-challenge" | "unreachable";

export interface ProbeResult {
  outcome: ProbeOutcome;
  probedAt: string;
  status: number | null;
  payTo: string | null;
  network: string | null;
  priceUsdc: string | null;
  /** One sentence a person can read, or null when the outcome speaks for itself. */
  detail: string | null;
  /**
   * Which x402 envelope the 402 carried (#1616): v2 header, v1 body only, or no challenge.
   * `not-402-today` when the answer was not a 402 at all. It is read from the same response as
   * `outcome`, so a row cannot claim one shape and have been probed for another.
   */
  envelope: EnvelopeClass;
  /** The quote's resource.url, or null when the quote carries none (#1653). */
  resourceUrl: string | null;
  /** The quote's resource description, or null (#1653). */
  quoteDescription: string | null;
  /** The called URL vs the quote's resource.url path class (#1653), null when not a 402. */
  quoteIdentity: QuoteIdentityClass | null;
  /** Whether the quote's path differs from the called path (#1653). */
  quoteFlagged: boolean;
}

const TIMEOUT_MS = 10_000;

/** A challenge is a 402 whose headers or body say how to pay. Anything else is a 402 with no instruction. */
function readChallenge(status: number, headers: Headers, body: string): Pick<ProbeResult, "payTo" | "network" | "priceUsdc" | "detail"> {
  if (status !== 402) return { payTo: null, network: null, priceUsdc: null, detail: null };

  const header = headers.get("payment-required") ?? headers.get("x-payment-required");
  let payTo: string | null = null;
  let network: string | null = null;
  let priceUsdc: string | null = null;

  /** The header, when present, is base64 JSON; the body is JSON when the server chose that shape. Either is acceptable. */
  const sources: unknown[] = [];
  if (header) {
    try {
      sources.push(JSON.parse(Buffer.from(header, "base64").toString("utf8")));
    } catch {
      /* a header we cannot decode is not a challenge */
    }
  }
  try {
    sources.push(JSON.parse(body));
  } catch {
    /* an HTML 402 page is still a challenge if the header said so */
  }

  for (const source of sources) {
    const accepts = (source as { accepts?: unknown })?.accepts;
    const first = Array.isArray(accepts) ? accepts[0] : null;
    if (first && typeof first === "object") {
      const entry = first as Record<string, unknown>;
      if (typeof entry.payTo === "string") payTo = entry.payTo;
      if (typeof entry.network === "string") network = entry.network;
      const amount = entry.maxAmountRequired ?? entry.amount;
      if (typeof amount === "string" || typeof amount === "number") {
        const atomic = Number(amount);
        if (Number.isFinite(atomic)) priceUsdc = (atomic / 1e6).toString();
      }
    }
  }

  return {
    payTo,
    network,
    priceUsdc,
    detail: payTo === null && header === null ? "answered 402 without a readable challenge" : null,
  };
}

export async function probeSeller(url: string): Promise<ProbeResult> {
  const probedAt = new Date().toISOString();
  try {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json, */*", "user-agent": "402board-probe/1 (+https://402board.com/method)" },
      cache: "no-store",
    });
    const body = await res.text().catch(() => "");
    const challenge = readChallenge(res.status, res.headers, body);
    const quoteHeader = res.headers.get("payment-required") ?? res.headers.get("x-payment-required");
    const quote = classifyQuoteResponse({ calledUrl: url, status: res.status, header: quoteHeader, body });
    const isChallenge = res.status === 402 && (challenge.payTo !== null || res.headers.get("payment-required") !== null);
    return {
      outcome: isChallenge ? "challenged" : "no-challenge",
      probedAt,
      status: res.status,
      ...challenge,
      envelope: classifyEnvelopeResponse(res.status, res.headers, body).class,
      resourceUrl: quote.resourceUrl,
      quoteDescription: quote.description,
      quoteIdentity: res.status === 402 ? quote.class : null,
      quoteFlagged: res.status === 402 ? quote.flagged : false,
    };
  } catch {
    return {
      outcome: "unreachable",
      probedAt,
      status: null,
      payTo: null,
      network: null,
      priceUsdc: null,
      detail: "no answer within 10 seconds",
      envelope: "not-402-today",
      resourceUrl: null,
      quoteDescription: null,
      quoteIdentity: null,
      quoteFlagged: false,
    };
  }
}

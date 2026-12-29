/**
 * What a host's 402 actually is (#2052, adopting ops #1706 / #1713).
 *
 * A 402 is not automatically an x402 payment challenge. Three states are distinct and the board
 * must not merge them:
 *
 *   - `x402_402`            a 402 that carries payment terms: a `PAYMENT-REQUIRED` header, or a body
 *                          with an `accepts` array. This is a seller asking to be paid.
 *   - `deployment_disabled` a 402 from a Vercel deployment that is switched off: the response says
 *                          `x-vercel-error: DEPLOYMENT_DISABLED` (header or body) and carries no
 *                          `PAYMENT-REQUIRED` and no accepts. It is not an x402 seller and it is not
 *                          a paywall either - there is nothing to pay.
 *   - `non_x402_402`        a 402 with no payment terms and no Vercel disabled marker - a quota or
 *                          trial wall, or a gateway page. Not an x402 challenge.
 *
 * The distinction matters for a count: a host in the second or third class is not a seller, so
 * summing every 402 into "sellers answering" overstates supply by exactly those hosts. The ops
 * census measured 2 `deployment_disabled` hosts on 2026-12-19 (`deal-radar-x402.vercel.app`,
 * `solana-wallet-intel-phi.vercel.app`): 402, `text/plain`, 78 bytes, no PAYMENT-REQUIRED, no
 * WWW-Authenticate, no accepts, no payee. The 2026-12-14 sweep had named a Solana payee for them;
 * the 12-19 sweep has none, which is what a disabled deployment looks like.
 *
 * Pure: one response in, one class out. No I/O, no clock.
 */

export const LIVE_402_SCHEMA = "paystage-live-402-class/v1";

export const LIVE_402_CLASSES = Object.freeze({
  X402_402: "x402_402",
  DEPLOYMENT_DISABLED: "deployment_disabled",
  NON_X402_402: "non_x402_402",
  NOT_402: "not_402",
});

export type Live402Class = (typeof LIVE_402_CLASSES)[keyof typeof LIVE_402_CLASSES];

/** One probed response, reduced to what the class depends on. */
export interface Live402Evidence {
  status: number;
  /** Response headers, any case. A `Headers` object or a plain record is accepted. */
  headers?: Headers | Record<string, string> | null;
  /** The response body as text; only read for a 402 with no header. */
  body?: string | null;
  /** `x-vercel-error`, when the probe recorded it separately from the headers. */
  xVercelError?: string | null;
  /** Accepts entries, when the probe already parsed the challenge. */
  accepts?: unknown[] | null;
  /** True/false when the probe recorded the header explicitly; null/absent means "read the headers". */
  paymentRequired?: boolean | null;
  /** The payee the challenge names, when the probe read one. */
  payee?: string | null;
}

export interface Live402Verdict {
  state: Live402Class;
  /** True only for `x402_402`: the host quoted payment terms. */
  x402: boolean;
  deploymentDisabled: boolean;
  paymentRequiredHeader: boolean;
  hasAccepts: boolean;
  payee: string | null;
  /** One sentence for the row, never empty. */
  reason: string;
}

function headerValue(headers: Live402Evidence["headers"], name: string): string | null {
  if (!headers) return null;
  const wanted = name.toLowerCase();
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name);
  }
  for (const [key, value] of Object.entries(headers as Record<string, string>)) {
    if (key.toLowerCase() === wanted) return typeof value === "string" ? value : null;
  }
  return null;
}

function parseBody(text: string | null | undefined): Record<string, unknown> | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Classify one 402. The order is: terms first (a header or accepts makes it an x402 challenge even
 * if the deployment also says something odd), then the Vercel disabled marker, then the plain wall.
 */
export function classifyLive402(evidence: Live402Evidence): Live402Verdict {
  const status = Number(evidence.status);
  const body = parseBody(evidence.body);
  const header = headerValue(evidence.headers, "payment-required") ?? headerValue(evidence.headers, "x-payment-required");
  const bodyAccepts = Array.isArray(body?.accepts) ? body.accepts : Array.isArray((body?.x402 as { accepts?: unknown })?.accepts) ? ((body!.x402 as { accepts: unknown[] }).accepts) : [];
  const accepts = Array.isArray(evidence.accepts) ? evidence.accepts : bodyAccepts;
  const hasAccepts = accepts.length > 0;
  const paymentRequiredHeader =
    evidence.paymentRequired === true ||
    (typeof header === "string" && header.trim() !== "") ||
    (evidence.paymentRequired !== false && hasAccepts);
  const firstAccept = accepts.find(
    (entry): entry is { payTo?: unknown } => entry !== null && typeof entry === "object",
  );
  const payee =
    evidence.payee ??
    (typeof firstAccept?.payTo === "string" && firstAccept.payTo.trim() !== "" ? firstAccept.payTo.trim() : null);
  const xVercelError = String(evidence.xVercelError ?? headerValue(evidence.headers, "x-vercel-error") ?? "")
    .trim()
    .toUpperCase();
  const disabledMarker =
    xVercelError === "DEPLOYMENT_DISABLED" || /DEPLOYMENT_DISABLED/i.test(String(evidence.body ?? ""));

  if (!Number.isFinite(status) || status !== 402) {
    return {
      state: LIVE_402_CLASSES.NOT_402,
      x402: false,
      deploymentDisabled: false,
      paymentRequiredHeader,
      hasAccepts,
      payee,
      reason: `status ${Number.isFinite(status) ? status : "missing"} is not 402`,
    };
  }

  if (paymentRequiredHeader || hasAccepts) {
    return {
      state: LIVE_402_CLASSES.X402_402,
      x402: true,
      deploymentDisabled: false,
      paymentRequiredHeader,
      hasAccepts,
      payee,
      reason: "402 with x402 payment terms (PAYMENT-REQUIRED header or accepts)",
    };
  }

  if (disabledMarker) {
    const marker = xVercelError === "DEPLOYMENT_DISABLED" ? "DEPLOYMENT_DISABLED" : "a DEPLOYMENT_DISABLED body";
    return {
      state: LIVE_402_CLASSES.DEPLOYMENT_DISABLED,
      x402: false,
      deploymentDisabled: true,
      paymentRequiredHeader: false,
      hasAccepts: false,
      payee: null,
      reason: `402 with x-vercel-error: ${marker} and no PAYMENT-REQUIRED/accepts/payee - a disabled deployment, not an x402 seller`,
    };
  }

  return {
    state: LIVE_402_CLASSES.NON_X402_402,
    x402: false,
    deploymentDisabled: false,
    paymentRequiredHeader: false,
    hasAccepts: false,
    payee: null,
    reason: "402 without PAYMENT-REQUIRED or accepts - not an x402 payment challenge",
  };
}

/** True when a 402 answer counts as paid supply. `deployment_disabled` and `non_x402_402` do not. */
export function isPaidSeller(verdict: Live402Verdict): boolean {
  return verdict.state === LIVE_402_CLASSES.X402_402;
}

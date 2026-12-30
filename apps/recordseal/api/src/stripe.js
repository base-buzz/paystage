/**
 * Stripe prepaid USD credit checkout for RecordSeal.
 *
 * One credit costs one US cent (1 credit = $0.01). A checkout session is created with
 * Stripe's Checkout Sessions API (`mode=payment`, `currency=usd`, `unit_amount` equal to
 * the credit count). The session carries the account id and key hash in metadata, never
 * the plaintext API key. Credits are added only when Stripe delivers a signed
 * `checkout.session.completed` (or `async_payment_succeeded`) webhook with
 * `payment_status: "paid"` and an amount matching the metadata; the webhook is
 * idempotent per checkout session id.
 *
 * The secret key is read from `RECORDSEAL_STRIPE_SECRET_KEY`; a `sk_test_`/`rk_test_`
 * key runs test mode and a `sk_live_`/`rk_live_` key runs live mode. The webhook signing
 * secret is `RECORDSEAL_STRIPE_WEBHOOK_SECRET`. Neither value is ever logged, returned
 * or stored in an account record. No Stripe SDK is used: the Worker calls the REST API
 * with `fetch` and verifies webhook signatures with Web Crypto.
 */

export const CREDIT_PRICE_CENTS = 1;
export const MIN_PURCHASE_CREDITS = 100;
export const MAX_PURCHASE_CREDITS = 100_000;
export const DEFAULT_TOPUP_CREDITS = 500;
export const STRIPE_API_BASE = "https://api.stripe.com";
export const WEBHOOK_TOLERANCE_SECONDS = 300;

const SECRET_KEY_RE = /^(?:sk|rk)_(test|live)_[A-Za-z0-9_]+$/;

export class StripeError extends Error {
  constructor(message, { status = null, code = null } = {}) {
    super(message);
    this.name = "StripeError";
    this.status = status;
    this.code = code;
  }
}

/** Read Stripe configuration from the Worker env without exposing secret values. */
export function stripeConfig(env) {
  const secretKey = typeof env?.RECORDSEAL_STRIPE_SECRET_KEY === "string" ? env.RECORDSEAL_STRIPE_SECRET_KEY.trim() : "";
  const webhookSecret = typeof env?.RECORDSEAL_STRIPE_WEBHOOK_SECRET === "string" ? env.RECORDSEAL_STRIPE_WEBHOOK_SECRET.trim() : "";
  const keyMatch = SECRET_KEY_RE.exec(secretKey);
  const mode = keyMatch ? keyMatch[1] : null;
  return {
    configured: Boolean(mode),
    mode,
    secretKey: mode ? secretKey : "",
    webhookConfigured: webhookSecret.length > 0,
    webhookSecret,
  };
}

export function isValidCreditPurchase(credits) {
  return Number.isInteger(credits) && credits >= MIN_PURCHASE_CREDITS && credits <= MAX_PURCHASE_CREDITS;
}

export function topupCreditsFromEnv(env) {
  const raw = env?.RECORDSEAL_DEFAULT_TOPUP_CREDITS;
  if (raw === undefined || raw === null || raw === "") return DEFAULT_TOPUP_CREDITS;
  const parsed = Number(raw);
  return isValidCreditPurchase(parsed) ? parsed : DEFAULT_TOPUP_CREDITS;
}

function defaultUrls(env) {
  return {
    successUrl:
      env?.RECORDSEAL_CHECKOUT_SUCCESS_URL ||
      "https://recordseal.app/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: env?.RECORDSEAL_CHECKOUT_CANCEL_URL || "https://recordseal.app/credits?checkout=cancelled",
  };
}

/**
 * Create a Stripe Checkout Session for `credits` prepaid credits on `account`.
 *
 * Returns the normalized session fields the API exposes. Throws `StripeError` when
 * Stripe refuses the request or returns an unusable body; the secret key is never in
 * the error message.
 */
export async function createCheckoutSession({
  account,
  credits,
  secretKey,
  env = {},
  fetchImpl = fetch,
  apiBase = env?.RECORDSEAL_STRIPE_API_BASE || STRIPE_API_BASE,
  now = new Date(),
} = {}) {
  if (!isValidCreditPurchase(credits)) {
    throw new StripeError(`credits must be an integer between ${MIN_PURCHASE_CREDITS} and ${MAX_PURCHASE_CREDITS}`, {
      code: "invalid_credits",
    });
  }
  if (!account || typeof account.id !== "string" || typeof account.key_hash !== "string") {
    throw new StripeError("account is missing its id or key hash", { code: "invalid_account" });
  }
  const urls = defaultUrls(env);
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("success_url", urls.successUrl);
  params.set("cancel_url", urls.cancelUrl);
  params.set("client_reference_id", account.id);
  params.set("metadata[account_id]", account.id);
  params.set("metadata[key_hash]", account.key_hash);
  params.set("metadata[credits]", String(credits));
  params.set("line_items[0][quantity]", "1");
  params.set("line_items[0][price_data][currency]", "usd");
  params.set("line_items[0][price_data][unit_amount]", String(credits * CREDIT_PRICE_CENTS));
  params.set("line_items[0][price_data][product_data][name]", "RecordSeal prepaid credits");
  params.set(
    "line_items[0][price_data][product_data][description]",
    `${credits} credits at $${(CREDIT_PRICE_CENTS / 100).toFixed(2)} each`,
  );

  const base = String(apiBase).replace(/\/+$/, "");
  let response;
  try {
    response = await fetchImpl(`${base}/v1/checkout/sessions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${secretKey}`,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: params.toString(),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new StripeError(`Could not reach Stripe: ${error instanceof Error ? error.message : String(error)}`, {
      code: "stripe_network_error",
    });
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = payload?.error?.message ?? "Stripe returned no error body";
    throw new StripeError(`Stripe refused the checkout session (HTTP ${response.status}): ${message}`, {
      status: response.status,
      code: payload?.error?.code ?? "stripe_error",
    });
  }
  if (!payload || typeof payload.id !== "string" || typeof payload.url !== "string") {
    throw new StripeError("Stripe returned a checkout session without an id or url", { code: "stripe_invalid_response" });
  }
  const mode = /^cs_test_/.test(payload.id) ? "test" : /^cs_live_/.test(payload.id) ? "live" : null;
  return {
    id: payload.id,
    url: payload.url,
    mode,
    credits,
    amount_cents: credits * CREDIT_PRICE_CENTS,
    currency: "usd",
    status: payload.status ?? null,
    payment_status: payload.payment_status ?? null,
    created_at: now.toISOString(),
  };
}

function hex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return hex(new Uint8Array(signature));
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Parse a `Stripe-Signature` header into its timestamp and v1 signatures. */
export function parseStripeSignature(header) {
  if (typeof header !== "string" || header.trim() === "") return { ok: false };
  let timestamp = null;
  const signatures = [];
  for (const part of header.split(",")) {
    const [key, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if (key === "t") timestamp = value;
    else if (key === "v1" && value) signatures.push(value);
  }
  if (!/^\d+$/.test(timestamp ?? "") || signatures.length === 0) return { ok: false };
  return { ok: true, timestamp: Number(timestamp), signatures };
}

/**
 * Verify a Stripe webhook signature over the exact raw request body.
 *
 * Returns `{ ok: true, event }` or `{ ok: false, status, code, message }`. The
 * signature is HMAC-SHA256 of `${timestamp}.${rawBody}` with the webhook secret, and the
 * timestamp must be within the tolerance window.
 */
export async function verifyStripeWebhook(rawBody, signatureHeader, secret, { now = Date.now(), toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS } = {}) {
  if (typeof secret !== "string" || secret.length === 0) {
    return { ok: false, status: 503, code: "stripe_webhook_unavailable", message: "The Stripe webhook secret is not configured on this deployment." };
  }
  const parsed = parseStripeSignature(signatureHeader);
  if (!parsed.ok) {
    return { ok: false, status: 400, code: "invalid_signature", message: "The Stripe-Signature header is missing or malformed." };
  }
  const nowSeconds = Math.floor((now instanceof Date ? now.getTime() : Number(now)) / 1000);
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) {
    return { ok: false, status: 400, code: "invalid_signature", message: "The Stripe webhook timestamp is outside the tolerance window." };
  }
  const expected = await hmacHex(secret, `${parsed.timestamp}.${rawBody}`);
  const valid = parsed.signatures.some((candidate) => timingSafeEqualHex(candidate, expected));
  if (!valid) {
    return { ok: false, status: 400, code: "invalid_signature", message: "The Stripe webhook signature does not verify." };
  }
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return { ok: false, status: 400, code: "invalid_payload", message: "The Stripe webhook body is not valid JSON." };
  }
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return { ok: false, status: 400, code: "invalid_payload", message: "The Stripe webhook body must be a JSON object." };
  }
  return { ok: true, event };
}

/** Build the `Stripe-Signature` header for a raw body (used by tests and local fixtures). */
export async function signStripeWebhook(rawBody, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const signature = await hmacHex(secret, `${timestamp}.${rawBody}`);
  return `t=${timestamp},v1=${signature}`;
}

/**
 * Hosted x402 endpoints — the registry row and the one label it must never lose.
 *
 * The plan (`operator-onboarding-and-live-feed`, 2026-12-02) is one click from visitor to operator: paste a slug, a
 * price, a handler and a payout address; we host the 402. This module is the part that can be checked without a
 * deploy: what a valid row is, how a price becomes an exact atomic amount, and the label that has to appear beside
 * every hosted listing.
 *
 * **`hosted by 402board` is not decoration.** If we settle the payment we are the merchant of record for it, so a
 * listing that omits the label is a listing that hides who the counterparty is. It is a constant here and rendered
 * from the constant, so a page cannot quietly paraphrase it.
 *
 * Copy discipline: no field below is invented. The network is fixed to Base mainnet because that is what the board
 * already measures and what our USDC constant is; a row that wanted another chain would need a real asset table, and
 * this lane does not pretend to have one.
 */

import type { MintKind } from "./mint/kind";
import { networkLabel as labelNetwork } from "./x402-networks";

/** The sentence every hosted listing must show. Not optional; see the file header. */
export const HOSTED_BY_LABEL = "hosted by 402board";

/**
 * The buyer-visible provenance label (#1258). `seller-declared` is a fact about where the URL came from, not a
 * judgement about whether the data is good or lawful to resell. Every listing with a source URL prints it.
 */
export const SOURCE_PROVENANCE_LABEL = "seller-declared";
export const NO_SOURCE_PROVENANCE = "not declared";

/**
 * The paid-data handoff returns the seller's answer after settlement. It also links the
 * portable receipt artifact schema beside `@paystage/receipt-verify` (#1276), so a buyer
 * agent that wants a self-contained record can read and verify it without this codebase.
 */
export const RECEIPT_ARTIFACT_DOC_URL =
  "https://github.com/base-buzz/paystage/blob/main/packages/receipt-verify/RECEIPT-V1.md";
export const RECEIPT_ARTIFACT_SCHEMA_URL =
  "https://github.com/base-buzz/paystage/blob/main/packages/receipt-verify/receipt.v1.schema.json";

/**
 * Headers on a paid-data response: RFC 8288 `describedby` plus a machine-readable schema link.
 * Headers only, so the paid-data envelope body keeps its exact contract shape.
 */
export function paidDataHandoffLinks(): Record<string, string> {
  return {
    link: `<${RECEIPT_ARTIFACT_DOC_URL}>; rel="describedby"`,
    "x-paystage-receipt-schema": RECEIPT_ARTIFACT_SCHEMA_URL,
  };
}

/** Base mainnet. The only network this lane registers; the challenge test asserts the row and header agree. */
export const HOSTED_NETWORK = "eip155:8453";

/** USDC on Base — the asset the board's settlements are already denominated in. */
export const HOSTED_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

/** $0.000001 — one atomic USDC unit. A free endpoint is not a hosted x402 endpoint. */
export const HOSTED_PRICE_MIN_MICROS = 1;
/** $10,000. A typo with an extra zero should be refused, not listed. */
export const HOSTED_PRICE_MAX_MICROS = 10_000 * 1_000_000;

export type HostedHandler = "echo" | "json" | "sha256" | `fetch:${string}`;

/**
 * Which rails a seller's endpoint accepts (#1287).
 *
 * `exact` is the original x402 USDC rail only. `private` keeps USDC exact and adds two unlinkable bearer rails —
 * Privacy Pass blind tokens (RFC 9577 `PrivateToken` / RFC 9578 issuance) and Cashu ecash — whose redemption is not
 * written beside the deposit that bought them in the seller's own log. It is a seller's choice at mint time, never a
 * default: a row with an absent or unknown value stays `exact`, so an old row cannot silently start accepting a rail
 * its seller never selected.
 */
export type HostedPaymentMode = "exact" | "private";

export const HOSTED_PAYMENT_MODES: readonly HostedPaymentMode[] = ["exact", "private"];

export function isHostedPaymentMode(value: unknown): value is HostedPaymentMode {
  return value === "exact" || value === "private";
}

/** Absent means `exact`; a supplied value outside the two modes is refused, not coerced. */
export function parseHostedPaymentMode(value: unknown): { ok: true; mode: HostedPaymentMode } | { ok: false; detail: string } {
  if (value === undefined || value === null || value === "") return { ok: true, mode: "exact" };
  if (isHostedPaymentMode(value)) return { ok: true, mode: value };
  return { ok: false, detail: `payment mode must be "exact" or "private", got ${JSON.stringify(value)}` };
}

export interface HostedEndpoint {
  slug: string;
  /** Dollars × 1,000,000. Integer so the challenge's atomic amount is exact, never re-derived from a float. */
  price_micro_usd: number;
  handler: string;
  pay_to: string;
  network: string;
  created_at?: string | null;
  /** The URL the seller gave us at mint (#1258). Null on rows minted before the field existed or registered without one. */
  source_url?: string | null;
  /** Always `seller-declared` when source_url is present; never a quality or legality verdict. */
  source_provenance?: string | null;
  /** The seller's mark: a current value, or a history series priced at 2.5× the comparable current price. */
  data_kind?: MintKind | null;
  /** The sentence printed on the listing so the price's basis travels with the number. */
  price_basis?: string | null;
  /** The rail the seller selected at mint (#1287); absent rows are `exact`. */
  payment_mode?: HostedPaymentMode | null;
}

export interface HostedEndpointInput {
  slug: string;
  price_micro_usd: number;
  handler: string;
  pay_to: string;
  network: string;
  payment_mode?: HostedPaymentMode;
}

export type ParseHostedInput =
  | { ok: true; row: HostedEndpointInput }
  | { ok: false; errors: string[] };

/** 3–40 characters, lowercase letters/digits/hyphens, starting and ending with a letter or digit. */
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** Hostnames that must never be fetched by a `fetch:` handler. IP-literal checks only; DNS is named as a gap in the page. */
function isForbiddenHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^0\./.test(h)) return true;
  return false;
}

/**
 * Parse a price typed by a person into exact micro-dollars.
 *
 * `Number("0.1") * 1_000_000` is 100000.00000000001 in binary floating point; a challenge built from that float is
 * one atomic unit short or long depending on the price. Parsing the decimal text keeps the amount exact.
 */
export function parsePriceMicros(raw: string): number | null {
  const text = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) return null;
  const whole = Number(match[1]);
  if (!Number.isSafeInteger(whole)) return null;
  const fraction = Number((match[2] ?? "").padEnd(6, "0") || "0");
  const micros = whole * 1_000_000 + fraction;
  if (!Number.isSafeInteger(micros)) return null;
  if (micros < HOSTED_PRICE_MIN_MICROS || micros > HOSTED_PRICE_MAX_MICROS) return null;
  return micros;
}

/** `$0.01` / `$1` / `$0.000001` — trailing zeros dropped, never rounded. */
export function formatPriceMicros(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const fraction = String(micros % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return `$${whole}${fraction ? `.${fraction}` : ""}`;
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/** The network as a person reads it, or the raw CAIP-2 id when we have no name for it. */
export function networkLabel(network: string): string {
  return network === HOSTED_NETWORK ? "Base (eip155:8453)" : labelNetwork(network);
}

/** A one-line description of what the paid handler returns, copied from the implementation's contract. */
export function describeHandler(handler: string): string {
  if (handler === "echo") return "returns the request (method, path, query, body) as JSON";
  if (handler === "json") return "returns a fixed JSON document";
  if (handler === "sha256") return "returns the SHA-256 of the request body, or of the URL when there is no body";
  if (handler.startsWith("fetch:")) return `fetches ${handler.slice("fetch:".length)} (https only, no redirects followed)`;
  return handler;
}

/**
 * What the listing can honestly say about an endpoint's source.
 *
 * A mint writes `source_url` + `source_provenance = seller-declared`. Older rows and hand-registered `fetch:` rows
 * have no explicit column, so the handler's own URL is the declared source; static handlers have none and say so
 * instead of inventing one. Only http(s) URLs are ever returned for a link.
 */
export type DeclaredSource =
  | { kind: "declared"; label: typeof SOURCE_PROVENANCE_LABEL; url: string }
  | { kind: "none"; label: typeof NO_SOURCE_PROVENANCE; url: null };

function httpUrlOrNull(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export function declaredSource(endpoint: Pick<HostedEndpoint, "source_url" | "source_provenance" | "handler">): DeclaredSource {
  const explicit = httpUrlOrNull(endpoint.source_url);
  if (explicit) return { kind: "declared", label: SOURCE_PROVENANCE_LABEL, url: explicit };
  if (endpoint.handler.startsWith("fetch:")) {
    const fromHandler = httpUrlOrNull(endpoint.handler.slice("fetch:".length).trim());
    if (fromHandler) return { kind: "declared", label: SOURCE_PROVENANCE_LABEL, url: fromHandler };
  }
  return { kind: "none", label: NO_SOURCE_PROVENANCE, url: null };
}

/**
 * Validate a handler. `fetch:<url>` is accepted only when the URL is https and its host is not an obvious private
 * target; the DNS-level check is deliberately not claimed here (the page says so).
 */
export function parseHandler(raw: string): { ok: true; handler: HostedHandler } | { ok: false; reason: string } {
  const text = raw.trim();
  if (text === "echo" || text === "json" || text === "sha256") return { ok: true, handler: text };
  if (!text.startsWith("fetch:")) {
    return { ok: false, reason: "handler must be echo, json, sha256, or fetch:<https url>" };
  }
  const target = text.slice("fetch:".length).trim();
  if (target.length > 2048) return { ok: false, reason: "the fetch URL is longer than 2,048 characters" };
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { ok: false, reason: "fetch: must be followed by an absolute URL" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "fetch: only allows https URLs" };
  if (isForbiddenHost(url.hostname)) {
    return { ok: false, reason: "fetch: refuses localhost and private or link-local addresses" };
  }
  return { ok: true, handler: `fetch:${url.toString()}` };
}

/**
 * Validate the four fields the form collects. Errors are returned together, because a form that reveals one problem
 * per submission is a form a stranger fills three times.
 *
 * No ownership field: this lane has no accounts, and pretending `owner` existed would be the dishonest version.
 */
export function parseHostedEndpointInput(body: unknown): ParseHostedInput {
  const value = (body ?? {}) as Record<string, unknown>;
  const errors: string[] = [];

  const slug = typeof value.slug === "string" ? value.slug.trim().toLowerCase() : "";
  if (!SLUG_RE.test(slug)) {
    errors.push("slug must be 3–40 characters of lowercase letters, digits or hyphens, starting and ending with a letter or digit");
  }

  const priceRaw = typeof value.price === "string" ? value.price : typeof value.price === "number" ? String(value.price) : "";
  const price = parsePriceMicros(priceRaw);
  if (price === null) {
    errors.push("price must be a dollar amount between $0.000001 and $10,000 with at most 6 decimal places");
  }

  const parsedHandler = parseHandler(typeof value.handler === "string" ? value.handler : "");
  if (!parsedHandler.ok) errors.push(parsedHandler.reason);

  const payToRaw = typeof value.payTo === "string" ? value.payTo.trim() : "";
  if (!ADDRESS_RE.test(payToRaw)) errors.push("payout address must be a 0x-prefixed 20-byte address");

  const paymentMode = parseHostedPaymentMode(value.paymentMode ?? value.payment_mode);
  if (!paymentMode.ok) errors.push(paymentMode.detail);

  if (errors.length > 0 || price === null || !parsedHandler.ok || !paymentMode.ok) return { ok: false, errors };
  return {
    ok: true,
    row: {
      slug,
      price_micro_usd: price,
      handler: parsedHandler.handler,
      pay_to: payToRaw.toLowerCase(),
      network: HOSTED_NETWORK,
      payment_mode: paymentMode.mode,
    },
  };
}

/**
 * Bring-your-own (BYO) endpoint registration.
 *
 * A seller who already runs an x402 endpoint supplies the URL that answers on their server, the price, the networks
 * they accept, their own payTo and the metadata an agent needs to call it. We record the route and probe it once;
 * **the endpoint stays on the seller's server and no data flows through our proxy**. The hosted mint stays as the
 * fallback for a seller who has only a source URL and wants us to host the 402.
 *
 * Registration is not verification. The probe records what the endpoint's 402 actually said on the day it answered,
 * and the listing prints that sentence rather than a badge of trust.
 */
import { parsePriceMicros } from "@/lib/hosted-endpoints";
import { networkFamily, normaliseNetwork } from "@/lib/x402-networks";

import { validateUrl } from "./url-guard";

export const EXTERNAL_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type ExternalMethod = (typeof EXTERNAL_METHODS)[number];

/** The exact phrase the listing carries for a row we registered but did not host. */
export const EXTERNAL_ENDPOINT_LABEL = "registered, probed — not hosted";
export const EXTERNAL_ENDPOINT_NOT_PROBED_LABEL = "registered, not probed — not hosted";

export const EXTERNAL_MAX_TAGS = 20;
export const EXTERNAL_MAX_TAG_LENGTH = 40;

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/;
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface ExternalEndpointInput {
  slug: string;
  service_name: string | null;
  endpoint_url: string;
  method: ExternalMethod;
  price_micro_usd: number;
  pay_to: string;
  networks: string[];
  tags: string[];
  example_url: string;
  description: string | null;
  parameters: string | null;
  response_format: string | null;
  response_example: string | null;
  rate_limit: string | null;
  source_url: string | null;
}

export interface ExternalEndpoint extends ExternalEndpointInput {
  /** #1636: the API-key account that owns this registered endpoint; null for an unowned legacy row. */
  account_id?: string | null;
  created_at: string | null;
  probe_status: number | null;
  probe_at: string | null;
  probe_challenged: boolean | null;
  probe_pay_to: string | null;
  probe_network: string | null;
  probe_amount_atomic: string | null;
  probe_matched: boolean | null;
  probe_detail: string | null;
}

export interface ParseExternalInput {
  ok: true;
  row: ExternalEndpointInput;
}

export interface ParseExternalErrors {
  ok: false;
  errors: string[];
}

export type ParseExternalResult = ParseExternalInput | ParseExternalErrors;

function cleanText(value: unknown, max = 2000): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  return text.slice(0, max);
}

function parseTags(raw: unknown): { ok: true; tags: string[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, tags: [] };
  let values: unknown[];
  if (Array.isArray(raw)) values = raw;
  else if (typeof raw === "string") values = raw.split(",");
  else return { ok: false, error: "tags must be a comma-separated string or an array of strings" };

  const tags: string[] = [];
  for (const item of values) {
    if (typeof item !== "string") return { ok: false, error: "each tag must be a string" };
    const tag = item.trim().replace(/^#/, "");
    if (!tag) continue;
    if (tag.length > EXTERNAL_MAX_TAG_LENGTH) {
      return { ok: false, error: `each tag must be at most ${EXTERNAL_MAX_TAG_LENGTH} characters` };
    }
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > EXTERNAL_MAX_TAGS) {
    return { ok: false, error: `at most ${EXTERNAL_MAX_TAGS} tags can be registered` };
  }
  return { ok: true, tags };
}

function parseNetworks(raw: unknown): string[] {
  const values = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  const networks: string[] = [];
  for (const value of values) {
    const normalised = normaliseNetwork(value);
    if (normalised && !networks.includes(normalised)) networks.push(normalised);
  }
  return networks;
}

/** URL keeps percent-encoding path placeholders; put `{param}` back so the route stays readable and callable. */
function restorePathPlaceholders(href: string): string {
  return href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
}

function isSolanaAddress(value: string): boolean {
  return SOLANA_ADDRESS_RE.test(value);
}

function isEvmAddress(value: string): boolean {
  return EVM_ADDRESS_RE.test(value);
}

/** A readable slug from the service name or host/path, kept inside the endpoint slug rule. */
export function deriveExternalSlug(input: {
  slug?: unknown;
  serviceName?: unknown;
  endpointUrl?: unknown;
}): string {
  const explicit = typeof input.slug === "string" ? input.slug.trim().toLowerCase() : "";
  if (explicit && SLUG_RE.test(explicit)) return explicit;

  const parts: string[] = [];
  if (typeof input.serviceName === "string" && input.serviceName.trim()) parts.push(input.serviceName);
  if (typeof input.endpointUrl === "string" && input.endpointUrl.trim()) {
    try {
      const url = new URL(input.endpointUrl.trim());
      parts.push(url.hostname, url.pathname.replace(/%7[bd]|[{}]/gi, " "));
    } catch {
      // The endpoint URL itself is validated beside this; a slug is still derived from what is readable.
    }
  }
  const slug = parts
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  if (slug.length >= 3) return slug;
  return `byo-${slug || "endpoint"}`.slice(0, 64);
}

/**
 * Validate a registration submitted by a seller. All problems are returned together, the same way the hosted
 * form does, so a person fixes one form rather than submitting three times.
 */
export function parseExternalRegistrationInput(body: unknown): ParseExternalResult {
  const value = (body ?? {}) as Record<string, unknown>;
  const errors: string[] = [];

  const serviceName = cleanText(value.serviceName ?? value.service_name ?? value.name, 120);
  const endpointRaw = typeof value.endpointUrl === "string"
    ? value.endpointUrl
    : typeof value.endpoint_url === "string"
      ? value.endpoint_url
      : "";
  const endpointValidated = validateUrl(endpointRaw);
  let endpointUrl: string | null = null;
  if (!endpointValidated.ok) {
    errors.push(`endpoint URL: ${endpointValidated.detail}`);
  } else {
    endpointUrl = restorePathPlaceholders(endpointValidated.url.href);
  }

  const methodRaw = typeof value.method === "string" ? value.method.trim().toUpperCase() : "GET";
  const method = (EXTERNAL_METHODS as readonly string[]).includes(methodRaw)
    ? (methodRaw as ExternalMethod)
    : null;
  if (!method) errors.push(`method must be one of ${EXTERNAL_METHODS.join(", ")}`);

  const priceRaw =
    typeof value.price === "string" ? value.price : typeof value.price === "number" ? String(value.price) : "";
  const priceMicroUsd = parsePriceMicros(priceRaw);
  if (priceMicroUsd === null) {
    errors.push("price must be a dollar amount between $0.000001 and $10,000 with at most 6 decimal places");
  }

  const networks = parseNetworks(value.networks ?? value.network);
  if (networks.length === 0) {
    errors.push("networks must name at least one network (for example eip155:8453 or Base)");
  } else if (networks.length > 8) {
    errors.push("at most 8 networks can be registered");
  }

  const payToRaw = typeof value.payTo === "string" ? value.payTo : typeof value.pay_to === "string" ? value.pay_to : "";
  const payTo = payToRaw.trim();
  const evm = isEvmAddress(payTo);
  const solana = isSolanaAddress(payTo);
  if (!evm && !solana) {
    errors.push("payTo must be a 0x-prefixed 20-byte EVM address or a Solana base58 address");
  } else if (networks.length > 0) {
    const families = new Set(networks.map((network) => networkFamily(network)));
    if (families.has("evm") && families.has("solana")) {
      errors.push("one payTo cannot cover both EVM and Solana networks; register one endpoint per chain family");
    } else if (families.has("evm") && !evm) {
      errors.push("payTo must be an EVM 0x-prefixed address for the selected networks");
    } else if (families.has("solana") && !solana) {
      errors.push("payTo must be a Solana base58 address for the selected networks");
    }
  }

  const tagsParsed = parseTags(value.tags);
  if (!tagsParsed.ok) errors.push(tagsParsed.error);

  let exampleUrl: string | null = null;
  const exampleRaw =
    typeof value.exampleUrl === "string"
      ? value.exampleUrl
      : typeof value.example_url === "string"
        ? value.example_url
        : "";
  if (exampleRaw.trim()) {
    const exampleValidated = validateUrl(exampleRaw);
    if (!exampleValidated.ok) errors.push(`example URL: ${exampleValidated.detail}`);
    else exampleUrl = restorePathPlaceholders(exampleValidated.url.href);
  } else if (endpointUrl) {
    exampleUrl = endpointUrl;
  }

  const sourceRaw = typeof value.sourceUrl === "string" ? value.sourceUrl : typeof value.source_url === "string" ? value.source_url : "";
  let sourceUrl: string | null = null;
  if (sourceRaw.trim()) {
    const sourceValidated = validateUrl(sourceRaw);
    if (!sourceValidated.ok) errors.push(`x402.json URL: ${sourceValidated.detail}`);
    else sourceUrl = sourceValidated.url.href;
  }

  const explicitSlug = typeof value.slug === "string" ? value.slug.trim().toLowerCase() : "";
  if (explicitSlug && !SLUG_RE.test(explicitSlug)) {
    errors.push("slug must be 3–64 characters of lowercase letters, digits or hyphens, starting and ending with a letter or digit");
  }

  if (errors.length > 0 || !endpointUrl || !method || priceMicroUsd === null || !exampleUrl || !tagsParsed.ok) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    row: {
      slug: deriveExternalSlug({ slug: explicitSlug, serviceName, endpointUrl }),
      service_name: serviceName,
      endpoint_url: endpointUrl,
      method,
      price_micro_usd: priceMicroUsd,
      pay_to: payTo,
      networks,
      tags: tagsParsed.tags,
      example_url: exampleUrl,
      description: cleanText(value.description, 1000),
      parameters: cleanText(value.parameters, 2000),
      response_format: cleanText(value.responseFormat ?? value.response_format, 120),
      response_example: cleanText(value.responseExample ?? value.response_example, 4000),
      rate_limit: cleanText(value.rateLimit ?? value.rate_limit, 200),
      source_url: sourceUrl,
    },
  };
}

/** True when the row's probe got an HTTP answer from the seller's server. */
export function wasProbed(row: Pick<ExternalEndpoint, "probe_status">): boolean {
  return row.probe_status !== null;
}

/** The disclosure badge: the phrase is deliberately not "verified". */
export function externalEndpointLabel(row: Pick<ExternalEndpoint, "probe_status">): string {
  return wasProbed(row) ? EXTERNAL_ENDPOINT_LABEL : EXTERNAL_ENDPOINT_NOT_PROBED_LABEL;
}

/**
 * The probe sentence, in the words the row has to use: "probed: answered 402 on <date>" or "not probed".
 * A probe that saw a different payTo says so instead of smoothing it into a pass.
 */
export function probeSentence(
  row: Pick<
    ExternalEndpoint,
    "probe_status" | "probe_at" | "probe_challenged" | "probe_pay_to" | "probe_matched" | "probe_detail"
  >,
): string {
  if (row.probe_status === null) {
    return row.probe_detail ? `not probed: ${row.probe_detail}` : "not probed";
  }
  const date = row.probe_at ? row.probe_at.slice(0, 10) : "an unrecorded date";
  if (row.probe_status === 402) {
    if (!row.probe_challenged) {
      return `probed: answered 402 on ${date}, but carried no readable payment challenge`;
    }
    if (row.probe_matched) {
      return `probed: answered 402 on ${date} · challenge names payTo ${row.probe_pay_to ?? "the registered address"}`;
    }
    return `probed: answered 402 on ${date} · challenge names ${row.probe_pay_to ?? "no payTo"}, not the registered payTo`;
  }
  return `probed: answered ${row.probe_status} on ${date} — not 402`;
}

export function formatExternalPrice(micros: number): string {
  const whole = Math.floor(micros / 1_000_000);
  const fraction = String(micros % 1_000_000).padStart(6, "0").replace(/0+$/, "");
  return `$${whole}${fraction ? `.${fraction}` : ""}`;
}

export function shortPayTo(payTo: string): string {
  return payTo.length > 14 ? `${payTo.slice(0, 8)}…${payTo.slice(-6)}` : payTo;
}

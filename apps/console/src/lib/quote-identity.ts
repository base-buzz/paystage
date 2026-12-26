/**
 * #1653 — per-endpoint quote identity: compare a 402 quote's `resource.url` path with the
 * called URL and record the description model.
 *
 * `quote-identity.generated.json` is a byte mirror of the ops artifact
 * `docs/state/quote-identity-2026-12-18.json`, derived from R609
 * (`docs/research/r609-resource-quotes-2026-12-18.json`): 599 census hosts re-probed at the
 * recorded path/method, 559 still answered 402.
 *
 * Classes: same / canonical-host / scheme / path-diff / relative / no-resource-url /
 * identifier. The 7 hergertsynthora subhost -> api path mappings are canonical mappings (a
 * path-diff, not a seller mismatch), the 57 same-path canonical hosts are NOT mismatches, the
 * 24 no-resource-url quotes (mostly v1-body) are separate rather than mismatches, and the
 * 20/457 fleet model-description mismatch is per-route (#1625), not in the census path.
 */
import data from "@/lib/quote-identity.generated.json";

export type QuoteIdentityClass =
  | "same"
  | "canonical-host"
  | "scheme"
  | "path-diff"
  | "relative"
  | "no-resource-url"
  | "identifier";

export type QuoteIdentityLabel =
  | "same"
  | "canonical-host"
  | "scheme"
  | "canonical-mapping"
  | "path-mismatch"
  | "probe-placeholder"
  | "relative-path-mismatch"
  | "relative-same-path"
  | "no-resource-url"
  | "identifier";

export const QUOTE_IDENTITY_CLASSES: QuoteIdentityClass[] = [
  "same",
  "canonical-host",
  "scheme",
  "path-diff",
  "relative",
  "no-resource-url",
  "identifier",
];

export interface QuoteIdentityRow {
  host: string;
  method: string;
  status: number;
  called_url: string;
  called_path: string;
  resource_url: string | null;
  description: string | null;
  requested_model: string | null;
  description_model: string | null;
  model_mismatch: boolean;
  header: boolean;
  version: number | null;
  accepts: number | null;
  source_class: string | null;
  class: QuoteIdentityClass;
  flagged: boolean;
  mismatch: boolean;
  label: QuoteIdentityLabel;
  probed_on: string;
}

export interface QuoteIdentityArtifact {
  schema: string;
  row: number;
  source_row: number;
  measured_on: string;
  at: string;
  source: string;
  sample: number;
  still_402: number;
  not_402: number;
  classes: Record<QuoteIdentityClass, number>;
  labels: Record<QuoteIdentityLabel, number>;
  flagged: { count: number; hosts: string[] };
  mismatches: { count: number; hosts: string[] };
  path_diff: {
    count: number;
    canonical_mappings: { count: number; hosts: string[] };
    path_mismatches: { count: number; hosts: string[] };
    placeholders: { count: number; hosts: string[] };
  };
  relative: {
    count: number;
    flagged: number;
    flagged_hosts: string[];
    same_path: { count: number; hosts: string[] };
  };
  canonical_hosts: { count: number; hosts: string[] };
  scheme_hosts: { count: number; hosts: string[] };
  no_resource_url: {
    count: number;
    header_carriers: number;
    v1_or_body_only: number;
    hosts: string[];
  };
  identifier_hosts: { count: number; hosts: string[] };
  model_mismatch: { count: number; hosts: string[]; note: string };
  line: string;
  note: string;
  rows: QuoteIdentityRow[];
}

export const QUOTE_IDENTITY = data as unknown as QuoteIdentityArtifact;

const BY_HOST = new Map<string, QuoteIdentityRow>(
  QUOTE_IDENTITY.rows.map((row) => [row.host.trim().toLowerCase(), row]),
);

/** The sampled host row, or null when the host was not in the 2026-12-18 quote sample. */
export function quoteIdentityFor(host: string): QuoteIdentityRow | null {
  return BY_HOST.get(host.trim().toLowerCase()) ?? null;
}

export function quoteIdentitySampleDate(): string {
  return QUOTE_IDENTITY.measured_on;
}

export function quoteIdentityLine(): string {
  return QUOTE_IDENTITY.line;
}

export function quoteIdentityNote(): string {
  return QUOTE_IDENTITY.note;
}

export function quoteIdentityClassCounts(): Record<QuoteIdentityClass, number> {
  return QUOTE_IDENTITY.classes;
}

export function quoteIdentityFlaggedRows(): QuoteIdentityRow[] {
  return QUOTE_IDENTITY.rows.filter((row) => row.flagged);
}

export function quoteIdentityMismatchRows(): QuoteIdentityRow[] {
  return QUOTE_IDENTITY.rows.filter((row) => row.mismatch);
}

function rowsForHosts(hosts: string[]): QuoteIdentityRow[] {
  return hosts.map((host) => quoteIdentityFor(host)).filter((row): row is QuoteIdentityRow => row !== null);
}

export function quoteIdentityCanonicalHosts(): QuoteIdentityRow[] {
  return rowsForHosts(QUOTE_IDENTITY.canonical_hosts.hosts);
}

export function quoteIdentitySchemeHosts(): QuoteIdentityRow[] {
  return rowsForHosts(QUOTE_IDENTITY.scheme_hosts.hosts);
}

export function quoteIdentityNoResourceHosts(): QuoteIdentityRow[] {
  return rowsForHosts(QUOTE_IDENTITY.no_resource_url.hosts);
}

export function quoteIdentityIdentifierHosts(): QuoteIdentityRow[] {
  return rowsForHosts(QUOTE_IDENTITY.identifier_hosts.hosts);
}

export function quoteIdentityClassDescription(cls: QuoteIdentityClass): string {
  switch (cls) {
    case "same":
      return "the quote names the called URL";
    case "canonical-host":
      return "same path on a canonical/alias host — not a mismatch";
    case "scheme":
      return "same host and path, http vs https — a scheme note";
    case "path-diff":
      return "the quote names a different path";
    case "relative":
      return "relative resource.url; path compared with the called path";
    case "no-resource-url":
      return "the quote carries no resource.url to compare (mostly v1-body)";
    case "identifier":
      return "a service-name identifier, not a URL";
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Decode a base64 (or base64url, or plain JSON) payment-required header into its JSON object. Undecodable -> null. */
export function decodePaymentRequiredHeader(header: unknown): Record<string, unknown> | null {
  if (isObject(header)) return header;
  if (typeof header !== "string") return null;
  const text = header.trim();
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (isObject(parsed)) return parsed;
  } catch {
    /* not raw JSON; try base64 below */
  }
  try {
    const clean = text.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
    const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
    const parsed: unknown = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    if (isObject(parsed)) return parsed;
  } catch {
    /* an undecodable header is not a challenge */
  }
  return null;
}

function parseBody(body: unknown): Record<string, unknown> | null {
  if (isObject(body)) return body;
  if (typeof body !== "string" || body.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(body);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function resourceFromPayload(payload: Record<string, unknown> | null): { resourceUrl: string | null; description: string | null } {
  if (!payload) return { resourceUrl: null, description: null };
  const resource = payload.resource;
  let resourceUrl: string | null = null;
  let description: string | null = null;
  if (typeof resource === "string" && resource.trim() !== "") resourceUrl = resource.trim();
  if (isObject(resource)) {
    if (typeof resource.url === "string" && resource.url.trim() !== "") resourceUrl = resource.url.trim();
    else if (typeof resource.resource === "string" && resource.resource.trim() !== "") resourceUrl = resource.resource.trim();
    if (typeof resource.description === "string" && resource.description.trim() !== "") description = resource.description;
  }
  if (description === null && typeof payload.description === "string" && payload.description.trim() !== "") {
    description = payload.description;
  }
  return { resourceUrl, description };
}

/** Extract the quote's `resource.url` and `resource.description` from a 402 header/body pair. */
export function extractQuoteFields({ status = 402, header = null, body = null }: { status?: number | null; header?: unknown; body?: unknown } = {}): {
  resourceUrl: string | null;
  description: string | null;
} {
  const payloads = [decodePaymentRequiredHeader(header), parseBody(body)].filter(
    (payload): payload is Record<string, unknown> => payload !== null,
  );
  if (Number(status) !== 402 && payloads.length === 0) return { resourceUrl: null, description: null };
  let resourceUrl: string | null = null;
  let description: string | null = null;
  for (const payload of payloads) {
    const fields = resourceFromPayload(payload);
    if (resourceUrl === null && fields.resourceUrl !== null) resourceUrl = fields.resourceUrl;
    if (description === null && fields.description !== null) description = fields.description;
  }
  return { resourceUrl, description };
}

function normalizeQuotePath(value: unknown): string {
  let path = String(value ?? "");
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return path || "/";
}

export interface QuoteIdentityInput {
  calledUrl: string;
  resourceUrl?: string | null;
  description?: string | null;
}

export interface QuoteIdentityResult {
  class: QuoteIdentityClass;
  flagged: boolean;
  mismatch: boolean;
  label: QuoteIdentityLabel;
  description: string | null;
}

/** Classify a called URL vs a quote's resource.url. */
export function classifyQuoteIdentity({ calledUrl, resourceUrl = null, description = null }: QuoteIdentityInput): QuoteIdentityResult {
  const base = { description: description ?? null };
  let called: URL | null = null;
  try {
    called = new URL(calledUrl);
  } catch {
    called = null;
  }
  if (called === null) {
    return { ...base, class: "identifier", flagged: false, mismatch: false, label: "identifier" };
  }
  if (resourceUrl === null || resourceUrl === undefined || resourceUrl.trim() === "") {
    return { ...base, class: "no-resource-url", flagged: false, mismatch: false, label: "no-resource-url" };
  }
  const raw = resourceUrl.trim();
  if (raw.startsWith("/")) {
    const samePath = normalizeQuotePath(raw) === normalizeQuotePath(called.pathname);
    if (samePath) return { ...base, class: "relative", flagged: false, mismatch: false, label: "relative-same-path" };
    return { ...base, class: "relative", flagged: true, mismatch: true, label: "relative-path-mismatch" };
  }
  let quote: URL | null = null;
  try {
    quote = new URL(raw);
  } catch {
    quote = null;
  }
  if (quote === null || (quote.protocol !== "http:" && quote.protocol !== "https:")) {
    return { ...base, class: "identifier", flagged: false, mismatch: false, label: "identifier" };
  }
  const calledPath = normalizeQuotePath(called.pathname);
  const quotePath = normalizeQuotePath(quote.pathname);
  const calledHost = called.hostname.trim().toLowerCase();
  const quoteHost = quote.hostname.trim().toLowerCase();
  if (quotePath !== calledPath) {
    const hergertsynthoraMapping =
      calledHost.endsWith(".hergertsynthora.com") &&
      quoteHost === "api.hergertsynthora.com" &&
      calledPath === "/service";
    if (hergertsynthoraMapping) {
      return { ...base, class: "path-diff", flagged: true, mismatch: false, label: "canonical-mapping" };
    }
    if (/:address|\{[^}]+\}/.test(called.pathname)) {
      return { ...base, class: "path-diff", flagged: true, mismatch: false, label: "probe-placeholder" };
    }
    return { ...base, class: "path-diff", flagged: true, mismatch: true, label: "path-mismatch" };
  }
  if (calledHost !== quoteHost) {
    return { ...base, class: "canonical-host", flagged: false, mismatch: false, label: "canonical-host" };
  }
  if (quote.protocol.trim().toLowerCase() !== called.protocol.trim().toLowerCase()) {
    return { ...base, class: "scheme", flagged: false, mismatch: false, label: "scheme" };
  }
  return { ...base, class: "same", flagged: false, mismatch: false, label: "same" };
}

/** Extract and classify one raw 402 response against the called URL. */
export function classifyQuoteResponse({
  calledUrl,
  status = 402,
  header = null,
  body = null,
}: {
  calledUrl: string;
  status?: number | null;
  header?: unknown;
  body?: unknown;
}): QuoteIdentityResult & { resourceUrl: string | null } {
  const fields = extractQuoteFields({ status, header, body });
  return {
    ...fields,
    ...classifyQuoteIdentity({ calledUrl, resourceUrl: fields.resourceUrl, description: fields.description }),
  };
}

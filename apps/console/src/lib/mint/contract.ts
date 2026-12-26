/**
 * The mint402 402 contract — the handshake, the error body, and the normalised envelope.
 *
 * This is the standardisation half of mint402, never the content half: every minted endpoint answers the same
 * challenge shape, the same error body, and wraps whatever the seller's source returned in one JSON envelope with a
 * schema id. A buyer can compare two endpoints because the shapes match; nothing here says whose data is better.
 *
 * The envelope is deliberately boring and fixed:
 *
 *   { schema_id, ok, endpoint, source, data, hosted_by }
 *
 * `data` always has the same six keys (`kind`, `fields`, `records`, `record_count`, `object`, `text`). JSON objects,
 * JSON arrays, CSV tables and plain text all land in that one shape; a raw upstream body is never handed through as
 * the answer.
 *
 * Schema ids are versioned strings, not URLs, so an agent can compare them without fetching a schema. The discovery
 * route publishes the full list beside live endpoints' uptime.
 */
import { HOSTED_BY_LABEL, type HostedEndpoint } from "../hosted-endpoints";
import type { HostedHandlerResult } from "../hosted-handlers";
import type { HostedEndpointHealth } from "./discovery";

export const MINT402_CONTRACT_VERSION = 1;
export const MINT402_ENVELOPE_SCHEMA_ID = "mint402.envelope.v1";
export const MINT402_CHALLENGE_SCHEMA_ID = "mint402.challenge.v1";
export const MINT402_ERROR_SCHEMA_ID = "mint402.error.v1";
export const MINT402_DISCOVERY_SCHEMA_ID = "mint402.discovery.v1";

export const MINT402_DISCOVERY_PATH = "/.well-known/x402";
export const MINT402_CONTRACT_PATH = "/api/mint/contract";
export const MINT402_WELL_KNOWN_CONTRACT_PATH = "/.well-known/mint402.json";
export const MINT402_PER_ENDPOINT_DISCOVERY_PATH = "/api/hosted/<slug>/contract";
export const MINT402_MCP_CARD_PATH = "/.well-known/mcp.json";

/** The per-endpoint MCP server card path (#1260). */
export function mintedEndpointMcpCardPath(slug: string): string {
  return `/api/hosted/${slug}/.well-known/mcp.json`;
}

export const MINT402_SCHEMA_IDS = {
  discovery: MINT402_DISCOVERY_SCHEMA_ID,
  envelope: MINT402_ENVELOPE_SCHEMA_ID,
  challenge: MINT402_CHALLENGE_SCHEMA_ID,
  error: MINT402_ERROR_SCHEMA_ID,
} as const;

/** The stable top-level keys of an endpoint's paid response. */
export const MINT402_ENVELOPE_KEYS = ["schema_id", "ok", "endpoint", "source", "data", "hosted_by"] as const;
export const MINT402_DATA_KEYS = ["kind", "fields", "records", "record_count", "object", "text"] as const;
export const MINT402_ERROR_KEYS = [
  "schema_id",
  "ok",
  "error",
  "detail",
  "status",
  "endpoint",
  "discovery",
  "hosted_by",
] as const;
export const MINT402_CHALLENGE_KEYS = [
  "x402Version",
  "resource",
  "accepts",
  "error",
  "schema_id",
  "envelope_schema_id",
  "contract",
  "hosted_by",
  "handler",
  "price_micro_usd",
] as const;

export type NormalisedDataKind = "records" | "object" | "text" | "empty";
export type SourceKind = "json" | "csv" | "text" | "empty" | "handler";

export interface NormalisedData {
  kind: NormalisedDataKind;
  fields: string[];
  records: Record<string, unknown>[];
  record_count: number;
  object: Record<string, unknown> | null;
  text: string | null;
}

export interface Mint402Envelope {
  schema_id: typeof MINT402_ENVELOPE_SCHEMA_ID;
  ok: true;
  endpoint: { slug: string; url: string };
  source: {
    kind: SourceKind;
    handler: string;
    url: string | null;
    http_status: number;
    content_type: string | null;
    fetched_at: string;
    /** Present only when the handler served a stored snapshot instead of a live upstream read (#2087). */
    snapshot?: Record<string, unknown>;
  };
  data: NormalisedData;
  hosted_by: string;
}

export interface Mint402ErrorBody {
  schema_id: typeof MINT402_ERROR_SCHEMA_ID;
  ok: false;
  error: string;
  detail: string;
  status: number;
  endpoint: string | null;
  discovery: string;
  hosted_by: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** JSON-safe clone: functions and undefined are dropped, never rendered as `[object Object]`. */
function safeValue(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(safeValue);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (child === undefined || typeof child === "function") continue;
      out[key] = safeValue(child);
    }
    return out;
  }
  return String(value);
}

function safeObject(value: Record<string, unknown>): Record<string, unknown> {
  return safeValue(value) as Record<string, unknown>;
}

/** A scalar row still becomes a keyed record, so `records` is always an array of objects. */
function normaliseRecords(value: unknown[]): Record<string, unknown>[] {
  return value.map((item) => (isPlainObject(item) ? safeObject(item) : { value: safeValue(item) }));
}

function fieldsOf(records: Record<string, unknown>[]): string[] {
  const keys = new Set<string>();
  for (const record of records) {
    for (const key of Object.keys(record)) keys.add(key);
  }
  return [...keys].sort();
}

function dataOf(records: Record<string, unknown>[], kind: NormalisedDataKind, object: Record<string, unknown> | null): NormalisedData {
  return {
    kind,
    fields: fieldsOf(records),
    records,
    record_count: records.length,
    object,
    text: null,
  };
}

function emptyData(): NormalisedData {
  return { kind: "empty", fields: [], records: [], record_count: 0, object: null, text: null };
}

function textData(bodyText: string): NormalisedData {
  const text = bodyText.replace(/\r\n?/g, "\n").trim();
  if (!text) return emptyData();
  return { kind: "text", fields: [], records: [], record_count: 0, object: null, text };
}

const LIST_CONTAINER_KEYS = ["data", "results", "items", "records", "rows", "values", "entries", "features", "result"] as const;

/** Find the first common list container in a JSON object; the whole object is still preserved in `object`. */
function listContainer(object: Record<string, unknown>): unknown[] | null {
  for (const key of LIST_CONTAINER_KEYS) {
    const candidate = object[key];
    if (Array.isArray(candidate)) return candidate;
  }
  return null;
}

function parseCsvRows(input: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char === "\r") {
      if (input[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => !(cells.length === 1 && cells[0]!.trim() === ""));
}

function countChar(text: string, char: string): number {
  let count = 0;
  for (const c of text) if (c === char) count += 1;
  return count;
}

function csvData(bodyText: string): NormalisedData | null {
  const clean = bodyText.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = countChar(firstLine, "\t") > countChar(firstLine, ",") ? "\t" : ",";
  if (!firstLine.includes(delimiter) || !clean.includes("\n")) return null;

  const rows = parseCsvRows(clean, delimiter);
  if (rows.length < 2) return null;
  const headers = rows[0]!.map((header, index) => {
    const trimmed = header.replace(/^\uFEFF/, "").trim();
    return trimmed || `column_${index + 1}`;
  });
  const records: Record<string, unknown>[] = [];
  for (const cells of rows.slice(1)) {
    if (cells.every((cell) => cell.trim() === "")) continue;
    const record: Record<string, unknown> = {};
    for (let i = 0; i < headers.length; i += 1) {
      record[headers[i]!] = (cells[i] ?? "").trim();
    }
    records.push(record);
  }
  if (records.length === 0) return null;
  return dataOf(records, "records", null);
}

/**
 * Normalise one seller response into the fixed `data` shape. JSON, CSV, HTML/text and empty all land here; the
 * original bytes are never returned as the top-level body. Format only: values inside `records`/`object` are kept.
 */
export function normaliseSourceResponse(
  bodyText: string,
  contentType: string | null,
): { sourceKind: SourceKind; data: NormalisedData } {
  const type = (contentType ?? "").toLowerCase();
  const trimmed = bodyText.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return { sourceKind: "empty", data: emptyData() };

  const tryJson = type.includes("json") || trimmed.startsWith("{") || trimmed.startsWith("[");
  if (tryJson) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        const records = normaliseRecords(parsed);
        return { sourceKind: "json", data: dataOf(records, "records", null) };
      }
      if (isPlainObject(parsed)) {
        const object = safeObject(parsed);
        const container = listContainer(object);
        if (container) {
          const records = normaliseRecords(container);
          return { sourceKind: "json", data: dataOf(records, "records", object) };
        }
        const records = [object];
        return { sourceKind: "json", data: dataOf(records, "object", object) };
      }
      return { sourceKind: "json", data: dataOf([{ value: safeValue(parsed) }], "object", null) };
    } catch {
      // A claimed JSON body that does not parse is text, not a fake object.
    }
  }

  const tabularType =
    type.includes("csv") || type.includes("tab-separated") || ((type.startsWith("text/plain") || !type) && !type.includes("html"));
  const csv = tabularType ? csvData(bodyText) : null;
  if (csv) return { sourceKind: "csv", data: csv };

  return { sourceKind: "text", data: textData(bodyText) };
}

/**
 * Build the envelope for one handler result.
 *
 * For `fetch:` the upstream text is normalised through `normaliseSourceResponse`; the handler's raw wrapper object
 * never leaves this function. For the local handlers (`echo`, `json`, `sha256`) their JSON answer is normalised the
 * same way, so all minted endpoints have one response shape.
 */
export function buildHostedEnvelope(input: {
  slug: string;
  endpointUrl: string;
  handler: string;
  result: HostedHandlerResult;
  observedAt?: string;
}): Mint402Envelope {
  const observedAt = input.observedAt ?? new Date().toISOString();
  const base = {
    schema_id: MINT402_ENVELOPE_SCHEMA_ID as typeof MINT402_ENVELOPE_SCHEMA_ID,
    ok: true as const,
    endpoint: { slug: input.slug, url: input.endpointUrl },
  };

  if (input.handler.startsWith("fetch:")) {
    const raw = isPlainObject(input.result.body) ? input.result.body : null;
    const upstreamStatus = raw && typeof raw.upstream_status === "number" ? raw.upstream_status : input.result.status;
    const upstreamType = raw && typeof raw.upstream_content_type === "string" ? raw.upstream_content_type : null;
    const bodyText = raw && typeof raw.body === "string" ? raw.body : "";
    const snapshot = raw && isPlainObject(raw.snapshot) ? safeObject(raw.snapshot) : null;
    const { sourceKind, data } = normaliseSourceResponse(bodyText, upstreamType);
    return {
      ...base,
      source: {
        kind: sourceKind,
        handler: input.handler,
        url: input.handler.slice("fetch:".length),
        http_status: upstreamStatus,
        content_type: upstreamType,
        fetched_at: observedAt,
        ...(snapshot ? { snapshot } : {}),
      },
      data,
      hosted_by: HOSTED_BY_LABEL,
    };
  }

  const { sourceKind, data } = normaliseSourceResponse(JSON.stringify(input.result.body ?? null), "application/json");
  return {
    ...base,
    source: {
      kind: sourceKind === "empty" ? "empty" : "handler",
      handler: input.handler,
      url: null,
      http_status: input.result.status,
      content_type: "application/json",
      fetched_at: observedAt,
    },
    data,
    hosted_by: HOSTED_BY_LABEL,
  };
}

/** The one error body every minted endpoint returns. Same keys for every code. */
export function mint402ErrorBody(
  code: string,
  detail: string,
  status: number,
  options: { slug?: string | null; origin?: string } = {},
): Mint402ErrorBody {
  const origin = options.origin ?? "";
  const discovery = origin ? new URL(MINT402_CONTRACT_PATH, origin).href : MINT402_CONTRACT_PATH;
  return {
    schema_id: MINT402_ERROR_SCHEMA_ID,
    ok: false,
    error: code,
    detail,
    status,
    endpoint: options.slug ?? null,
    discovery,
    hosted_by: HOSTED_BY_LABEL,
  };
}

/** The contract document published on the discovery route. No ranking, no badge: only shape and definitions. */
export function buildContractDescriptor() {
  return {
    version: MINT402_CONTRACT_VERSION,
    schema_ids: MINT402_SCHEMA_IDS,
    routes: {
      discovery: MINT402_DISCOVERY_PATH,
      contract: MINT402_CONTRACT_PATH,
      well_known: MINT402_WELL_KNOWN_CONTRACT_PATH,
      per_endpoint_discovery: MINT402_PER_ENDPOINT_DISCOVERY_PATH,
      endpoint: "/api/hosted/<slug>",
      private_rail_pack: "/api/hosted/<slug>/pack",
    },
    private_rail: {
      rail: "blind-pack",
      available: "only on an endpoint whose seller selected it at mint (private_rail = blind-pack)",
      standards: ["RFC 9474", "RFC 9576", "RFC 9577", "RFC 9578"],
      purchase: "one x402 payment at /api/hosted/<slug>/pack buys 100 Privacy Pass tokens; without PAYMENT-SIGNATURE the pack route answers 402",
      call_header: 'Authorization: PrivateToken token="…"',
      unlinked: "the on-chain payment from the call",
      not_hidden: [
        "the seller (also the issuer and verifier) still sees the connection, timestamp and call content",
        "bearer tokens are not refundable",
        "unlinkability holds against the issuer's stored record and the chain only, and only when buyers' tokens mix",
      ],
      redemption_log: ["at", "tokenId (SHA-256 of the token)", "outcome", "reason"],
      replay_store: "in-memory per isolate; a shared store across instances is not built",
    },
    handshake: {
      protocol: "x402",
      x402_version: 2,
      status: 402,
      header: "PAYMENT-REQUIRED",
      header_encoding: "base64 JSON",
      body: "the same JSON object as the decoded PAYMENT-REQUIRED payload",
      payment_header: "PAYMENT-SIGNATURE",
      response_header: "PAYMENT-RESPONSE",
      shape: [...MINT402_CHALLENGE_KEYS],
    },
    envelope: {
      schema_id: MINT402_ENVELOPE_SCHEMA_ID,
      shape: [...MINT402_ENVELOPE_KEYS],
      data_shape: [...MINT402_DATA_KEYS],
      kind: "standardises the format, never the content; a seller's raw response is normalised into data",
    },
    errors: {
      schema_id: MINT402_ERROR_SCHEMA_ID,
      shape: [...MINT402_ERROR_KEYS],
    },
    uptime: {
      definition:
        "share of observed calls where the endpoint answered its contract (a readable 402 challenge or a handler answer below 400)",
      window: "all-time since first observation",
      fields: ["uptime_pct", "last_success_at", "observations", "successes", "last_checked_at", "last_status"],
      sorting: "none — endpoints stay in registry order; no ranking and no badge",
    },
  };
}

/** Per-endpoint status used by discovery and its per-slug route. */
export function hostedEndpointView(
  endpoint: HostedEndpoint,
  health: HostedEndpointHealth | null,
  origin: string,
) {
  const checks = health ? Math.max(0, Math.floor(health.checks)) : 0;
  const successes = health ? Math.min(checks, Math.max(0, Math.floor(health.successes))) : 0;
  const uptimePct = checks > 0 ? Math.round((successes / checks) * 10000) / 100 : null;
  const endpointUrl = new URL(`/api/hosted/${endpoint.slug}`, origin).href;
  /**
   * The per-endpoint MCP card and the registry-shaped `remotes` entry (#1260). An MCP-native crawler reads
   * `remotes`, not `transports`; the card and the discovery document both name the endpoint's own hosted URL,
   * never PayStage's parent MCP URL.
   */
  const discoveryUrl = new URL(`/api/hosted/${endpoint.slug}/contract`, origin).href;
  const mcpCardUrl = new URL(mintedEndpointMcpCardPath(endpoint.slug), origin).href;
  const remotes = [{ type: "streamable-http", url: endpointUrl }];
  return {
    slug: endpoint.slug,
    schema_id: MINT402_ENVELOPE_SCHEMA_ID,
    url: endpointUrl,
    discovery: discoveryUrl,
    mcp_card: mcpCardUrl,
    remotes,
    price_micro_usd: endpoint.price_micro_usd,
    handler: endpoint.handler,
    pay_to: endpoint.pay_to,
    network: endpoint.network,
    created_at: endpoint.created_at ?? null,
    private_rail: endpoint.private_rail ?? null,
    private_rail_pack:
      endpoint.private_rail === "blind-pack" ? new URL(`/api/hosted/${endpoint.slug}/pack`, origin).href : null,
    uptime_pct: uptimePct,
    last_success_at: health?.last_success_at ?? null,
    observations: checks,
    successes,
    last_checked_at: health?.last_checked_at ?? null,
    last_status: health?.last_status ?? null,
    uptime: {
      pct: uptimePct,
      observations: checks,
      successes,
      last_success_at: health?.last_success_at ?? null,
      last_checked_at: health?.last_checked_at ?? null,
      last_status: health?.last_status ?? null,
    },
  };
}

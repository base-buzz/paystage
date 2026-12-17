import "server-only";

import { readFile } from "node:fs/promises";

import type { ExternalEndpoint } from "./mint/external";
import { isSupabaseConfigured, selectRows, upsertRow } from "./supabase";

/**
 * Where externally registered (BYO) endpoints come from.
 *
 * These rows are **not** served by `/api/hosted/<slug>`: the seller's own server answers the challenge and serves the
 * data, and our registry only records the route, the seller's terms and the dated probe. Keeping them in their own
 * table (`public.registered_endpoints`) guarantees no external route can accidentally be proxied by the hosted path.
 *
 * Production reads and writes Supabase. The `EXTERNAL_ENDPOINTS_FILE` seam is a test/ops override for rendering
 * `/operators` locally without a database (the same classification as `HOSTED_ENDPOINTS_FILE`); it is never set by the
 * deployed app and it is read-only.
 */

const FIELDS = [
  "slug",
  "service_name",
  "endpoint_url",
  "method",
  "price_micro_usd",
  "pay_to",
  "networks",
  "tags",
  "example_url",
  "description",
  "parameters",
  "response_format",
  "response_example",
  "rate_limit",
  "source_url",
  "created_at",
  "probe_status",
  "probe_at",
  "probe_challenged",
  "probe_pay_to",
  "probe_network",
  "probe_amount_atomic",
  "probe_matched",
  "probe_detail",
].join(",");

export type ExternalRegistrySource = "supabase" | "file";

export type ExternalListResult =
  | { ok: true; rows: ExternalEndpoint[]; source: ExternalRegistrySource }
  | { ok: false; reason: "not_configured" | "unreadable" };

function fileOverride(): string | null {
  const path = process.env.EXTERNAL_ENDPOINTS_FILE?.trim();
  return path ? path : null;
}

function stringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "").map((entry) => entry.trim());
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        return stringList(JSON.parse(trimmed));
      } catch {
        return [];
      }
    }
    return trimmed.split(",").map((entry) => entry.trim()).filter(Boolean);
  }
  return [];
}

function optionalText(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function nullableInt(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw)) return raw;
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) return Number(raw);
  return null;
}

function normaliseRow(raw: unknown): ExternalEndpoint | null {
  if (raw === null || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const slug = typeof row.slug === "string" ? row.slug.trim().toLowerCase() : "";
  if (!/^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/.test(slug)) return null;
  const endpointUrl = typeof row.endpoint_url === "string" ? row.endpoint_url.trim() : "";
  if (!/^https?:\/\//i.test(endpointUrl)) return null;
  const price =
    typeof row.price_micro_usd === "number"
      ? row.price_micro_usd
      : typeof row.price_micro_usd === "string"
        ? Number(row.price_micro_usd)
        : NaN;
  if (!Number.isSafeInteger(price) || price <= 0) return null;
  const payTo = typeof row.pay_to === "string" ? row.pay_to.trim() : "";
  if (!payTo) return null;
  const networks = stringList(row.networks);
  if (networks.length === 0) return null;
  const methodRaw = typeof row.method === "string" ? row.method.trim().toUpperCase() : "GET";
  const method = ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(methodRaw) ? methodRaw : "GET";
  const probeStatus = nullableInt(row.probe_status);
  return {
    slug,
    service_name: optionalText(row.service_name),
    endpoint_url: endpointUrl,
    method: method as ExternalEndpoint["method"],
    price_micro_usd: price,
    pay_to: payTo,
    networks,
    tags: stringList(row.tags),
    example_url: optionalText(row.example_url) ?? endpointUrl,
    description: optionalText(row.description),
    parameters: optionalText(row.parameters),
    response_format: optionalText(row.response_format),
    response_example: optionalText(row.response_example),
    rate_limit: optionalText(row.rate_limit),
    source_url: optionalText(row.source_url),
    created_at: optionalText(row.created_at),
    probe_status: probeStatus,
    probe_at: optionalText(row.probe_at),
    probe_challenged: typeof row.probe_challenged === "boolean" ? row.probe_challenged : probeStatus === 402 ? null : false,
    probe_pay_to: optionalText(row.probe_pay_to),
    probe_network: optionalText(row.probe_network),
    probe_amount_atomic: optionalText(row.probe_amount_atomic),
    probe_matched: typeof row.probe_matched === "boolean" ? row.probe_matched : null,
    probe_detail: optionalText(row.probe_detail),
  };
}

interface FileShape {
  endpoints?: unknown[];
  external?: unknown[];
}

async function readFileRows(): Promise<ExternalEndpoint[] | null> {
  const path = fileOverride();
  if (!path) return null;
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    const raw = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as FileShape).external)
        ? ((parsed as FileShape).external as unknown[])
        : Array.isArray((parsed as FileShape).endpoints)
          ? ((parsed as FileShape).endpoints as unknown[])
          : [];
    return raw.map(normaliseRow).filter((row): row is ExternalEndpoint => row !== null);
  } catch {
    return null;
  }
}

export async function listExternalEndpoints(): Promise<ExternalListResult> {
  if (fileOverride()) {
    const rows = await readFileRows();
    return rows === null ? { ok: false, reason: "unreadable" } : { ok: true, rows, source: "file" };
  }
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };

  const rows = await selectRows<ExternalEndpoint>(
    "registered_endpoints",
    `select=${FIELDS}&order=created_at.desc&limit=200`,
  );
  if (rows === null) return { ok: false, reason: "unreadable" };
  return {
    ok: true,
    rows: rows.map(normaliseRow).filter((row): row is ExternalEndpoint => row !== null),
    source: "supabase",
  };
}

export async function saveExternalEndpoint(row: ExternalEndpoint): Promise<ExternalEndpoint | null> {
  if (!isSupabaseConfigured()) return null;
  const saved = await upsertRow<ExternalEndpoint>(
    "registered_endpoints",
    {
      slug: row.slug,
      service_name: row.service_name,
      endpoint_url: row.endpoint_url,
      method: row.method,
      price_micro_usd: row.price_micro_usd,
      pay_to: row.pay_to,
      networks: row.networks,
      tags: row.tags,
      example_url: row.example_url,
      description: row.description,
      parameters: row.parameters,
      response_format: row.response_format,
      response_example: row.response_example,
      rate_limit: row.rate_limit,
      source_url: row.source_url,
      created_at: row.created_at,
      probe_status: row.probe_status,
      probe_at: row.probe_at,
      probe_challenged: row.probe_challenged,
      probe_pay_to: row.probe_pay_to,
      probe_network: row.probe_network,
      probe_amount_atomic: row.probe_amount_atomic,
      probe_matched: row.probe_matched,
      probe_detail: row.probe_detail,
    },
    "slug",
  );
  if (!saved) return null;
  return normaliseRow(saved);
}

import "server-only";

import { readFile } from "node:fs/promises";

import { HOSTED_NETWORK, isPrivateRail, type HostedEndpoint, type PrivateRail } from "./hosted-endpoints";
import { listActiveTakedowns } from "./mint/takedown-store";
import { asCount } from "./numeric";
import { isMintKind } from "./mint/kind";
import { isSupabaseConfigured, selectRows } from "./supabase";

/**
 * Where hosted-endpoint rows come from.
 *
 * Production is Supabase, through the same PostgREST helpers the rest of the console uses. The table is
 * `public.hosted_endpoints`; the DDL lives in `supabase/migrations/` and is applied by hand (the repo deliberately
 * does not track migrations — `scripts/check-migrations-private.mjs` enforces that operator decision).
 *
 * **The file source is a test/ops seam, not a second production store.** When `HOSTED_ENDPOINTS_FILE` is set the
 * registry is read from that JSON file instead of Supabase, which is how a local build renders `/operators` and how a
 * route test gets a registered slug without a database. It is never set by the deployed app, and the page still says
 * which source answered. Adding it to the env checker's internal allowlist is the honest classification: a reader
 * cannot supply it to a deployed process, so documenting it as a setting would claim a knob nobody can use.
 */

const FIELDS =
  "slug,price_micro_usd::text,handler,pay_to,network,created_at,source_url,source_provenance,data_kind,price_basis";

export type HostedRegistrySource = "supabase" | "file";

export type HostedListResult =
  | { ok: true; rows: HostedEndpoint[]; source: HostedRegistrySource }
  | { ok: false; reason: "not_configured" | "unreadable" };

export type HostedReadResult =
  | { ok: true; endpoint: HostedEndpoint | null; source: HostedRegistrySource }
  | { ok: false; reason: "not_configured" | "unreadable" };

function fileOverride(): string | null {
  const path = process.env.HOSTED_ENDPOINTS_FILE?.trim();
  return path ? path : null;
}

/**
 * Rows come from PostgREST (`price_micro_usd::text`) or a JSON fixture file, where a numeric column can arrive as
 * either shape. Anything that does not carry every field is dropped with the row's identity, rather than rendered
 * with blanks: an unknown payout address is not a $0.00 price.
 */
function normaliseRow(raw: unknown): HostedEndpoint | null {
  if (raw === null || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const price = asCount(row.price_micro_usd);
  if (typeof row.slug !== "string" || !row.slug) return null;
  if (price === null || price <= 0) return null;
  if (typeof row.handler !== "string" || !row.handler) return null;
  if (typeof row.pay_to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(row.pay_to)) return null;
  const network = typeof row.network === "string" && row.network ? row.network : HOSTED_NETWORK;
  const dataKind = isMintKind(row.data_kind) ? row.data_kind : null;
  const priceBasis = typeof row.price_basis === "string" && row.price_basis.trim() ? row.price_basis : null;
  const privateRail = isPrivateRail(row.private_rail) ? row.private_rail : null;
  return {
    slug: row.slug,
    price_micro_usd: price,
    handler: row.handler,
    pay_to: row.pay_to,
    network,
    created_at: typeof row.created_at === "string" ? row.created_at : null,
    source_url: typeof row.source_url === "string" && row.source_url ? row.source_url : null,
    source_provenance: typeof row.source_provenance === "string" && row.source_provenance ? row.source_provenance : null,
    data_kind: dataKind,
    price_basis: priceBasis,
    private_rail: privateRail,
  };
}

interface FileShape {
  endpoints?: unknown[];
}

async function readFileRows(): Promise<HostedEndpoint[] | null> {
  const path = fileOverride();
  if (!path) return null;
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    const raw = Array.isArray(parsed) ? parsed : ((parsed as FileShape).endpoints ?? []);
    return raw.map(normaliseRow).filter((row): row is HostedEndpoint => row !== null);
  } catch {
    return null;
  }
}

/**
 * #1287: `private_rail` is an additive column applied by hand, so it is read in a second best-effort query rather
 * than in FIELDS. A database that has not applied the DDL answers 400/42703, `selectRows` returns null, and every
 * row reads as the standard rail instead of making the whole registry unreadable.
 */
async function privateRails(query: string): Promise<Map<string, PrivateRail>> {
  const rows = await selectRows<Record<string, unknown>>("hosted_endpoints", query);
  const map = new Map<string, PrivateRail>();
  if (rows === null) return map;
  for (const row of rows) {
    if (typeof row.slug === "string" && isPrivateRail(row.private_rail)) map.set(row.slug, row.private_rail);
  }
  return map;
}

export async function listHostedEndpoints(): Promise<HostedListResult> {
  let rows: HostedEndpoint[];
  let source: HostedRegistrySource;
  if (fileOverride()) {
    const fileRows = await readFileRows();
    if (fileRows === null) return { ok: false, reason: "unreadable" };
    rows = fileRows;
    source = "file";
  } else {
    if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };
    const liveRows = await selectRows<Record<string, unknown>>(
      "hosted_endpoints",
      `select=${FIELDS}&order=created_at.desc&limit=200`,
    );
    if (liveRows === null) return { ok: false, reason: "unreadable" };
    const rails = await privateRails("select=slug,private_rail&limit=200");
    rows = liveRows
      .map((row) => normaliseRow({ ...row, private_rail: rails.get(String(row.slug)) ?? null }))
      .filter((row): row is HostedEndpoint => row !== null);
    source = "supabase";
  }

  /**
   * #1243: a suspended endpoint is removed from the public listing as well as answering 451 at its own URL. The
   * takedown row is the source of truth, so suspension does not touch any other endpoint's row. If the register
   * cannot be read, the listing fails closed rather than showing a suspended endpoint as available.
   */
  const active = await listActiveTakedowns();
  if (!active.ok) return { ok: false, reason: active.reason === "not_configured" ? "not_configured" : "unreadable" };
  return { ok: true, rows: rows.filter((row) => !active.bySlug.has(row.slug)), source };
}

export async function readHostedEndpoint(slug: string): Promise<HostedReadResult> {
  const wanted = slug.trim().toLowerCase();
  const source: HostedRegistrySource = fileOverride() ? "file" : "supabase";
  if (!/^[a-z0-9-]{1,64}$/.test(wanted)) return { ok: true, endpoint: null, source };

  if (fileOverride()) {
    const rows = await readFileRows();
    if (rows === null) return { ok: false, reason: "unreadable" };
    return { ok: true, endpoint: rows.find((row) => row.slug === wanted) ?? null, source: "file" };
  }
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };

  const rows = await selectRows<Record<string, unknown>>(
    "hosted_endpoints",
    `select=${FIELDS}&slug=eq.${encodeURIComponent(wanted)}&limit=1`,
  );
  if (rows === null) return { ok: false, reason: "unreadable" };
  const rails = await privateRails(`select=slug,private_rail&slug=eq.${encodeURIComponent(wanted)}&limit=1`);
  return {
    ok: true,
    endpoint:
      rows
        .map((row) => normaliseRow({ ...row, private_rail: rails.get(String(row.slug)) ?? null }))
        .find((row) => row !== null) ?? null,
    source: "supabase",
  };
}

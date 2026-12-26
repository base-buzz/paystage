/**
 * Storage for the one-tap standing approval (#1179): pending requests and the spend ledger the
 * rolling cap is computed from.
 *
 * These are separate seams from `MandateStore` on purpose. The mandate store already has a contract
 * (`get` strips payees and spend history) and every existing test implements it; widening it would
 * risk the public projection. A request is a short-lived capability that has not yet become a
 * mandate, and a spend is an append-only row that belongs to a mandate serial. Neither is part of
 * the public read.
 *
 * Every failure is an outage, never an empty answer: "no request" and "could not read" are different
 * and the routes map them to 404 and 503 respectively.
 */

import type { MandateStorageEnv } from "./mandate-store.js";
import type { SellerBoardRow } from "./seller-row.js";

export const MANDATE_REQUEST_ID_PREFIX = "mreq_";
export const MANDATE_REQUEST_ID_RE = /^mreq_[A-Za-z0-9_-]{22,64}$/;

/** 128 random bits, URL-safe. This id is the approval/revoke capability, so it must not be guessable. */
export function generateRequestId(cryptoImpl: Crypto = crypto): string {
  const bytes = new Uint8Array(16);
  cryptoImpl.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `${MANDATE_REQUEST_ID_PREFIX}${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

export type MandateRequestStatus = "pending" | "approved" | "denied" | "revoked";

export interface MandateRequestRecord {
  id: string;
  status: MandateRequestStatus;
  created_at: string;
  /** The approval link stops working at this instant (not the mandate's expiry). */
  expires_at: string;
  purpose: string;
  counterparty: string;
  counterparty_host: string | null;
  payee: string;
  amount: string;
  cap: string;
  period_seconds: number;
  agent: string;
  principal: string;
  seller: SellerBoardRow;
  mandate_serial: string | null;
  mandate_issued_at: string | null;
  mandate_expires_at: string | null;
  approved_at: string | null;
  revoked_at: string | null;
}

export interface MandateRequestStore {
  create(record: MandateRequestRecord): Promise<void>;
  get(id: string): Promise<MandateRequestRecord | null>;
  update(record: MandateRequestRecord): Promise<void>;
}

/** One settled purchase under a mandate. `amount` is atomic units (USDC, 6 decimals) as a string. */
export interface MandateSpendEntry {
  amount: string;
  /** ISO 8601 instant the purchase settled. */
  at: string;
  payee?: string;
}

export interface MandateSpendStore {
  /** Spends for one serial, optionally only those after `since` (strictly newer). */
  list(serial: string, since?: Date): Promise<MandateSpendEntry[]>;
  record(serial: string, entry: MandateSpendEntry): Promise<void>;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function headers(key: string): Record<string, string> {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asRequestRecord(value: unknown): MandateRequestRecord {
  if (!isRecord(value)) throw new Error("mandate request row is not an object");
  if (typeof value.id !== "string" || !MANDATE_REQUEST_ID_RE.test(value.id)) {
    throw new Error("mandate request row has no valid id");
  }
  if (
    value.status !== "pending" &&
    value.status !== "approved" &&
    value.status !== "denied" &&
    value.status !== "revoked"
  ) {
    throw new Error("mandate request row has an unknown status");
  }
  if (typeof value.created_at !== "string" || Number.isNaN(Date.parse(value.created_at))) {
    throw new Error("mandate request row has no parseable created_at");
  }
  if (typeof value.expires_at !== "string" || Number.isNaN(Date.parse(value.expires_at))) {
    throw new Error("mandate request row has no parseable expires_at");
  }
  return value as unknown as MandateRequestRecord;
}

/** In-memory store for tests and local screenshots; same shape and failure behaviour as the adapter. */
export function createMemoryMandateRequestStore(seed: MandateRequestRecord[] = []): MandateRequestStore {
  const rows = new Map<string, MandateRequestRecord>();
  for (const row of seed) rows.set(row.id, structuredClone(row));
  return {
    async create(record) {
      if (rows.has(record.id)) throw new Error(`mandate request ${record.id} already exists`);
      rows.set(record.id, structuredClone(record));
    },
    async get(id) {
      const row = rows.get(id);
      return row === undefined ? null : structuredClone(row);
    },
    async update(record) {
      if (!rows.has(record.id)) throw new Error(`no mandate request ${record.id}`);
      rows.set(record.id, structuredClone(record));
    },
  };
}

export function createMemoryMandateSpendStore(seed: Record<string, MandateSpendEntry[]> = {}): MandateSpendStore {
  const rows = new Map<string, MandateSpendEntry[]>();
  for (const [serial, entries] of Object.entries(seed)) {
    rows.set(serial, entries.map((entry) => ({ ...entry })));
  }
  const all = (serial: string): MandateSpendEntry[] => {
    let entries = rows.get(serial);
    if (entries === undefined) {
      entries = [];
      rows.set(serial, entries);
    }
    return entries;
  };
  return {
    async list(serial, since) {
      const cutoff = since === undefined ? null : since.getTime();
      return all(serial)
        .filter((entry) => {
          if (cutoff === null) return true;
          const at = Date.parse(entry.at);
          return Number.isNaN(at) || at > cutoff;
        })
        .map((entry) => ({ ...entry }));
    },
    async record(serial, entry) {
      all(serial).push({ ...entry });
    },
  };
}

/** Supabase REST adapter for `public.mandate_requests` (see sql/mandate_requests.sql). */
export function supabaseMandateRequestStore(env: MandateStorageEnv): MandateRequestStore | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/mandate_requests`;

  return {
    async create(record) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { ...headers(key), "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ id: record.id, record }),
      });
      if (!res.ok) throw new Error(`mandate request insert failed (HTTP ${res.status})`);
    },
    async get(id) {
      const query = `?id=eq.${encodeURIComponent(id)}&select=record&limit=1`;
      const res = await fetch(`${endpoint}${query}`, { headers: { ...headers(key), Prefer: "count=none" } });
      if (!res.ok) throw new Error(`mandate request read failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("mandate request read returned a non-array body");
      if (rows.length === 0) return null;
      const row = rows[0];
      if (!isRecord(row)) throw new Error("mandate request row is not an object");
      return asRequestRecord(row.record);
    },
    async update(record) {
      const query = `?id=eq.${encodeURIComponent(record.id)}&select=id`;
      const res = await fetch(`${endpoint}${query}`, {
        method: "PATCH",
        headers: { ...headers(key), "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({ record, updated_at: new Date().toISOString() }),
      });
      if (!res.ok) throw new Error(`mandate request update failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error(`no mandate request ${record.id} to update`);
      }
    },
  };
}

/** Supabase REST adapter for `public.mandate_spends` (see sql/mandate_spends.sql). */
export function supabaseMandateSpendStore(env: MandateStorageEnv): MandateSpendStore | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/mandate_spends`;

  return {
    async list(serial, since) {
      const sinceFilter = since === undefined ? "" : `&at=gt.${encodeURIComponent(since.toISOString())}`;
      const query =
        `?serial=eq.${encodeURIComponent(serial)}${sinceFilter}` +
        "&select=amount,at,payee&order=at.desc&limit=10000";
      const res = await fetch(`${endpoint}${query}`, { headers: { ...headers(key), Prefer: "count=none" } });
      if (!res.ok) throw new Error(`mandate spend read failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("mandate spend read returned a non-array body");
      return rows.map((row) => {
        if (!isRecord(row) || typeof row.amount !== "string" || typeof row.at !== "string") {
          throw new Error("mandate spend row is malformed");
        }
        return {
          amount: row.amount,
          at: row.at,
          ...(typeof row.payee === "string" ? { payee: row.payee } : {}),
        };
      });
    },
    async record(serial, entry) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { ...headers(key), "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({
          serial,
          amount: entry.amount,
          at: entry.at,
          ...(entry.payee === undefined ? {} : { payee: entry.payee }),
        }),
      });
      if (!res.ok) throw new Error(`mandate spend insert failed (HTTP ${res.status})`);
    },
  };
}

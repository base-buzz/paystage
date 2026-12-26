/**
 * Read side for payee observations (#310).
 *
 * The classifier in `@paystage/policy` is pure and takes observations; this module is the only place
 * that knows where stored observations live. It is deliberately read-only: collecting a wallet's code,
 * age, activity, holdings and flags is a separate job (recorded as a follow-up), and putting a collector
 * inside the route would make the endpoint fetch the network and invent freshness it does not have.
 *
 * A row is one source's observation of one field at one time. `value` is JSON because the fields are
 * deliberately different types (booleans, counts, dates, an asset name), and flattening them into a
 * single number is exactly the aggregate this item forbids.
 *
 * Storage is server-side only: `payee_observations` has RLS enabled with no policy, like probe_runs.
 */

export interface PayeeObservationRow {
  /** Which source said it, e.g. "base-rpc eth_getCode" or "GoPlus address_security". */
  source: string;
  /** When the source was read. ISO 8601 from the collector. */
  observed_at: string;
  /** One of the fields the classifier recognises. */
  field: string;
  /** The observed value, in the shape that field defines. */
  value: unknown;
  /**
   * Base block height the observation snapshot was pinned to (#1277). Optional because rows written
   * before the pinned-block collector carry no height; the paid wallet route refuses to sell an
   * unpinned snapshot rather than inventing one.
   */
  block_number?: number;
}

export interface PayeeObservationStore {
  /** Rows for one canonical (lowercase) address. An empty array is a real answer; a throw is not. */
  list(address: string): Promise<PayeeObservationRow[]>;
  /**
   * Store-level newest `observed_at` across every address, or null when the store holds no rows yet.
   * This is the freshness clock for the store; it is not a judgement about one address.
   */
  lastCollectedAt(): Promise<string | null>;
}

export interface PayeeObservationStorageEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

/** CAIP-agnostic EVM address. The route validates too; this is the store's last guard before a query. */
export const EVM_ADDRESS_RE = /^0x[0-9a-f]{40}$/;

/**
 * The non-EVM payee shapes the store also serves (#1734). Stellar is checked before Solana because a
 * `G…` Stellar key is also valid base58. These are shapes, not existence checks: whether the account
 * exists on chain is what the collector's observations say, and a shape that is wrong is simply not one.
 */
export const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const STELLAR_ADDRESS_RE = /^G[A-Z2-7]{55}$/;

export type PayeeChain = "evm" | "solana" | "stellar";

/** Classify a payee address by shape, or null when it is not an address we serve. */
export function payeeChainOf(address: string): PayeeChain | null {
  const raw = String(address ?? "").trim();
  if (EVM_ADDRESS_RE.test(raw.toLowerCase())) return "evm";
  if (STELLAR_ADDRESS_RE.test(raw)) return "stellar";
  if (SOLANA_ADDRESS_RE.test(raw)) return "solana";
  return null;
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

/** A Supabase REST-backed read store, or undefined when this deployment has no storage configured. */
export function supabasePayeeObservationStore(
  env: PayeeObservationStorageEnv,
): PayeeObservationStore | undefined {
  const rawUrl = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const endpoint = `${rawUrl.replace(/\/+$/, "")}/rest/v1/payee_observations`;

  return {
    async list(address: string): Promise<PayeeObservationRow[]> {
      const normalised = payeeChainOf(address) === "evm" ? address.toLowerCase() : address.trim();
      if (payeeChainOf(normalised) === null) return [];
      /**
       * `select=*` rather than a column list: `block_number` is added by a hand-applied migration
       * (#1277, apps/hosted/sql/payee_observations_block_number.sql), and an older deployment's
       * `/wallets` read must keep working while a newer one carries the pinned height. The route
       * still reads only the fields the classifier recognises; an absent column is an absent height,
       * not a read failure.
       */
      const query =
        `?address=eq.${encodeURIComponent(normalised)}` +
        "&select=*" +
        "&order=observed_at.asc,source.asc,field.asc" +
        "&limit=1000";
      const res = await fetch(`${endpoint}${query}`, {
        headers: { ...headers(key), Prefer: "count=none" },
      });
      if (!res.ok) {
        // Status only: a PostgREST error body can echo row values, and this route is public.
        throw new Error(`payee observation read failed (HTTP ${res.status})`);
      }
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) {
        throw new Error("payee observation read returned a non-array body");
      }
      return rows.map((raw) => {
        const row = raw as Record<string, unknown>;
        const out: PayeeObservationRow = {
          source: row.source as string,
          observed_at: row.observed_at as string,
          field: row.field as string,
          value: row.value,
        };
        const block = typeof row.block_number === "number"
          ? row.block_number
          : typeof row.block_number === "string" && /^\d+$/.test(row.block_number)
            ? Number(row.block_number)
            : undefined;
        if (block !== undefined && Number.isSafeInteger(block) && block > 0) out.block_number = block;
        return out;
      });
    },
    async lastCollectedAt(): Promise<string | null> {
      const query = "?select=observed_at&order=observed_at.desc&limit=1";
      const res = await fetch(`${endpoint}${query}`, {
        headers: { ...headers(key), Prefer: "count=none" },
      });
      if (!res.ok) {
        throw new Error(`payee collection time read failed (HTTP ${res.status})`);
      }
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) {
        throw new Error("payee collection time read returned a non-array body");
      }
      const value = (rows[0] as { observed_at?: unknown } | undefined)?.observed_at;
      return typeof value === "string" && value.trim() !== "" ? value : null;
    },
  };
}

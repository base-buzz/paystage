/**
 * The separated records behind the private rail (#1287).
 *
 * The privacy property lives in the row shapes:
 *
 *   * a **deposit** row has the USDC tx, payer and amount that bought an issuance, and no token hash, nullifier or
 *     secret column;
 *   * a **spend** row has the token nullifier (a hash), rail, endpoint slug and time, and no tx, payer, deposit id or
 *     IP column.
 *
 * The two tables cannot be joined directly. What remains visible is timing and, for Cashu, proof denominations —
 * stated on the privacy page rather than hidden here. A replay is refused by the spend primary key.
 *
 * Local tests and a single process use the in-memory store. A deployment with `NEXT_PUBLIC_SUPABASE_URL` and
 * `SUPABASE_SERVICE_ROLE_KEY` uses the shared tables in `apps/console/sql/private_rail.sql`; if those tables are
 * missing or unreachable the store fails closed (`store_unavailable`) so a private call is refused rather than
 * served twice.
 */
import { randomUUID } from "node:crypto";

export type PrivateRail = "privacy-pass" | "cashu";

export interface PrivateRailSpendInput {
  nullifier: string;
  rail: PrivateRail;
  endpoint_slug: string;
}

export interface PrivateRailSpend extends PrivateRailSpendInput {
  redeemed_at: string;
}

export interface PrivateRailDeposit {
  deposit_id: string;
  rail: PrivateRail;
  endpoint_slug: string | null;
  amount_micro_usd: number;
  transaction: string | null;
  payer: string | null;
  issued_at: string;
}

export type MarkSpentResult =
  | { ok: true }
  | { ok: false; reason: "already_spent" | "store_unavailable"; detail: string };

export type RecordDepositResult = { ok: true; deposit: PrivateRailDeposit } | { ok: false; reason: string };

export interface PrivateRailStore {
  markSpent(records: PrivateRailSpendInput[], at?: string): Promise<MarkSpentResult>;
  recordDeposit(
    record: Omit<PrivateRailDeposit, "deposit_id" | "issued_at"> & { deposit_id?: string; issued_at?: string },
  ): Promise<RecordDepositResult>;
  listSpends(): Promise<PrivateRailSpend[]>;
  listDeposits(): Promise<PrivateRailDeposit[]>;
}

export class MemoryPrivateRailStore implements PrivateRailStore {
  readonly spends: PrivateRailSpend[] = [];
  readonly deposits: PrivateRailDeposit[] = [];

  async markSpent(records: PrivateRailSpendInput[], at: string = new Date().toISOString()): Promise<MarkSpentResult> {
    if (records.length === 0) return { ok: false, reason: "store_unavailable", detail: "no nullifier was supplied" };
    const existing = new Set(this.spends.map((row) => row.nullifier));
    const seen = new Set<string>();
    for (const record of records) {
      if (existing.has(record.nullifier) || seen.has(record.nullifier)) {
        return { ok: false, reason: "already_spent", detail: "this token has already been spent" };
      }
      seen.add(record.nullifier);
    }
    for (const record of records) this.spends.push({ ...record, redeemed_at: at });
    return { ok: true };
  }

  async recordDeposit(
    record: Omit<PrivateRailDeposit, "deposit_id" | "issued_at"> & { deposit_id?: string; issued_at?: string },
  ): Promise<RecordDepositResult> {
    const deposit: PrivateRailDeposit = {
      deposit_id: record.deposit_id ?? randomUUID(),
      rail: record.rail,
      endpoint_slug: record.endpoint_slug,
      amount_micro_usd: record.amount_micro_usd,
      transaction: record.transaction,
      payer: record.payer,
      issued_at: record.issued_at ?? new Date().toISOString(),
    };
    this.deposits.push(deposit);
    return { ok: true, deposit };
  }

  async listSpends(): Promise<PrivateRailSpend[]> {
    return this.spends.map((row) => ({ ...row }));
  }

  async listDeposits(): Promise<PrivateRailDeposit[]> {
    return this.deposits.map((row) => ({ ...row }));
  }
}

class SupabasePrivateRailStore implements PrivateRailStore {
  constructor(
    private readonly url: string,
    private readonly key: string,
  ) {}

  private endpoint(table: string): string {
    return `${this.url.replace(/\/$/, "")}/rest/v1/${table}`;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.key,
      Authorization: `Bearer ${this.key}`,
      "Content-Type": "application/json",
      ...extra,
    };
  }

  async markSpent(records: PrivateRailSpendInput[], at: string = new Date().toISOString()): Promise<MarkSpentResult> {
    if (records.length === 0) return { ok: false, reason: "store_unavailable", detail: "no nullifier was supplied" };
    try {
      const res = await fetch(this.endpoint("private_rail_spends"), {
        method: "POST",
        headers: this.headers({ Prefer: "return=minimal" }),
        body: JSON.stringify(records.map((record) => ({ ...record, redeemed_at: at }))),
        cache: "no-store",
      });
      if (res.status === 409) {
        return { ok: false, reason: "already_spent", detail: "this token has already been spent" };
      }
      if (!res.ok) {
        return {
          ok: false,
          reason: "store_unavailable",
          detail: `the private spend record was rejected (HTTP ${res.status}); refusing rather than risking a replay`,
        };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "store_unavailable", detail: "the private spend record could not be written" };
    }
  }

  async recordDeposit(
    record: Omit<PrivateRailDeposit, "deposit_id" | "issued_at"> & { deposit_id?: string; issued_at?: string },
  ): Promise<RecordDepositResult> {
    const deposit: PrivateRailDeposit = {
      deposit_id: record.deposit_id ?? randomUUID(),
      rail: record.rail,
      endpoint_slug: record.endpoint_slug,
      amount_micro_usd: record.amount_micro_usd,
      transaction: record.transaction,
      payer: record.payer,
      issued_at: record.issued_at ?? new Date().toISOString(),
    };
    try {
      const res = await fetch(this.endpoint("private_rail_deposits"), {
        method: "POST",
        headers: this.headers({ Prefer: "return=minimal" }),
        body: JSON.stringify(deposit),
        cache: "no-store",
      });
      if (!res.ok) return { ok: false, reason: `http_${res.status}` };
      return { ok: true, deposit };
    } catch {
      return { ok: false, reason: "unreachable" };
    }
  }

  async listSpends(): Promise<PrivateRailSpend[]> {
    try {
      const res = await fetch(`${this.endpoint("private_rail_spends")}?select=*`, {
        headers: this.headers(),
        cache: "no-store",
      });
      return res.ok ? ((await res.json()) as PrivateRailSpend[]) : [];
    } catch {
      return [];
    }
  }

  async listDeposits(): Promise<PrivateRailDeposit[]> {
    try {
      const res = await fetch(`${this.endpoint("private_rail_deposits")}?select=*`, {
        headers: this.headers(),
        cache: "no-store",
      });
      return res.ok ? ((await res.json()) as PrivateRailDeposit[]) : [];
    } catch {
      return [];
    }
  }
}

let memoryStore: MemoryPrivateRailStore | null = null;
let supabaseStore: SupabasePrivateRailStore | null = null;

/** The store a deployment uses: shared Supabase tables when configured, otherwise the process-local store. */
export function getPrivateRailStore(): PrivateRailStore {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (url && key) {
    supabaseStore ??= new SupabasePrivateRailStore(url, key);
    return supabaseStore;
  }
  memoryStore ??= new MemoryPrivateRailStore();
  return memoryStore;
}

/** Test seam: wipe the in-memory store and any cached Supabase client between cases. */
export function resetPrivateRailStoreForTests(): void {
  memoryStore = new MemoryPrivateRailStore();
  supabaseStore = null;
}

export function getMemoryPrivateRailStoreForTests(): MemoryPrivateRailStore {
  if (!memoryStore) memoryStore = new MemoryPrivateRailStore();
  return memoryStore;
}

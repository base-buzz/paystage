/**
 * Per-pass spend ledgers (#997 / #1319).
 *
 * The in-memory ledger is for tests and one-shot processes. The file ledger is the one that
 * proves `c_cum-03`: a fresh guard process constructed over the same file still sees every
 * charge already made, so a restart cannot manufacture a fresh budget.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PassLedger, PassLedgerEntry, PassQuoteDetails } from "./pass.js";

export interface MemoryPassLedger extends PassLedger {
  /** Every recorded entry, in order; exposed for assertions and the dashboard half. */
  readonly entries: PassLedgerEntry[];
}

/** An in-memory ledger. Not persistent — use `createFilePassLedger` when a restart matters. */
export function createMemoryPassLedger(initial: readonly PassLedgerEntry[] = []): MemoryPassLedger {
  const entries: PassLedgerEntry[] = initial.map((entry) => ({ ...entry }));
  return {
    entries,
    list(passId: string): readonly PassLedgerEntry[] {
      return entries.filter((entry) => entry.passId === passId).map((entry) => ({ ...entry }));
    },
    append(entry: PassLedgerEntry): void {
      entries.push({ ...entry });
    },
  };
}

/** Read the optional 402 quote join; a malformed value is dropped rather than trusted (#1904). */
function parseQuote(value: unknown): PassQuoteDetails | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.amountAtomic !== "string" || !/^\d+$/.test(raw.amountAtomic)) return undefined;
  return {
    amountAtomic: raw.amountAtomic,
    ...(typeof raw.payee === "string" ? { payee: raw.payee } : {}),
    ...(typeof raw.resource === "string" ? { resource: raw.resource } : {}),
    ...(typeof raw.network === "string" ? { network: raw.network } : {}),
    ...(typeof raw.asset === "string" ? { asset: raw.asset } : {}),
    ...(typeof raw.scheme === "string" ? { scheme: raw.scheme } : {}),
    ...(typeof raw.x402Version === "number" && Number.isFinite(raw.x402Version)
      ? { x402Version: raw.x402Version }
      : {}),
  };
}

function parseLine(line: string, filePath: string, lineNumber: number): PassLedgerEntry {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new Error(`${filePath}:${lineNumber}: ledger line is not JSON`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${filePath}:${lineNumber}: ledger line is not an object`);
  }
  const entry = parsed as Partial<PassLedgerEntry>;
  if (typeof entry.passId !== "string" || entry.passId === "") {
    throw new Error(`${filePath}:${lineNumber}: ledger line has no passId`);
  }
  if (typeof entry.at !== "string" || !Number.isFinite(Date.parse(entry.at))) {
    throw new Error(`${filePath}:${lineNumber}: ledger line has no parseable at`);
  }
  if (typeof entry.amountAtomic !== "string" || !/^\d+$/.test(entry.amountAtomic)) {
    throw new Error(`${filePath}:${lineNumber}: ledger line has no atomic amount`);
  }
  if (entry.outcome !== undefined && entry.outcome !== "allowed" && entry.outcome !== "refused") {
    throw new Error(`${filePath}:${lineNumber}: ledger line has an unknown outcome`);
  }
  return entry as PassLedgerEntry;
}

/**
 * An append-only JSONL ledger on disk. Every call reads the file, so a new instance (a new
 * process, a restart) sees the same history. A corrupt line fails closed by throwing, which
 * the guard turns into `pass.ledger_unavailable` — never into "no spend".
 */
export function createFilePassLedger(filePath: string): PassLedger {
  const readAll = (): PassLedgerEntry[] => {
    if (!existsSync(filePath)) return [];
    const text = readFileSync(filePath, "utf8");
    const lines = text.split("\n");
    const entries: PassLedgerEntry[] = [];
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]!.trim();
      if (!line) continue;
      entries.push(parseLine(line, filePath, index + 1));
    }
    return entries;
  };

  return {
    list(passId: string): readonly PassLedgerEntry[] {
      return readAll().filter((entry) => entry.passId === passId);
    },
    append(entry: PassLedgerEntry): void {
      mkdirSync(dirname(filePath), { recursive: true });
      appendFileSync(filePath, `${JSON.stringify(entry)}\n`, { encoding: "utf8" });
    },
  };
}

export interface SupabasePassLedgerOptions {
  url: string;
  key: string;
  table?: string;
  fetchImpl?: typeof fetch;
  limit?: number;
}

interface LedgerRow {
  pass_id?: unknown;
  at?: unknown;
  amount_atomic?: unknown;
  outcome?: unknown;
  payee?: unknown;
  network?: unknown;
  asset?: unknown;
  rule?: unknown;
  request_id?: unknown;
  tx?: unknown;
  quote?: unknown;
}

const LEDGER_SELECT = "pass_id,at,amount_atomic,outcome,payee,network,asset,rule,request_id,tx";

/**
 * A Supabase/PostgREST-backed ledger over `vouchguard_pass_ledger`. Unlike a process-local map it
 * is shared by every guard instance, so a restart or another machine sees the same spend. Reads and
 * writes fail by throwing, which the guard turns into `pass.ledger_unavailable`.
 */
export function createSupabasePassLedger(options: SupabasePassLedgerOptions): PassLedger {
  const base = `${options.url.replace(/\/+$/, "")}/rest/v1/${options.table ?? "vouchguard_pass_ledger"}`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = {
    apikey: options.key,
    Authorization: `Bearer ${options.key}`,
    Accept: "application/json",
  };

  return {
    async list(passId: string): Promise<readonly PassLedgerEntry[]> {
      const read = async (select: string): Promise<Response> => {
        const params = new URLSearchParams({
          select,
          pass_id: `eq.${passId}`,
          order: "at.asc",
          limit: String(options.limit ?? 1000),
        });
        return fetchImpl(`${base}?${params.toString()}`, { headers, cache: "no-store" });
      };
      // #1904: `quote` is additive. A table that has not had apps/vouchguard/sql/pass_ledger_quote.sql
      // applied still reads, just without the join; any other failure stays a failure.
      let res = await read(`${LEDGER_SELECT},quote`);
      if (!res.ok && res.status === 400) res = await read(LEDGER_SELECT);
      if (!res.ok) throw new Error(`pass ledger read failed (HTTP ${res.status})`);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) throw new Error("pass ledger read returned a non-array body");
      return rows.map((raw) => {
        const row = raw as LedgerRow;
        if (
          typeof row.pass_id !== "string" ||
          typeof row.at !== "string" ||
          typeof row.amount_atomic !== "string" ||
          (row.outcome !== "allowed" && row.outcome !== "refused")
        ) {
          throw new Error("pass ledger row is missing required fields");
        }
        const quote = parseQuote(row.quote);
        return {
          passId: row.pass_id,
          at: row.at,
          amountAtomic: row.amount_atomic,
          outcome: row.outcome,
          ...(typeof row.payee === "string" ? { payee: row.payee } : {}),
          ...(typeof row.network === "string" ? { network: row.network } : {}),
          ...(typeof row.asset === "string" ? { asset: row.asset } : {}),
          ...(typeof row.rule === "string" ? { rule: row.rule } : {}),
          ...(typeof row.request_id === "string" ? { requestId: row.request_id } : {}),
          ...(typeof row.tx === "string" ? { tx: row.tx } : {}),
          ...(quote === undefined ? {} : { quote }),
        };
      });
    },
    async append(entry: PassLedgerEntry): Promise<void> {
      const baseBody = {
        pass_id: entry.passId,
        at: entry.at,
        amount_atomic: entry.amountAtomic,
        outcome: entry.outcome ?? "allowed",
        payee: entry.payee ?? null,
        network: entry.network ?? null,
        asset: entry.asset ?? null,
        rule: entry.rule ?? null,
        request_id: entry.requestId ?? null,
        tx: entry.tx ?? null,
      };
      const write = async (body: Record<string, unknown>): Promise<Response> =>
        fetchImpl(base, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json", Prefer: "return=minimal" },
          body: JSON.stringify(body),
          cache: "no-store",
        });
      let res = await write(entry.quote === undefined ? baseBody : { ...baseBody, quote: entry.quote });
      // Same additive-column tolerance as the read: an older table accepts the spend row without
      // the join rather than refusing a payment the ledger could otherwise account for.
      if (!res.ok && res.status === 400 && entry.quote !== undefined) res = await write(baseBody);
      if (!res.ok) throw new Error(`pass ledger write failed (HTTP ${res.status})`);
    },
  };
}

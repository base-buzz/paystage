/**
 * The per-attempt charge rows behind `GET /v1/mandate/:serial` (#1031).
 *
 * The guard already writes one `vouchguard_pass_ledger` line per payment attempt — allowed or refused,
 * with the rule that refused it (#1319/#997). A VouchGuard pass names the mandate serial it was issued
 * from (`vouchguard_passes.mandate_serial`), so the public mandate read can carry that pass's attempts
 * for the mandate's rolling window without inventing a second ledger.
 *
 * Three boundaries are load-bearing here:
 *
 *  1. **The public projection never carries a payer, a payee or an aggregate total.** The select list
 *     names only the five fields the answer exposes (`at`, `amount_atomic`, `outcome`, `rule`,
 *     `request_id`, `tx`); `payee` and `network` are not fetched. The amount is formatted per attempt,
 *     never summed.
 *  2. **The ledger lives in the VouchGuard Supabase project, not the hosted telemetry one.** Reads use
 *     `VOUCHGUARD_SUPABASE_URL` / `VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY`, matching the pass-state read
 *     (#1079). With no bindings configured the route says charges are unavailable rather than claiming
 *     a measured zero.
 *  3. **A read failure is an outage, not an empty history.** The store throws on a non-OK response or a
 *     malformed row; the route turns that into 503. Only a real pass with no rows in the window becomes
 *     the literal `no charges recorded`.
 */

export const MANDATE_CHARGES_NONE = "no charges recorded";
export const MANDATE_CHARGES_UNAVAILABLE = "charges unavailable — no charge store configured";

/** One attempt inside the mandate's rolling window. There is no payer and no window total here. */
export interface MandateCharge {
  /** This attempt's amount in whole USDC as a decimal string, e.g. "1.50". Never a sum. */
  amount: string;
  /** The request the attempt belongs to, when the guard recorded one. */
  request_id: string | null;
  /** The settlement transaction hash, when recorded; null otherwise. */
  tx_id: string | null;
  verdict: "allowed" | "refused";
  /** The stable rule id that refused this attempt (e.g. `pass.per_day_cap`); null when allowed. */
  rule: string | null;
}

/**
 * Per-attempt rows for the window, or the honest sentinel for "nothing recorded" / "no store".
 * Never an empty array: an empty array and a missing ledger look the same on the wire.
 */
export type MandateCharges =
  | readonly MandateCharge[]
  | typeof MANDATE_CHARGES_NONE
  | typeof MANDATE_CHARGES_UNAVAILABLE;

/**
 * The read-only seam for a mandate's charge history. `charges` returns the rows inside the window
 * (empty when the pass has no attempts there) and throws only for an outage or a corrupt store.
 */
export interface MandateChargeSource {
  charges(
    serial: string,
    window: { seconds: number; asOf: string },
  ): Promise<readonly MandateCharge[]> | readonly MandateCharge[];
}

export interface MandateChargeStorageEnv {
  VOUCHGUARD_SUPABASE_URL?: string;
  VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY?: string;
}

function nonEmpty(value: string | undefined | null): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Format an atomic USDC amount (6 decimals) as whole USDC, keeping at least two decimals. */
export function usdcFromAtomic(raw: string): string {
  if (!/^\d+$/.test(raw)) throw new Error(`pass ledger amount_atomic is not an integer: ${JSON.stringify(raw)}`);
  const amount = BigInt(raw);
  const factor = 1_000_000n;
  const whole = amount / factor;
  let fraction = (amount % factor).toString().padStart(6, "0").replace(/0+$/, "");
  if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
  return `${whole}.${fraction}`;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * A VouchGuard-Supabase-backed charge read, or undefined when the deployment has no VouchGuard store.
 * The pass lookup links the mandate serial to its pass id; the ledger is then read for the window.
 */
export function supabaseMandateChargeSource(
  env: MandateChargeStorageEnv,
  options: { fetchImpl?: typeof fetch } = {},
): MandateChargeSource | undefined {
  const rawUrl = env.VOUCHGUARD_SUPABASE_URL;
  const key = env.VOUCHGUARD_SUPABASE_SERVICE_ROLE_KEY;
  if (!nonEmpty(rawUrl) || !nonEmpty(key)) return undefined;
  const base = `${rawUrl.replace(/\/+$/, "")}/rest/v1`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };

  async function getRows(url: string, label: string): Promise<unknown[]> {
    const res = await fetchImpl(url, { headers, cache: "no-store" });
    if (!res.ok) {
      // Status only: a PostgREST error body can echo row values, and this route is public.
      throw new Error(`${label} failed (HTTP ${res.status})`);
    }
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) throw new Error(`${label} returned a non-array body`);
    return body;
  }

  return {
    async charges(
      serial: string,
      window: { seconds: number; asOf: string },
    ): Promise<readonly MandateCharge[]> {
      const passQuery =
        `?mandate_serial=eq.${encodeURIComponent(serial)}` +
        "&select=id&limit=1";
      const passes = await getRows(`${base}/vouchguard_passes${passQuery}`, "mandate pass lookup");
      if (passes.length === 0) return [];
      const pass = passes[0];
      if (!isRecord(pass) || typeof pass.id !== "string" || pass.id === "") {
        throw new Error("vouchguard pass row has no id");
      }
      const passId = pass.id;

      const asOfMs = Date.parse(window.asOf);
      if (!Number.isFinite(asOfMs)) throw new Error("mandate window asOf is not parseable");
      const since = new Date(asOfMs - window.seconds * 1000).toISOString();
      // `amount_atomic::text` keeps a numeric(38,0) exact; the select omits payee, payer and network.
      const ledgerQuery =
        `?pass_id=eq.${encodeURIComponent(passId)}` +
        `&at=gte.${encodeURIComponent(since)}` +
        `&at=lte.${encodeURIComponent(window.asOf)}` +
        "&select=at,amount_atomic::text,outcome,rule,request_id,tx" +
        "&order=at.asc,id.asc&limit=1000";
      const rows = await getRows(`${base}/vouchguard_pass_ledger${ledgerQuery}`, "mandate charge read");
      return rows.map((raw): MandateCharge => {
        if (!isRecord(raw)) throw new Error("mandate charge row is not an object");
        if (raw.outcome !== "allowed" && raw.outcome !== "refused") {
          throw new Error("mandate charge row has an unknown outcome");
        }
        if (typeof raw.at !== "string" || !Number.isFinite(Date.parse(raw.at))) {
          throw new Error("mandate charge row has no parseable at");
        }
        const amountRaw = typeof raw.amount_atomic === "string" ? raw.amount_atomic : String(raw.amount_atomic ?? "");
        const outcome = raw.outcome;
        return {
          amount: usdcFromAtomic(amountRaw),
          request_id: nullableString(raw.request_id),
          tx_id: outcome === "allowed" ? nullableString(raw.tx) : null,
          verdict: outcome,
          rule: outcome === "refused" ? nullableString(raw.rule) : null,
        };
      });
    },
  };
}

/**
 * `GET /v1/mandate/:serial` — the live record behind a Vouch pass (#423).
 *
 * Public and read-only, mounted before the payment middleware: a counterparty scanning a QR is asking
 * "does this authority still exist?", not making a new paid judgement. The route answers with the
 * status, the scope the principal wrote, the principal and the verdict a seller should take.
 *
 * **The store exists (#453); a deployment may still not have one.** `mandate-store.ts` writes and reads
 * the `mandates` table, and `createApp` wires the Supabase adapter when both Supabase bindings are set.
 * This route keeps the optional read-only `MandateSource` seam: with no source configured (no Supabase
 * env, or a test that injects nothing) every serial answers `unknown`. Honest `unknown` beats a
 * fabricated `active`, and the seam is what keeps the endpoint testable without a database.
 *
 * **Unknown is HTTP 200, not 404.** A scanner must always get an answer, and "unknown" is an answer:
 * a 404 is indistinguishable from a typo, a CDN miss or a route that no longer exists. `unknown` is a
 * terminal state a seller can act on (do not trust), not a transport failure.
 *
 * **No telemetry on this route.** It is public, read-only, and its URL is the pass's public
 * identifier; an event row per scan would add a scan dimension to the privacy page and make a
 * verification surface into a tracking surface. The global request log the Worker already writes is
 * the only trace, and no `recordEvent` call is made here on purpose.
 *
 * **Never cache.** `cache-control: no-store, max-age=0` because a cached "active" would outlive a
 * revocation, and instant server-side revocation is the whole point of the QR.
 *
 * **`charges` is present but not joinable today (#1031).** The done-when asks this answer to carry the
 * pass's per-attempt charge rows for the window. It cannot: `public.events` has no `mandate_serial`
 * column (see `rollup-store.ts`), so neither a settled payment nor a refusal can be tied to a serial.
 * An empty array would read as "no attempt happened" and `$0 spent` would read as a measured total;
 * both are lies against an unjoinable table. The route therefore answers the explicit string
 * `not joinable — events carry no mandate_serial`. The optional `MandateSource.charges` seam is the
 * forward-compatible half: once a migration adds `events.mandate_serial`, a store implements it, an
 * empty result becomes the literal `no charges recorded`, and a non-empty result is projected to
 * `amount` / `request_id` / `tx_id` / `verdict` / `rule` only. This route has no caller identity, so
 * every caller is a non-owner: the projection never carries a payer, a payee list or an aggregate
 * spend total.
 */

import { Hono } from "hono";
import type { MandateRule } from "@paystage/mandate";
import { PROBLEMS } from "../problem.js";

export type MandateStatus = "active" | "revoked" | "expired" | "unknown";
export type SellerVerdict = "trust" | "do_not_trust" | "unknown";

export interface MandatePrincipal {
  /** The name the issuer chose to publish. It is self-asserted; nothing here proves identity. */
  display: string;
  assertion: "self";
}

/** One stored mandate. The table and writer live in `mandate-store.ts` (#453). */
export interface MandateRecord {
  serial: string;
  /** The stored state. Expiry is recomputed against `as_of` so a stale `active` cannot pass. */
  status: "active" | "revoked" | "expired";
  /** Per-transaction cap, in whole USDC as a decimal string, e.g. "2.00". */
  per_payment: string;
  /** Rolling-window ceiling, in whole USDC as a decimal string, e.g. "20.00". */
  window_amount: string;
  /** Length of that rolling window in seconds, e.g. 86400 for 24h. */
  window_seconds: number;
  /** ISO 8601 instant. */
  expires_at: string;
  principal: MandatePrincipal;
}

/** The literal answer for a mandate whose window contains no attempts. Never an empty array. */
export const MANDATE_CHARGES_NONE = "no charges recorded";

/**
 * The literal answer when the schema cannot tie an attempt to a serial.
 *
 * Deliberately a sentence, not `[]`: an empty array is indistinguishable from "no attempt happened",
 * and on a table with no `mandate_serial` column that is a claim the store cannot support.
 */
export const MANDATE_CHARGES_NOT_JOINABLE =
  "not joinable — events carry no mandate_serial";

/** One attempt inside the mandate's rolling window. There is no payer and no window total here. */
export interface MandateCharge {
  /** This attempt's amount in whole USDC as a decimal string, e.g. "1.50". Never a sum. */
  amount: string;
  /** The request the attempt belongs to, when the event carried one. */
  request_id: string | null;
  /** The settlement transaction hash for an allowed attempt; null for a refusal. */
  tx_id: string | null;
  verdict: "allowed" | "refused";
  /** The mandate rule that refused this attempt; null when it was allowed. */
  rule: MandateRule | null;
}

/**
 * `charge rows`, the honest no-charges marker, or the honest unjoinable marker. A future store that
 * can read `events.mandate_serial` returns the array/`no charges recorded` arm without a contract
 * change; today's stores return the unjoinable arm.
 */
export type MandateCharges =
  | readonly MandateCharge[]
  | typeof MANDATE_CHARGES_NONE
  | typeof MANDATE_CHARGES_NOT_JOINABLE;

/**
 * The read-only seam a future mandate writer would satisfy. Implementations must return `null` for a
 * serial they do not know and throw only for an outage — "not found" and "could not read" are
 * different answers and must not collapse into the same one.
 *
 * `charges` is optional because no deployment can satisfy it before the `events.mandate_serial`
 * migration exists. A source that omits it is not broken; it is telling the route the join is
 * impossible, and the route says so instead of inventing an empty ledger.
 */
export interface MandateSource {
  get(serial: string): Promise<MandateRecord | null> | MandateRecord | null;
  /**
   * Attempts for one serial inside `[asOf - window.seconds, asOf]`. Required to be bounded by the
   * caller's window; the route does not re-filter (rows carry no timestamp in the public answer).
   * Implementations must throw for an outage rather than return `[]`.
   */
  charges?(
    serial: string,
    window: { seconds: number; asOf: string },
  ): Promise<readonly MandateCharge[]> | readonly MandateCharge[];
}

/**
 * A serial is either the short code the pass face renders (`vch-` + exactly three alphanumerics) or the
 * full serial (`vch_` + at least 22 URL-safe characters, i.e. >=128 bits of randomness). Strict on
 * purpose: a loose path segment turns this route into a directory probe, and the proposal is explicit
 * that serials must be unguessable. `vch-ABC123` is not accepted as a serial; it is a short code with
 * the wrong width.
 */
export const MANDATE_SERIAL_RE = /^(?:vch-[A-Za-z0-9]{3}|vch_[A-Za-z0-9_-]{22,64})$/;

export interface MandateResponse {
  serial: string;
  status: MandateStatus;
  scope: {
    per_payment: string;
    window_amount: string;
    window_seconds: number;
    expires_at: string;
  } | null;
  principal: MandatePrincipal | null;
  verdict_for_seller: SellerVerdict;
  /**
   * Per-attempt rows for the rolling window, or a sentence explaining why there are none to show.
   * Never an empty array and never a spend total; see the header note and `MANDATE_CHARGES_*`.
   */
  charges: MandateCharges;
  /** When this answer was computed. In the body so a verifier can tell live from stale even without headers. */
  as_of: string;
}

/** A serial we do not know is still a complete answer: unknown status, unknown verdict, no scope. */
export function unknownMandate(
  serial: string,
  asOf: string,
  charges: MandateCharges = MANDATE_CHARGES_NOT_JOINABLE,
): MandateResponse {
  return {
    serial,
    status: "unknown",
    scope: null,
    principal: null,
    verdict_for_seller: "unknown",
    charges,
    as_of: asOf,
  };
}

/**
 * Keep only the five public charge fields.
 *
 * The store is a trust boundary, but the route is the last place a widened selection could leak:
 * mapping field by field means a future `select=*` cannot put a payer or a running total on the
 * answer. An allowed row cannot carry a refusal rule, and a refusal cannot carry a tx hash — those
 * contradictions are normalized rather than returned.
 */
export function publicCharges(rows: readonly MandateCharge[]): MandateCharge[] {
  return rows.map((row) => {
    const verdict: "allowed" | "refused" = row.verdict === "allowed" ? "allowed" : "refused";
    return {
      amount: row.amount,
      request_id: typeof row.request_id === "string" && row.request_id !== "" ? row.request_id : null,
      tx_id: verdict === "allowed" && typeof row.tx_id === "string" && row.tx_id !== "" ? row.tx_id : null,
      verdict,
      rule: verdict === "refused" ? (row.rule ?? "malformed") : null,
    };
  });
}

/**
 * Turn a stored record into the public answer.
 *
 * Expiry is evaluated here, not trusted from the row: a record written as `active` whose `expires_at`
 * has passed is `expired`, and a malformed expiry fails closed to `expired` rather than reading as
 * live. Revocation outranks expiry — a revoked mandate stays revoked after it expires.
 */
export function mandateResponse(
  record: MandateRecord,
  asOf: string,
  charges: MandateCharges = MANDATE_CHARGES_NOT_JOINABLE,
): MandateResponse {
  const expiresAtMs = Date.parse(record.expires_at);
  const expired =
    record.status === "expired" || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.parse(asOf);
  const status: MandateStatus =
    record.status === "revoked" ? "revoked" : expired ? "expired" : "active";

  return {
    serial: record.serial,
    status,
    scope: {
      per_payment: record.per_payment,
      window_amount: record.window_amount,
      window_seconds: record.window_seconds,
      expires_at: record.expires_at,
    },
    principal: record.principal,
    verdict_for_seller: status === "active" ? "trust" : "do_not_trust",
    charges,
    as_of: asOf,
  };
}

export function createMandateRoutes(source: MandateSource | undefined): Hono {
  const routes = new Hono();

  routes.get("/v1/mandate/:serial", async (c) => {
    const serial = c.req.param("serial");
    const asOf = new Date().toISOString();

    if (!MANDATE_SERIAL_RE.test(serial)) {
      return c.json(PROBLEMS.invalidSerial(serial), 400);
    }

    // No source configured (no Supabase bindings, or a test with none). Answer `unknown` for every
    // serial — never 503, because "we do not keep mandates here" is a fact, not an outage, and never a
    // fabricated active record.
    if (source === undefined) {
      return c.json(unknownMandate(serial, asOf), 200, { "cache-control": "no-store, max-age=0" });
    }

    let record: MandateRecord | null;
    try {
      record = await source.get(serial);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "mandate_read_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      // A failed read must not be reported as `unknown`: that would say "no such mandate" when the
      // truthful answer is "could not check". Fail closed with a retriable 503 instead.
      return c.json(PROBLEMS.mandateSourceUnavailable(), 503);
    }

    if (record === null) {
      return c.json(unknownMandate(serial, asOf), 200, { "cache-control": "no-store, max-age=0" });
    }

    /**
     * Charges are a separate, optional read. No production source implements it today because
     * `public.events` has no `mandate_serial`; when one does, the route already projects and maps
     * the rows. A read failure is a 503 like the mandate read: "could not check" must not become
     * the sentence "no charges recorded".
     */
    let charges: MandateCharges = MANDATE_CHARGES_NOT_JOINABLE;
    if (source.charges !== undefined) {
      try {
        const rows = await source.charges(record.serial, {
          seconds: record.window_seconds,
          asOf,
        });
        charges = rows.length === 0 ? MANDATE_CHARGES_NONE : publicCharges(rows);
      } catch (error) {
        console.log(
          JSON.stringify({
            level: "error",
            msg: "mandate_charges_read_failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        return c.json(PROBLEMS.mandateSourceUnavailable(), 503);
      }
    }

    return c.json(mandateResponse(record, asOf, charges), 200, {
      "cache-control": "no-store, max-age=0",
    });
  });

  return routes;
}

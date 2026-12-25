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
 * **Charges are per attempt, never a total (#1031).** The answer carries the linked pass's ledger rows
 * for the mandate's rolling window — `amount`, `request_id`/`tx_id`, `verdict` and the refusing `rule`
 * — from `vouchguard_pass_ledger` (#997/#1319), linked by `vouchguard_passes.mandate_serial`. A serial
 * with no rows answers the literal `no charges recorded`; an empty array or `$0 spent` would be a
 * measured zero that the ledger cannot support. The projection never carries a payer, a payee list or
 * a spend total, and this route has no caller identity, so every caller gets the same owner-free view.
 */

import { Hono } from "hono";
import { PROBLEMS } from "../problem.js";
import {
  MANDATE_CHARGES_NONE,
  MANDATE_CHARGES_UNAVAILABLE,
  type MandateCharge,
  type MandateChargeSource,
  type MandateCharges,
} from "../mandate-charges.js";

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

/**
 * The read-only seam a future mandate writer would satisfy. Implementations must return `null` for a
 * serial they do not know and throw only for an outage — "not found" and "could not read" are
 * different answers and must not collapse into the same one.
 */
export interface MandateSource {
  get(serial: string): Promise<MandateRecord | null> | MandateRecord | null;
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
   * Per-attempt rows for the rolling window, or an explicit sentence explaining why there are none.
   * Never an empty array and never a spend total; see the header note and `MANDATE_CHARGES_*`.
   */
  charges: MandateCharges;
  /** When this answer was computed. In the body so a verifier can tell live from stale even without headers. */
  as_of: string;
}

/**
 * Keep only the five public charge fields.
 *
 * The store is a trust boundary, but the route is the last place a widened selection could leak:
 * mapping field by field means a future `select=*` cannot put a payer, a payee or a running total on
 * the answer. An allowed row cannot carry a refusal rule, and a refusal cannot carry a settlement id.
 */
export function publicCharges(rows: readonly MandateCharge[]): MandateCharge[] {
  return rows.map((row) => {
    const verdict: "allowed" | "refused" = row.verdict === "allowed" ? "allowed" : "refused";
    const requestId = typeof row.request_id === "string" && row.request_id !== "" ? row.request_id : null;
    const txId = typeof row.tx_id === "string" && row.tx_id !== "" ? row.tx_id : null;
    const rule = typeof row.rule === "string" && row.rule !== "" ? row.rule : null;
    return {
      amount: String(row.amount),
      request_id: requestId,
      tx_id: verdict === "allowed" ? txId : null,
      verdict,
      rule: verdict === "refused" ? rule : null,
    };
  });
}

/** A serial we do not know is still a complete answer: unknown status, unknown verdict, no scope. */
export function unknownMandate(
  serial: string,
  asOf: string,
  charges: MandateCharges = MANDATE_CHARGES_NONE,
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
 * Turn a stored record into the public answer.
 *
 * Expiry is evaluated here, not trusted from the row: a record written as `active` whose `expires_at`
 * has passed is `expired`, and a malformed expiry fails closed to `expired` rather than reading as
 * live. Revocation outranks expiry — a revoked mandate stays revoked after it expires.
 */
export function mandateResponse(
  record: MandateRecord,
  asOf: string,
  charges: MandateCharges = MANDATE_CHARGES_UNAVAILABLE,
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

export function createMandateRoutes(
  source: MandateSource | undefined,
  chargeSource?: MandateChargeSource,
): Hono {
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

    let charges: MandateCharges;
    if (chargeSource === undefined) {
      charges = MANDATE_CHARGES_UNAVAILABLE;
    } else {
      try {
        const rows = await chargeSource.charges(record.serial, {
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
        // "Could not read" must not become the sentence "no charges recorded".
        return c.json(PROBLEMS.mandateSourceUnavailable(), 503);
      }
    }

    return c.json(mandateResponse(record, asOf, charges), 200, {
      "cache-control": "no-store, max-age=0",
    });
  });

  return routes;
}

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
 */

import { Hono } from "hono";
import { PROBLEMS } from "../problem.js";

export type MandateStatus = "active" | "revoked" | "expired" | "unknown";
export type SellerVerdict = "trust" | "do_not_trust" | "unknown";

export interface MandatePrincipal {
  /** The name the issuer chose to publish. It is self-asserted; nothing here proves identity. */
  display: string;
  assertion: "self";
}

/** One allowed or refused attempt under the mandate. Never carries a payer or an agent. */
export interface MandateCharge {
  /** When the attempt was recorded, ISO 8601. */
  at: string;
  /** Whole-USDC decimal string from the event's `amount_usdc`, or null when the row carried none. */
  amount: string | null;
  /** The request id the attempt carried, or null. */
  request_id: string | null;
  /** The settlement transaction hash for an allowed charge, or null. */
  tx_hash: string | null;
  outcome: "allowed" | "refused";
  /** The rule that refused the attempt (`reason_codes[0]`), or null when the attempt was allowed. */
  rule: string | null;
}

/** What the event read returned. A missing `mandate_serial` column is schema, not "no charges". */
export type MandateChargesRead =
  | { available: true; charges: MandateCharge[] }
  | { available: false; reason: string };

/** The sentence a serial with no charge rows answers with — never an empty array, never `$0 spent`. */
export const NO_CHARGES_SENTENCE = "no charges recorded";

/**
 * The reason the endpoint gives instead of a charge list when `public.events.mandate_serial` is not
 * there yet (#1046 is applied by hand). Mirrors the roll-up's `spend_unavailable_reason`.
 */
export const CHARGES_UNAVAILABLE_NO_MANDATE_SERIAL =
  "events carries no mandate serial: public.events has no mandate_serial column, so this pass's charges cannot be read. charges is absent because it is not computable, not because none were recorded.";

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
  /**
   * CAIP-2 ids the signed scope allows (#1037), projected from `scope.allowed_networks`. Absent when
   * the scope names none; the public answer carries no default.
   */
  allowed_networks?: string[];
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
  /**
   * The pass's allowed and refused attempts in its rolling window. Optional so a source that keeps no
   * charge history (or a test seam written before #1031) still satisfies the interface; a source that
   * omits it answers `no charges recorded`. Throws only for an outage — the route answers 503, never
   * "no charges".
   */
  charges?(serial: string, windowSeconds: number): Promise<MandateChargesRead> | MandateChargesRead;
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
    /**
     * The signed network allow-list (#1037). Omitted when the scope names none — never defaulted
     * to Base, and never a placeholder.
     */
    allowed_networks?: string[];
  } | null;
  principal: MandatePrincipal | null;
  verdict_for_seller: SellerVerdict;
  /** When this answer was computed. In the body so a verifier can tell live from stale even without headers. */
  as_of: string;
  /**
   * One row per allowed or refused attempt in the mandate's rolling window. Absent when there are no
   * rows (then `charges_note` says `no charges recorded`) and when the events column is not migrated.
   * Deliberately no payer, no agent and no spend total: this endpoint is a capability read.
   */
  charges?: MandateCharge[];
  /** Why `charges` is absent: no rows recorded, or the events column has not been migrated yet. */
  charges_note?: string;
}

/** The charge projection the route hands to `mandateResponse`. */
export interface MandateChargesProjection {
  charges?: MandateCharge[];
  charges_note?: string;
}

/** A serial we do not know is still a complete answer: unknown status, unknown verdict, no scope. */
export function unknownMandate(serial: string, asOf: string): MandateResponse {
  return {
    serial,
    status: "unknown",
    scope: null,
    principal: null,
    verdict_for_seller: "unknown",
    as_of: asOf,
    charges_note: NO_CHARGES_SENTENCE,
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
  chargeProjection: MandateChargesProjection = {},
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
      ...(record.allowed_networks === undefined
        ? {}
        : { allowed_networks: record.allowed_networks }),
    },
    principal: record.principal,
    verdict_for_seller: status === "active" ? "trust" : "do_not_trust",
    as_of: asOf,
    ...(chargeProjection.charges === undefined ? {} : { charges: chargeProjection.charges }),
    ...(chargeProjection.charges_note === undefined ? {} : { charges_note: chargeProjection.charges_note }),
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
     * #1031: the pass's charge rows for its rolling window, read from the same public `events` store
     * the roll-up and the statement read. The read is separate from the mandate row because a missing
     * `events.mandate_serial` column is a schema state (no charges computable) rather than an outage
     * (503) or an empty history (`no charges recorded`).
     */
    let chargeProjection: MandateChargesProjection;
    if (source.charges === undefined) {
      // A source that keeps no charge history cannot say a pass was charged; the honest answer is the
      // same sentence as an empty history, not a fabricated row or a zero total.
      chargeProjection = { charges_note: NO_CHARGES_SENTENCE };
    } else {
      let chargeRead: MandateChargesRead;
      try {
        chargeRead = await source.charges(serial, record.window_seconds);
      } catch (error) {
        console.log(
          JSON.stringify({
            level: "error",
            msg: "mandate_charges_read_failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        // A failed charge read is not "no charges recorded": that would hide history behind an outage.
        return c.json(PROBLEMS.mandateSourceUnavailable(), 503);
      }
      chargeProjection = !chargeRead.available
        ? { charges_note: chargeRead.reason }
        : chargeRead.charges.length === 0
          ? { charges_note: NO_CHARGES_SENTENCE }
          : { charges: chargeRead.charges };
    }

    return c.json(mandateResponse(record, asOf, chargeProjection), 200, {
      "cache-control": "no-store, max-age=0",
    });
  });

  return routes;
}

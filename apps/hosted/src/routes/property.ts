/**
 * `POST /v1/property/underwrite` — cross-county property collateral underwriting.
 *
 * One query (address, parcel/APN/PIN, owner name, or any combination) against the normalised records
 * this deployment holds, answered with:
 *   - the joined property records and the band each matched on (`parcel` / `address` / `owner`);
 *   - the assessment trajectory across every year any county reports, with its summary;
 *   - the 311 distress index for the queried address, with its counts and its caveat;
 *   - owner litigation flags from the federal docket set, each with case name, number, court and role.
 *
 * **What a refusal means.** A body with no usable key answers 400 before anything is read. A deployment
 * with no property store (no Supabase bindings, or an empty one) answers 503 `property_store_not_configured`
 * / `property_store_empty` **before the payment gate for a body that names a lookup key**, so nobody is
 * charged for a dataset that is not there; a bare probe still receives the 402 challenge that every
 * advertised paid resource owes an indexer. The route never answers an empty join as if it were a clean
 * "no records": `searched` carries the per-source counts, and a zero in every source with no records
 * loaded is a refusal, not an answer.
 *
 * **What it does not claim.** A name match is not identity; a 311 request is a report; an assessment is
 * the county's opinion, not a sale price. Every caveat travels in the response rather than in a doc the
 * buyer never opens.
 */

import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import {
  ebrpTaxRoll,
  joinProperties,
  newYorkRoll,
  nyc311,
  ohioParcel,
  cookAssessor,
  underwrite,
  type DocketSource,
  type PropertyRecord,
  type PropertyQuery,
  type ServiceRequest,
  type SourceRefusal,
} from "@paystage/property-underwrite";
import { PROBLEMS } from "../problem.js";
import { PROPERTY_FREE_DAILY_LIMIT } from "../free-tier.js";

/** The snapshot date of this build's records: the warehouse capture the normalised rows were read from. */
export const PROPERTY_SNAPSHOT = "2026-12-26";

/** The source URLs each record's provenance names, one per dataset, as the plan lists them. */
export const SOURCE_URLS = {
  ohParcels: "https://oh-parcels.archive.org/download/oh-parcels/parcels.csv",
  nyRolls: "https://data.ny.gov/api/views/7vem-aaz7/rows.csv",
  cook: "https://datacatalog.cookcountyil.gov/api/views/uzyt-m557/rows.csv",
  ebrp: "https://data.brla.gov/api/views/myfc-nh6n/rows.csv",
  nyc311: "https://data.cityofnewyork.us/api/views/erm2-nwe9/rows.csv",
} as const;

/**
 * The records and requests the route serves. A deployment fills this from its serving store; a test
 * injects fixtures. `null` is "not configured" and the route refuses by name before payment.
 */
export interface PropertySource {
  records: PropertyRecord[];
  requests: ServiceRequest[];
  dockets?: DocketSource;
  refusals?: SourceRefusal[];
  /** The snapshot the records were read from, for the answer's `asOf`-adjacent provenance. */
  snapshot: string;
}

export interface PropertyRouteOptions {
  /** The records this deployment serves; `null`/absent means no store is configured. */
  source?: PropertySource | null;
  priceAtomic: string;
  network: string;
  /** The instant the answer is dated at; a test pins it. */
  now?: () => string;
  /** Free allowance label; defaults to the shared property allowance. */
  freeTierLimit?: number;
}

/**
 * The pre-payment readiness gate: a deployment with no property records refuses with 503 before the
 * free tier or the payment middleware runs, so nobody is charged for a dataset that is not there.
 * Mounted in `app.ts` before the payment gate; the route repeats the check so it is safe standalone.
 *
 * Only a body that names a lookup key is refused here. A bare probe or malformed body still reaches
 * the x402 challenge, because an advertised paid resource must answer 402 to an indexer probe (#1015);
 * this mirrors the GLEIF resolver gate, which answers a real name before payment and lets a missing
 * query reach the challenge.
 */
export function propertyReadinessMiddleware(source: PropertySource | null | undefined): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method !== "POST" || c.req.path !== "/v1/property/underwrite") return next();
    if (source === null || source === undefined || source.records.length === 0) {
      let body: unknown;
      try {
        body = await c.req.raw.clone().json();
      } catch {
        return next();
      }
      const input = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
      const hasKey =
        input !== null &&
        ["address", "parcel_id", "parcelId", "apn", "pin", "owner"].some((key) => {
          const value = input[key];
          return typeof value === "string" && value.trim().length > 0;
        });
      if (!hasKey) return next();
      return c.json(PROBLEMS.propertyStoreNotConfigured(c.req.header("x-paystage-request-id")), 503);
    }
    return next();
  };
}

export interface PropertyVariables {
  propertyFree: boolean;
  propertyFreeRemaining: number;
}

/** The JSON body a caller sends: any non-empty subset of the three keys. */
export function parseQuery(body: unknown): { query: PropertyQuery; error?: string } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { query: {}, error: "The body must be a JSON object with address, parcel_id or owner." };
  }
  const input = body as Record<string, unknown>;
  const str = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
  const query: PropertyQuery = {};
  const address = str(input.address);
  const parcelId = str(input.parcel_id) ?? str(input.parcelId) ?? str(input.apn) ?? str(input.pin);
  const owner = str(input.owner);
  if (address !== undefined) query.address = address;
  if (parcelId !== undefined) query.parcelId = parcelId;
  if (owner !== undefined) query.owner = owner;
  if (query.address === undefined && query.parcelId === undefined && query.owner === undefined) {
    return { query, error: "Send at least one of address, parcel_id or owner." };
  }
  return { query };
}

/** Normalise a batch of one source's rows; exported so a loader (and a test) uses the same adapters. */
export const ADAPTERS = { ohioParcel, newYorkRoll, cookAssessor, ebrpTaxRoll, nyc311 } as const;

export function createPropertyRoutes(options: PropertyRouteOptions) {
  const app = new Hono<{ Variables: PropertyVariables }>();
  const now = options.now ?? (() => new Date().toISOString());
  const freeTierLimit = options.freeTierLimit ?? PROPERTY_FREE_DAILY_LIMIT;

  app.post("/v1/property/underwrite", async (c) => {
    // The readiness gate: a deployment with no records refuses before payment. An empty store is a
    // refusal, never a `matches: []` that a buyer could read as "this property is clean".
    if (options.source === null || options.source === undefined || options.source.records.length === 0) {
      return c.json(PROBLEMS.propertyStoreNotConfigured(c.req.header("x-paystage-request-id")), 503);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(PROBLEMS.propertyInvalidBody(c.req.header("x-paystage-request-id")), 400);
    }
    const { query, error } = parseQuery(body);
    if (error !== undefined) {
      return c.json(PROBLEMS.propertyInvalidQuery(error, c.req.header("x-paystage-request-id")), 400);
    }

    const source = options.source;
    const at = now();
    let joined;
    try {
      joined = joinProperties(source.records, query);
    } catch (e) {
      return c.json(
        PROBLEMS.propertyInvalidQuery(e instanceof Error ? e.message : String(e), c.req.header("x-paystage-request-id")),
        400,
      );
    }

    // 311 requests for the joined address keys (or BBLs): the index is about the queried property, not the city.
    const keys = new Set(joined.matches.map((match) => match.record.addressKey).filter((key): key is string => key !== null));
    const bbls = new Set(
      joined.matches
        .map((match) => match.record.parcelId)
        .filter((id): id is string => id !== null)
        .map((id) => id.replace(/[^0-9]/g, "")),
    );
    const requests = source.requests.filter(
      (request) =>
        (request.addressKey !== null && keys.has(request.addressKey)) ||
        (request.bbl !== null && bbls.has(request.bbl.replace(/[^0-9]/g, ""))),
    );

    const answer = underwrite({
      records: source.records,
      requests,
      ...(source.dockets === undefined ? {} : { dockets: source.dockets }),
      query,
      now: at,
      ...(source.refusals === undefined ? {} : { refusals: source.refusals }),
    });

    const free = c.get("propertyFree") === true;
    const freeRemaining = c.get("propertyFreeRemaining");
    return c.json({
      ok: true,
      ...answer,
      snapshot: source.snapshot,
      access: {
        paid: !free,
        price_atomic: options.priceAtomic,
        price_note: "USDC has 6 decimals; the advertised price is $0.05 per call",
        network: options.network,
        free_tier: free
          ? {
              limit: freeTierLimit,
              remaining: Number.isFinite(freeRemaining) ? freeRemaining : null,
              period: "day",
              scope: "per caller IP, per isolate — the same counter semantics as the evaluation free tier",
            }
          : null,
      },
    });
  });

  return app;
}

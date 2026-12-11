/**
 * `GET /v1/gleif/entity?name=<company name>` — name → LEI, legal name, jurisdiction, registration
 * status and ultimate parent, resolved from GLEIF's CC0 Global LEI Index.
 *
 * **The resolution happens before payment.** A query that GLEIF cannot resolve to exactly one
 * entity — `not_found`, `ambiguous`, `upstream_unavailable` — is answered without taking money.
 * Only a single resolved entity reaches the x402 gate, so an agent never pays for a miss or for a
 * list it still has to choose from.
 *
 * What this route does **not** claim: that the entity exists, is solvent, or is the entity the
 * caller meant. GLEIF's own sentence on fuzzy matching ("does not guarantee that the LEI belongs
 * to the legal entity you are searching for") is carried in `source.fuzzyMatchingCaveat`; this
 * route sidesteps fuzzy scoring entirely by requiring an exact normalised legal-name match and
 * returning candidates when it cannot get one.
 */

import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { PROBLEMS } from "../problem.js";
import type { ProvenanceBlock } from "../provenance.js";
import {
  GLEIF_SOURCE,
  type GleifEntity,
  type GleifResolution,
  type GleifResolver,
} from "../gleif/client.js";

export const GLEIF_FREE_DAILY_LIMIT = 100;
const MAX_NAME_LENGTH = 200;

export interface GleifVariables {
  gleifResolution: Extract<GleifResolution, { kind: "found" }> | undefined;
  /** The free tier is shared with the other data route; the flag is set by `freeTierMiddleware`. */
  paystageFree?: boolean;
  paystageFreeRemaining?: number;
}

export interface GleifRouteOptions {
  resolver: GleifResolver;
  priceAtomic: string;
  network: string;
  freeTierLimit: number;
}

function requestIdOf(c: { req: { header: (name: string) => string | undefined } }): string | undefined {
  return c.req.header("x-paystage-request-id") ?? undefined;
}

function invalidName(reason: string, instance?: string) {
  return { ...PROBLEMS.gleifInvalidName(reason, instance) };
}

/**
 * The three provenance fields for one resolution. A refusal has no dataset record to version, so
 * `version` is `null` there rather than the read date or an invented string; the read date is
 * always the resolution's `fetchedAt`, never the response clock.
 */
function provenanceOf(resolution: GleifResolution): ProvenanceBlock {
  return {
    source: GLEIF_SOURCE.url,
    version: resolution.kind === "found" ? resolution.entity.goldenCopyPublishDate : null,
    readAt: resolution.fetchedAt,
  };
}

/**
 * Resolves the name once, before the payment middleware, and stores the answer on the context so
 * the handler cannot make a second upstream call (or a different one) after settlement.
 */
export function gleifResolveMiddleware(resolver: GleifResolver): MiddlewareHandler<{ Variables: GleifVariables }> {
  return async (c, next) => {
    if (c.req.method !== "GET") return next();
    const requestId = requestIdOf(c);
    const raw = c.req.query("name");

    if (raw === undefined) {
      return c.json(PROBLEMS.gleifNameRequired(requestId), 400);
    }
    const query = raw.trim();
    if (query.length < 2) {
      return c.json(invalidName("`name` must be at least two characters after trimming.", requestId), 400);
    }
    if (query.length > MAX_NAME_LENGTH) {
      return c.json(
        invalidName(`\`name\` is ${query.length} characters; this route accepts up to ${MAX_NAME_LENGTH}.`, requestId),
        400,
      );
    }

    const resolution = await resolver.resolve(query);
    const common = {
      query,
      source: GLEIF_SOURCE,
      fetchedAt: resolution.fetchedAt,
      cached: resolution.cached,
      provenance: provenanceOf(resolution),
    };

    switch (resolution.kind) {
      case "not_found":
        return c.json(
          {
            ...PROBLEMS.gleifNotFound(query, requestId),
            ...common,
            note:
              "No record in GLEIF's index matched this name. No payment was taken and no LEI is returned. " +
              "Check the spelling, or pass the exact legal name including its legal-form suffix.",
          },
          404,
        );
      case "ambiguous":
        return c.json(
          {
            ...PROBLEMS.gleifAmbiguous(query, requestId),
            ...common,
            candidates: resolution.candidates,
            candidate_count: resolution.total,
            candidates_returned: resolution.candidates.length,
            more_candidates: resolution.total > resolution.candidates.length,
            note:
              `${resolution.total} GLEIF record(s) matched the search but did not resolve to exactly one legal name. ` +
              "No entity was chosen and no payment was taken. Pick a candidate and call again with its exact legal name.",
          },
          409,
        );
      case "upstream_unavailable":
        return c.json(
          {
            ...PROBLEMS.gleifUpstreamUnavailable(resolution.detail, requestId),
            ...common,
            note:
              "GLEIF did not answer inside the deadline. No LEI was invented and no payment was taken. " +
              "This answer is retriable after the indicated delay.",
          },
          503,
        );
      case "found":
        c.set("gleifResolution", resolution);
        return next();
    }
  };
}

export function createGleifRoutes(options: GleifRouteOptions) {
  const app = new Hono<{ Variables: GleifVariables }>();

  app.get("/v1/gleif/entity", (c) => {
    const resolved = c.get("gleifResolution");
    if (!resolved) {
      // The pre-payment middleware always sets this for a `found` request; reaching here without
      // one is a wiring bug. Refuse rather than serve a partial record.
      return c.json(PROBLEMS.gleifRecordMissing(requestIdOf(c)), 503);
    }
    const entity: GleifEntity = resolved.entity;
    const free = c.get("paystageFree") === true;
    const freeRemaining = c.get("paystageFreeRemaining");

    /**
     * The three provenance fields, all copied from the resolution this answer was built from:
     * the index URL from the build-time `GLEIF_SOURCE`, the version from GLEIF's own Golden Copy
     * publish date, and the read date from `fetchedAt` — when this host read the record, including
     * when a cached answer was filled. `Date.now()` is deliberately not used: the response clock is
     * not the read clock, and a cached record would be dated to a read that never happened.
     *
     * `version` stays `null` when GLEIF supplied no Golden Copy date rather than borrowing the read
     * date or inventing a string; the response's `source` object still carries the licence text.
     */
    const provenance = provenanceOf(resolved);

    return c.json({
      query: resolved.query,
      lei: entity.lei,
      legalName: entity.legalName,
      jurisdiction: entity.jurisdiction,
      registrationStatus: entity.registrationStatus,
      ultimateParent: entity.ultimateParent,
      ultimateParentStatus: entity.ultimateParentStatus,
      ultimateParentReportingException: entity.ultimateParentReportingException,
      registration: entity.registration,
      goldenCopyPublishDate: entity.goldenCopyPublishDate,
      source: GLEIF_SOURCE,
      fetchedAt: resolved.fetchedAt,
      cached: resolved.cached,
      provenance,
      match: {
        method: "exact_normalised_legal_name",
        normalised_query: normaliseForResponse(resolved.query),
        detail:
          "The legal name of the returned record equals the query after case, punctuation and whitespace normalisation. " +
          "No fuzzy score was used and no near match was promoted.",
      },
      limits: [
        "LEI reference data as published by GLEIF. This host does not verify that the entity exists, is solvent, or is the entity you meant.",
        "ultimateParent is GLEIF's reported relationship. `reporting_exception` means GLEIF records an exception, not that no parent exists; `none_reported` means no relationship was published.",
        "goldenCopyPublishDate is GLEIF's own publish date; fetchedAt is when this host read the record. A cached answer can be up to 24 hours old.",
        "No accuracy, coverage or completeness claim is made beyond the fields returned here.",
      ],
      access: {
        paid: !free,
        price_atomic: options.priceAtomic,
        price_note:
          "USDC has 6 decimals; the advertised price is $0.05 per resolved entity. A name that does not resolve to exactly one entity is answered before payment and costs nothing.",
        network: options.network,
        free_tier: free
          ? {
              limit: options.freeTierLimit,
              remaining: Number.isFinite(freeRemaining) ? freeRemaining : null,
              period: "day",
              scope: "per caller IP, per isolate — the same counter semantics as the other data route",
            }
          : null,
      },
    });
  });

  return app;
}

function normaliseForResponse(raw: string): string {
  return raw
    .normalize("NFKC")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

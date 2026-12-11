/**
 * `GET /v1/nz/entity?id=<nzbn>` — one MBIE-derived NZ business entity record.
 *
 * **UNPUBLISHED. Do not list or announce this endpoint.** The build is allowed; the sale is not
 * until the release gate in `docs/nz-entity-unpublished.md` is satisfied. The route answers 503
 * with `mbie_publish_not_approved` unless `MBIE_PUBLISH_APPROVED === "true"`, and that check runs
 * before the payment middleware so an unapproved deployment never charges anyone.
 *
 * The route does not call MBIE. It serves the newest stored version (see `../mbie/store.ts`); the
 * scheduled pull and normaliser are the product and they run off the request path.
 *
 * **No `risk` field.** A risk score from this record alone would be a guess dressed as a
 * measurement: status and an insolvency flag are not enough to rank credit or fraud risk, and the
 * licence conditions require computed fields to name their inputs. Rather than label an unsupported
 * number "estimate", the field is omitted. Add it only when the inputs are present, named and dated.
 *
 * `licence` is part of the record (from the normaliser), not an afterthought on this response: the
 * MBIE attribution condition applies to the data, wherever it is served.
 *
 * **Provenance (#964).** The 200 body carries one `provenance` object. It extends the stored record's
 * own object with `version` (the stored `sourceVersion`) and `readAt` (the stored `observedAt`, i.e.
 * the ingestion read time); `source` is the stored register name. Nothing in it is composed at
 * request time, and the block is not added to the public OpenAPI document while the release gate in
 * `docs/nz-entity-unpublished.md` is closed — that document is the contract for this route until then.
 */

import { Hono } from "hono";
import type { NzEntityRecord } from "../mbie/normalise.js";
import { PROBLEMS } from "../problem.js";
import type { ProvenanceBlock } from "../provenance.js";

export interface NzEntityVariables {
  nzEntityFree: boolean;
  nzEntityFreeRemaining: number;
  nzEntityRecord: NzEntityRecord | undefined;
}

export interface NzEntityRouteOptions {
  priceAtomic: string;
  network: string;
  freeTierLimit: number;
}

export function createNzEntityRoutes(options: NzEntityRouteOptions) {
  const app = new Hono<{ Variables: NzEntityVariables }>();

  app.get("/v1/nz/entity", (c) => {
    const record = c.get("nzEntityRecord");
    if (!record) {
      // The pre-payment readiness middleware loads the record before any money moves; reaching
      // here without one is a wiring bug, not a user error. Refuse rather than 500 with no body.
      return c.json(PROBLEMS.nzEntityRecordMissing(), 503);
    }

    const free = c.get("nzEntityFree") === true;
    const freeRemaining = c.get("nzEntityFreeRemaining");

    /**
     * Extend the stored record's own `provenance` object rather than adding a second one: the record
     * already names the source (`MBIE NZBN register`), the source URL and the sections it covers.
     * The two names this contract adds are **copied out of the stored record**:
     *
     *   - `version`  ← `provenance.sourceVersion` (falling back to `freshness.sourceVersion`), the
     *                 last-updated/version value the source supplied at ingestion;
     *   - `readAt`   ← `provenance.observedAt` (stamped with `freshness.verifiedAt` by the normaliser),
     *                 the moment ingestion read MBIE.
     *
     * No clock is read while building the response, and no version string is composed. When the
     * source supplied no version the normaliser stores `null` and adds a named note; the block
     * carries that `null` rather than inventing one.
     */
    const provenance: NzEntityRecord["provenance"] & ProvenanceBlock = {
      ...record.provenance,
      version: record.provenance.sourceVersion ?? record.freshness.sourceVersion,
      readAt: record.provenance.observedAt,
    };

    return c.json({
      ...record,
      provenance,
      access: {
        paid: !free,
        price_atomic: options.priceAtomic,
        price_note: "USDC has 6 decimals; the advertised price is $0.05 per call",
        network: options.network,
        free_tier: free
          ? {
              limit: options.freeTierLimit,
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

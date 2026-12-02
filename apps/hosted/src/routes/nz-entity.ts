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
 */

import { Hono } from "hono";
import type { NzEntityRecord } from "../mbie/normalise.js";
import { PROBLEMS } from "../problem.js";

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

    return c.json({
      ...record,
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

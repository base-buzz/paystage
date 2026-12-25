/**
 * `GET /wallets/:address` — what named sources observed about one payee (#310).
 *
 * The response is the classifier's output plus the two store-level freshness fields (#1361):
 * `last_collected_at` is the newest `observed_at` anywhere in the store (null before any run has
 * written rows), and `observation_count` is the number of stored observations returned for this
 * address. Labels, observations and disagreements are unchanged: there is no score, no trust level
 * and no aggregated verdict, because every one of those would be a judgement the observations cannot
 * support. A label carries the source and read date it came from; a field two sources disagree about
 * stays in `disagreements` with both values.
 *
 * Empty is a real answer: an address with no rows returns empty arrays, which the page renders as
 * "no observations recorded for this address". A store that is missing or failed is a 503, never an empty
 * 200 — "we could not look" and "we looked and found nothing" are different facts.
 *
 * Payee addresses are not all EVM (#1734): a Solana base58 or Stellar `G…` payee is a real address with
 * its own collector (`bin/payee-collect-non-evm.mjs`), and it is served from the same store by the same
 * classifier. The document does not say which chain a row came from beyond its source name
 * (`solana-rpc`, `stellar-horizon`, `base-rpc …`), because the source is the provenance.
 */

import { Hono } from "hono";
import {
  categorise,
  InvalidPayeeObservationError,
  type PayeeObservation,
} from "@paystage/policy";
import { PROBLEMS } from "../problem.js";
import { type PayeeObservationStore } from "../payee-observation-store.js";
import {
  chainOfPayee,
  isUnsupportedPayeeChain,
} from "../../../../scripts/lib/payee-chains.mjs";

export const PAYEE_CATEGORIES_SCHEMA = "paystage.payee-categories.v1";

export function createWalletsRoutes(store: PayeeObservationStore | undefined): Hono {
  const routes = new Hono();

  routes.get("/wallets/:address", async (c) => {
    const requested = c.req.param("address").trim();
    // #1734: a Solana base58 or Stellar G… payee is served from the same store as an EVM one, by the
    // non-EVM collector. #1739: the census also carries payees on chains no PayStage collector observes
    // (XRPL, Algorand, Hedera, NEAR, Cardano, Concordium, Lightning, ICP, Stacks, MultiversX, Nano,
    // BSV, Zcash, Kadena, urn:x402:…) — those answer a chain-named observed:false document, never
    // invalid_address. A shape that is not an address stays a 400.
    const chain = chainOfPayee(requested);
    if (isUnsupportedPayeeChain(chain)) {
      return c.json(
        {
          schema: PAYEE_CATEGORIES_SCHEMA,
          address: requested,
          chain,
          observed: false,
          reason: "unsupported_chain",
          labels: [],
          observations: [],
          disagreements: [],
          note:
            `PayStage's collectors observe Base-EVM payees (eip155:8453), Solana and Stellar. This address is a ${chain} ` +
            "payee, which the collector does not observe, so this document is not an observation that it has no activity.",
        },
        200,
        {
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
          "x-paystage-observed": "false",
          "x-paystage-reason": "unsupported_chain",
        },
      );
    }
    if (chain !== "evm" && chain !== "solana" && chain !== "stellar") {
      return c.json(PROBLEMS.invalidAddress(), 400);
    }

    if (store === undefined) {
      return c.json(PROBLEMS.payeeStorageNotConfigured(), 503);
    }

    const address = chain === "evm" ? requested.toLowerCase() : requested;
    let rows;
    let lastCollectedAt: string | null;
    try {
      [rows, lastCollectedAt] = await Promise.all([store.list(address), store.lastCollectedAt()]);
    } catch (error) {
      console.log(
        JSON.stringify({
          level: "error",
          msg: "payee_observation_read_failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return c.json(PROBLEMS.payeeStorageUnavailable(), 503);
    }

    let categories;
    try {
      const observations: PayeeObservation[] = rows.map((row) => ({
        source: row.source,
        observed_at: row.observed_at,
        field: row.field,
        value: row.value,
      })) as unknown as PayeeObservation[];
      categories = categorise(observations);
    } catch (error) {
      // A corrupt row is an outage, not an unobserved field. Dropping it would quietly turn a fact into
      // an absence, which is the failure this whole module is built to prevent.
      console.log(
        JSON.stringify({
          level: "error",
          msg: "payee_observation_corrupt",
          error:
            error instanceof InvalidPayeeObservationError
              ? error.message
              : error instanceof Error
                ? error.message
                : String(error),
        }),
      );
      return c.json(PROBLEMS.payeeStoreCorrupt(), 503);
    }

    return c.json(
      {
        schema: PAYEE_CATEGORIES_SCHEMA,
        address,
        last_collected_at: lastCollectedAt,
        observation_count: categories.observations.length,
        labels: categories.labels,
        observations: categories.observations,
        disagreements: categories.disagreements,
      },
      200,
      {
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
        "x-paystage-observation-count": String(categories.observations.length),
      },
    );
  });

  return routes;
}

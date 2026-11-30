import { Hono } from "hono";

/**
 * `api.paystage.xyz/v1/intel402/*` — the three intelligence routes intel402.xyz prices
 * (2¢ seller, 3¢ category, 1¢ cost).
 *
 * STUB (#594 liveness commit): the router is mounted and empty; the three handlers, the
 * x402 price entries and the response body land in the following commits.
 */
export const intel402Routes = new Hono();

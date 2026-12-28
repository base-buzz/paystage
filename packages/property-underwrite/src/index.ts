/**
 * `@paystage/property-underwrite` — cross-county property collateral underwriting.
 *
 * Five public-record schemas (Ohio parcels, NY assessment rolls, Cook assessor values, East Baton Rouge
 * tax roll, NYC 311) normalised into one record; an assessment trajectory, a 311 distress index and owner
 * litigation flags computed from them; and a cross-county join that says which band it matched on.
 *
 * Every function here is pure and takes plain rows, so the same code runs on the warehouse's 17 GB CSV
 * stream and on a fixture in a test. The hosted route in `apps/hosted/src/routes/property.ts` is the
 * only place that reads storage.
 */

export * from "./types.js";
export * from "./normalise.js";
export * from "./sources.js";
export * from "./trajectory.js";
export * from "./distress.js";
export * from "./join.js";
export * from "./litigation.js";
export * from "./underwrite.js";

/**
 * RecordSeal source module: New York County, NY (Manhattan) — NYC Open Data
 * ACRIS real-property parcel + deed records.
 *
 * Public surface:
 *   - source constants and dataset URLs (source.js)
 *   - parseAcrisDocument / parseAcrisBundle / parseAcrisJson (parse.js)
 *   - normaliseAcrisRecord / normaliseAcrisRecords (normalise.js)
 *   - CATALOGUE_ENTRY (catalogue.js / catalogue.json)
 */

export * from "./source.js";
export * from "./parse.js";
export * from "./normalise.js";
export { CATALOGUE_ENTRY } from "./catalogue.js";

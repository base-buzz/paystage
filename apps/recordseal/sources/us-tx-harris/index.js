/**
 * RecordSeal source module — Harris County, TX.
 *
 * Public API:
 *   parseHcadTsv(text)                     -> HCAD TSV rows
 *   parseHcadAccount(bundle, ctx)          -> RecordSeal raw parcel record
 *   parseHcadBundle(input, ctx)            -> raw parcel records
 *   parseClerkSearchRowsHtml(html)         -> structured Clerk rows
 *   parseClerkRow(row, ctx)                -> RecordSeal raw deed record
 *   parseClerkSearchHtml(html, ctx)        -> raw deed records
 *   parseHarrisFixture(fixture, ctx)       -> { hcadRecords, clerkRecords, records }
 *   normaliseHcadRecord(raw)               -> canonical parcel record
 *   normaliseHcadRecords(raws)             -> canonical parcel records
 *   normaliseClerkRecord(raw)              -> canonical deed record
 *   normaliseClerkRecords(raws)            -> canonical deed records
 *   CATALOGUE_ENTRY / SOURCE / DATASET / CLERK / LICENCE
 */

export * from "./source.js";
export * from "./parse.js";
export * from "./normalise.js";
export { CATALOGUE_ENTRY } from "./catalogue.js";

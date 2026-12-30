/**
 * RecordSeal source module — Cook County, IL.
 *
 * Public API:
 *   parseBundle(fixture, context)          -> all raw records from a fixture bundle
 *   parseAssessorValues(input, context)    -> raw parcel records
 *   parseParcelAddresses(input, context)   -> raw parcel_address records
 *   parseRecorderDocuments(input, context) -> raw deed records
 *   normaliseRecords(rawRecords)           -> canonical parcel/deed records
 *   normaliseAssessorRecord(raw, address)  -> canonical parcel record
 *   normaliseDeedRecord(raw)               -> canonical deed record
 *   CATALOGUE_ENTRY / source / DATASETS / LICENCE / RECORDER
 */

import {
  parseAssessorValue,
  parseAssessorValues,
  parseBundle,
  parseParcelAddress,
  parseParcelAddresses,
  parseRecorderDocument,
  parseRecorderDocuments,
  sha256Hex,
  stableStringify,
} from "./parse.js";
import {
  formatPin,
  normaliseAddress,
  normaliseAddressRecord,
  normaliseAssessorRecord,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedRecord,
  normaliseInteger,
  normaliseNumber,
  normalisePin,
  normaliseRecords,
  normaliseText,
  normaliseUpper,
  pin10,
} from "./normalise.js";
import { CATALOGUE_ENTRY } from "./catalogue.js";
import * as source from "./source.js";

export {
  CATALOGUE_ENTRY,
  formatPin,
  normaliseAddress,
  normaliseAddressRecord,
  normaliseAssessorRecord,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedRecord,
  normaliseInteger,
  normaliseNumber,
  normalisePin,
  normaliseRecords,
  normaliseText,
  normaliseUpper,
  parseAssessorValue,
  parseAssessorValues,
  parseBundle,
  parseParcelAddress,
  parseParcelAddresses,
  parseRecorderDocument,
  parseRecorderDocuments,
  pin10,
  sha256Hex,
  source,
  stableStringify,
};

export const {
  COUNTY_FIPS,
  COUNTY_TIMEZONE,
  DATASETS,
  JURISDICTION,
  JURISDICTION_LABEL,
  LICENCE,
  LICENCE_RECORD_ID,
  RECORDER,
  SOURCE_CLASS,
  SOURCE_ID,
  SOURCE_NAME,
  SOURCE_VERSION,
} = source;

/** Parse and normalise a Cook County fixture bundle in one call. */
export function parseAndNormaliseBundle(fixture, context = {}) {
  return normaliseRecords(parseBundle(fixture, context));
}

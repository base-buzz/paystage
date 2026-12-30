/**
 * RecordSeal source module — San Diego County, CA.
 *
 * Public API:
 *   parseParcelLines(input, context)        -> RecordSeal raw records
 *   normaliseParcelRecord(raw)              -> canonical parcel record
 *   normaliseParcelRecords(rawRecords)      -> canonical parcel records
 *   parseAndNormaliseParcelLines(input, ctx)-> canonical parcel records
 *   CATALOGUE_ENTRY / SOURCE / DATASET / LICENCE / RECORDER
 */

import {
  extractAttributesFromFixture,
  parseParcelFeature,
  parseParcelLines,
  sha256Hex,
  stableStringify,
} from "./parse.js";
import {
  apn8,
  formatApn,
  normaliseAddress,
  normaliseApn,
  normaliseAssessorDate,
  normaliseAssessorYear,
  normaliseBaths,
  normaliseBedrooms,
  normaliseBoolean,
  normaliseDate,
  normaliseInteger,
  normaliseNumber,
  normaliseParcelRecord,
  normaliseParcelRecords,
  normaliseText,
  normaliseUpper,
} from "./normalise.js";
import { CATALOGUE_ENTRY } from "./catalogue.js";
import * as source from "./source.js";

export {
  CATALOGUE_ENTRY,
  apn8,
  extractAttributesFromFixture,
  formatApn,
  normaliseAddress,
  normaliseApn,
  normaliseAssessorDate,
  normaliseAssessorYear,
  normaliseBaths,
  normaliseBedrooms,
  normaliseBoolean,
  normaliseDate,
  normaliseInteger,
  normaliseNumber,
  normaliseParcelRecord,
  normaliseParcelRecords,
  normaliseText,
  normaliseUpper,
  parseParcelFeature,
  parseParcelLines,
  sha256Hex,
  source,
  stableStringify,
};

export const {
  COUNTY_FIPS,
  COUNTY_TIMEZONE,
  DATASET,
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

/** Parse and normalise in one call: ArcGIS response/fixture -> canonical records. */
export function parseAndNormaliseParcelLines(input, context = {}) {
  return parseParcelLines(input, context).map(normaliseParcelRecord);
}

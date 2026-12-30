/**
 * RecordSeal source module — Tarrant County, TX.
 *
 * Public API:
 *   parseParcelRows(input, context)          -> RecordSeal raw records
 *   normaliseParcelRecord(raw)               -> canonical parcel record
 *   normaliseParcelRecords(rawRecords)       -> canonical parcel records
 *   parseAndNormaliseParcelRows(input, ctx)  -> canonical parcel records
 *   CATALOGUE_ENTRY / SOURCE / DATASET / LICENCE / RECORDER
 */

import {
  extractAttributesFromFixture,
  parseParcelFeature,
  parseParcelRows,
  sha256Hex,
  stableStringify,
} from "./parse.js";
import {
  normaliseAccountNum,
  normaliseAddress,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedReference,
  normaliseInstrumentNo,
  normaliseInteger,
  normaliseNumber,
  normaliseObjectId,
  normaliseParcelRecord,
  normaliseParcelRecords,
  normalisePidn,
  normaliseTaxpin,
  normaliseText,
  normaliseUpper,
  normaliseYear,
} from "./normalise.js";
import { CATALOGUE_ENTRY } from "./catalogue.js";
import * as source from "./source.js";

export {
  CATALOGUE_ENTRY,
  extractAttributesFromFixture,
  normaliseAccountNum,
  normaliseAddress,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedReference,
  normaliseInstrumentNo,
  normaliseInteger,
  normaliseNumber,
  normaliseObjectId,
  normaliseParcelRecord,
  normaliseParcelRecords,
  normalisePidn,
  normaliseTaxpin,
  normaliseText,
  normaliseUpper,
  normaliseYear,
  parseParcelFeature,
  parseParcelRows,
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
export function parseAndNormaliseParcelRows(input, context = {}) {
  return parseParcelRows(input, context).map(normaliseParcelRecord);
}

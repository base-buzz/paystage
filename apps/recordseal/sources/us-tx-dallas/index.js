/**
 * RecordSeal source module — Dallas County, TX.
 *
 * Public API:
 *   parseDcadCertifiedRoll(input, context)  -> RecordSeal raw records
 *   parseAccountRecord(bundle, context)     -> one RecordSeal raw record
 *   normaliseAccountRecord(raw)             -> canonical parcel record
 *   normaliseAccountRecords(rawRecords)     -> canonical parcel records
 *   parseAndNormaliseDcadCertifiedRoll(inp) -> canonical parcel records
 *   CATALOGUE_ENTRY / SOURCE / DATASET / LICENCE / RECORDER
 */

import {
  extractAccountRowsFromFixture,
  parseAccountRecord,
  parseDcadCertifiedRoll,
  sha256Hex,
  stableStringify,
} from "./parse.js";
import {
  normaliseAccountNumber,
  normaliseAccountRecord,
  normaliseAccountRecords,
  normaliseAddress,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedDate,
  normaliseInteger,
  normaliseNumber,
  normalisePropertyCity,
  normaliseText,
  normaliseUpper,
  normaliseYear,
  normaliseZip,
  parseDeedReference,
} from "./normalise.js";
import { CATALOGUE_ENTRY } from "./catalogue.js";
import * as source from "./source.js";

export {
  CATALOGUE_ENTRY,
  extractAccountRowsFromFixture,
  normaliseAccountNumber,
  normaliseAccountRecord,
  normaliseAccountRecords,
  normaliseAddress,
  normaliseBoolean,
  normaliseDate,
  normaliseDeedDate,
  normaliseInteger,
  normaliseNumber,
  normalisePropertyCity,
  normaliseText,
  normaliseUpper,
  normaliseYear,
  normaliseZip,
  parseAccountRecord,
  parseDcadCertifiedRoll,
  parseDeedReference,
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

/** Parse and normalise in one call: fixture/bundle input -> canonical records. */
export function parseAndNormaliseDcadCertifiedRoll(input, context = {}) {
  return parseDcadCertifiedRoll(input, context).map(normaliseAccountRecord);
}

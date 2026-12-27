/**
 * The one schema the five counties are normalised into.
 *
 * Every field that carries a number also carries the reason to believe it: `provenance` names the
 * source, the record it came from, and the snapshot date. A record without provenance is not a
 * record this product will serve.
 */

/** The five public-record sources this product reads, plus the litigation source. */
export type SourceId =
  | "oh-parcels"
  | "ny-assessment-rolls"
  | "cook-assessor"
  | "ebrp-tax-roll"
  | "nyc-311"
  | "federal-dockets";

/**
 * Where one value came from.
 *
 * `source` is the dataset id from the product plan (`oh-parcels`, `ny-assessment-rolls`, …), `recordId`
 * is the row's own key in that source (a parcel id, a PIN, a 311 unique key), and `snapshot` is the date
 * of the capture the row was read from. `url` is the source's own page for the row when the source
 * publishes one, and is absent rather than guessed when it does not.
 */
export interface Provenance {
  source: SourceId;
  recordId: string;
  snapshot: string;
  url?: string;
}

/** One assessed value at one point in time, in whole dollars. */
export interface Assessment {
  /** The roll/tax year the value belongs to. */
  year: number;
  /** Total assessed value the county publishes, whole dollars. */
  assessed: number | null;
  /** Market/fair value when the county publishes one separately, whole dollars. */
  market: number | null;
  provenance: Provenance;
}

/** A named owner of the property, as the county writes it. */
export interface Owner {
  name: string;
  /** The key `ownerKey()` produces, used for the cross-county join. */
  key: string | null;
  provenance: Provenance;
}

/** A land-use classification the county publishes, with its own wording. */
export interface LandUse {
  code: string | null;
  description: string | null;
}

/** One normalised property record. */
export interface PropertyRecord {
  /** Stable within this answer: `<source>:<recordId>`. */
  id: string;
  /** The jurisdiction that wrote the row, e.g. `Cook County, Illinois`. */
  jurisdiction: string;
  /** Two-letter state code. */
  state: string;
  /** The county's own parcel/APN/PIN, as published. */
  parcelId: string | null;
  /** The address key (`addressKey()`), or null when the source has no address for this row. */
  addressKey: string | null;
  /** The address as the source wrote it. */
  address: string | null;
  /** The county's land-use code/description, when it publishes one. */
  use: LandUse | null;
  owners: Owner[];
  /** Newest first is not guaranteed here; the trajectory sorts. */
  assessments: Assessment[];
  provenance: Provenance;
}

/** One NYC 311 service request, kept to the fields a collateral read can use. */
export interface ServiceRequest {
  uniqueKey: string;
  createdAt: string;
  closedAt: string | null;
  agency: string | null;
  complaintType: string | null;
  descriptor: string | null;
  status: string | null;
  /** The borough-block-lot the request names, when the city supplies one. */
  bbl: string | null;
  incidentAddress: string | null;
  addressKey: string | null;
  borough: string | null;
  provenance: Provenance;
}

/** A docket party whose name matched an owner, with the docket it came from. */
export interface LitigationMatch {
  /** The owner name/key the docket party matched. */
  ownerName: string;
  ownerKey: string;
  caseName: string;
  caseNumber: string;
  court: string;
  caseId: string;
  /** The party name as the docket writes it. */
  partyName: string;
  url?: string;
  provenance: Provenance;
}

/** A refusal is a value: the source could not be read, and the record says which and why. */
export interface SourceRefusal {
  source: SourceId;
  reason: string;
}

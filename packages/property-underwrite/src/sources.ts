/**
 * The five county adapters: one function per source, each taking a parsed row (the source's own column
 * names, as strings) and returning the one normalised record.
 *
 * They are pure and take plain objects rather than files, so the same function runs on a 17 GB CSV
 * streamed from the warehouse and on a three-line fixture in the test suite. A field the source did not
 * supply is `null` with the record's `notes`-free shape saying so: never `""`, never `0`.
 *
 * The provenance is per record, and each adapter fills `recordId` with the source's own key:
 *   - Ohio parcels → the state parcel id (`39095-1002047`)
 *   - NY assessment rolls → the SWIS + print key (`010100:40.00-3-1`)
 *   - Cook assessor → the 14-digit PIN + year (`32213210090000:2020`)
 *   - EBRP tax roll → the property number + tax year (`278904:2022`)
 *   - NYC 311 → the request's `unique_key`
 */

import { addressKey, clean, ownerKey, parseAddress, personName } from "./normalise.js";
import type { Assessment, Owner, PropertyRecord, ServiceRequest, SourceId } from "./types.js";

/** The snapshot date every record of this build names when the caller has none more specific. */
export interface AdapterContext {
  /** Dated capture of the source, ISO date (`2026-12-26`). Required: an undated record is not a record. */
  snapshot: string;
  /** A per-source page the record can be checked at, when the source publishes one. */
  url?: string;
}

function int(value: string | null | undefined): number | null {
  const text = String(value ?? "").trim();
  if (text.length === 0) return null;
  const n = Number(text.replace(/[,$]/g, ""));
  return Number.isFinite(n) ? Math.round(n) : null;
}

function year(value: string | null | undefined): number | null {
  const match = /\b(19|20)\d{2}\b/.exec(String(value ?? ""));
  return match === null ? null : Number(match[0]);
}

function text(value: string | null | undefined): string | null {
  const out = String(value ?? "").trim();
  return out.length === 0 ? null : out;
}

function owner(name: string | null, provenance: PropertyRecord["provenance"]): Owner[] {
  if (name === null) return [];
  const cleaned = clean(name);
  if (cleaned.length === 0) return [];
  // Keep the comma for `ownerKey` (`WILSON, LEROYAL` → `LEROYAL WILSON`); display the cleaned form.
  return [{ name: cleaned, key: ownerKey(name), provenance }];
}

/**
 * Ohio parcels (`oh-parcels/parcels.csv`).
 *
 * One row is one CAMA parcel: the county's parcel id, its situs address, a land-use code, and the
 * `raw_json` attribute blob the ArcGIS layer carries. Ohio's file has **no assessed value** in the
 * columns this product reads, so `assessments` is empty rather than zero-filled: a zero would read as
 * "assessed at nothing", which is a very different answer from "this source does not say".
 */
export function ohioParcel(row: Record<string, string>, ctx: AdapterContext): PropertyRecord {
  const county = text(row.county);
  const parcelId = text(row.state_parcel_id) ?? text(row.local_parcel_id);
  const recordId = parcelId ?? text(row.global_id) ?? "unknown";
  const provenance = {
    source: "oh-parcels" as SourceId,
    recordId,
    snapshot: ctx.snapshot,
    ...(text(row.cama_data_site) ?? ctx.url ? { url: text(row.cama_data_site) ?? ctx.url } : {}),
  };

  const situs = text(row.situs_address_all);
  const luc = text(row.state_luc);
  const [lucCode, ...lucWords] = (luc ?? "").split(":");
  const use =
    luc === null
      ? null
      : {
          code: text(lucCode),
          description: lucWords.length > 0 ? text(lucWords.join(":")) : null,
        };

  // The Ohio parcel file carries no owner name column (the mailing fields are an address, not a
  // name), so `owners` is empty rather than copying the mailing address in as one.
  const owners: Owner[] = [];

  return {
    id: `oh-parcels:${recordId}`,
    jurisdiction: county === null ? "Ohio" : `${county} County, Ohio`,
    state: "OH",
    parcelId,
    addressKey: addressKey(situs),
    address: situs,
    use,
    owners,
    assessments: [],
    provenance,
  };
}

/**
 * New York property assessment rolls (`ny-property-assessment-rolls/rows.csv`).
 *
 * One row is one parcel on one municipality's roll for one `roll_year`, with the primary and up to four
 * additional owners split across columns, and the county's assessment total and full market value.
 * The row carries a whole assessment history by year, which is exactly the trajectory this product
 * sells.
 */
export function newYorkRoll(row: Record<string, string>, ctx: AdapterContext): PropertyRecord {
  const swis = text(row.swis_code);
  const printKey = text(row.print_key_code);
  const rollYear = year(row.roll_year);
  const recordId = [swis, printKey, rollYear === null ? null : String(rollYear)].filter((part) => part !== null).join(":") ||
    "unknown";
  const municipality = text(row.municipality_name);
  const county = text(row.county_name);
  const provenance = {
    source: "ny-assessment-rolls" as SourceId,
    recordId,
    snapshot: ctx.snapshot,
    ...(ctx.url !== undefined ? { url: ctx.url } : {}),
  };

  const address = [
    text(row.parcel_address_number),
    text(row.parcel_address_street),
    text(row.parcel_address_suff),
  ]
    .filter((part) => part !== null)
    .join(" ");

  const names: Array<string | null> = [
    personName(row.primary_owner_first_name, row.primary_owner_last_name, row.primary_owner_mi, row.primary_owner_suffix),
    personName(row.additional_owner_1_first, row.additional_owner_1_last_name, row.additional_owner_1_mi, row.additional_owner_1_suffix),
    personName(row.additional_owner_2_first, row.additional_owner_2_last_name, row.additional_owner_2_mi, row.additional_owner_2_suffix),
    personName(row.additional_owner_3_first, row.additional_owner_3_last_name, row.additional_owner_3_mi, row.additional_owner_3_suffix),
  ];
  const owners = names.flatMap((name) => owner(name, provenance));

  const assessed = int(row.assessment_total);
  const market = int(row.full_market_value);
  const assessments: Assessment[] =
    rollYear === null || (assessed === null && market === null)
      ? []
      : [{ year: rollYear, assessed, market, provenance }];

  const useCode = text(row.property_class);
  const useDescription = text(row.property_class_description);
  // The print key is only unique inside a municipality (SWIS); prefixing it keeps a parcel match from
  // crossing towns and still joins one parcel's rows across roll years.
  const parcelId = printKey === null ? null : swis === null ? printKey : `${swis}:${printKey}`;

  return {
    id: `ny-assessment-rolls:${recordId}`,
    jurisdiction:
      county === null
        ? "New York"
        : `${county} County${municipality === null ? "" : `, ${municipality}`}, New York`,
    state: "NY",
    parcelId,
    addressKey: addressKey(address),
    address: address.length > 0 ? address : null,
    use: useCode === null && useDescription === null ? null : { code: useCode, description: useDescription },
    owners,
    assessments,
    provenance,
  };
}

/**
 * Cook County assessor assessed values (`cook-assessor-assessed-values/rows.csv`).
 *
 * One row is one PIN in one year with three stages of the assessment: what the assessor mailed, what it
 * certified, and what the Board of Review decided. The trajectory uses the **board** total when it is
 * present (the final number a tax bill is built from), else certified, else mailed, and records which
 * stage it took in the provenance's `recordId` suffix so a buyer can tell a final value from a proposed
 * one.
 *
 * The file has no situs address and no owner name: Cook publishes those in different datasets, so this
 * record has `addressKey: null` and no owners rather than copying a mailing address in as the situs.
 */
export function cookAssessor(row: Record<string, string>, ctx: AdapterContext): PropertyRecord {
  const pin = text(row.pin);
  const rowYear = year(row.year);
  const recordId = [pin ?? "unknown", rowYear === null ? "unknown" : String(rowYear)].join(":");
  const township = text(row.township_name);
  const provenance = {
    source: "cook-assessor" as SourceId,
    recordId,
    snapshot: ctx.snapshot,
    ...(ctx.url !== undefined ? { url: ctx.url } : {}),
  };

  const board = int(row.board_tot);
  const certified = int(row.certified_tot);
  const mailed = int(row.mailed_tot);
  const assessed = board !== null && board > 0 ? board : certified !== null && certified > 0 ? certified : mailed;
  const stage = board !== null && board > 0 ? "board" : certified !== null && certified > 0 ? "certified" : "mailed";
  const assessments: Assessment[] =
    rowYear === null || assessed === null
      ? []
      : [
          {
            year: rowYear,
            assessed,
            market: null,
            provenance: { ...provenance, recordId: `${recordId}:${stage}` },
          },
        ];

  const taxClass = text(row.class);
  return {
    id: `cook-assessor:${recordId}`,
    jurisdiction: township === null ? "Cook County, Illinois" : `Cook County, Illinois (${township})`,
    state: "IL",
    parcelId: pin,
    addressKey: null,
    address: null,
    // Cook's `class` is a tax-class code (202 residential, 517 commercial …), not a land use; it is
    // reported as the code with no description invented.
    use: taxClass === null ? null : { code: taxClass, description: null },
    owners: [],
    assessments,
    provenance,
  };
}

/**
 * East Baton Rouge Parish tax roll (`ebrp-tax-roll/rows.csv`).
 *
 * One row is one assessment on the parish tax roll, with the taxpayer name, the physical parcel
 * address, the structure use and the fair-market / assessed values. `total_value` is the assessed
 * total before exemptions and `fair_market_val` is the parish's market value; both are kept whole
 * dollars. The columns are the Socrata field names from `data.brla.gov/resource/myfc-nh6n`.
 *
 * `parcel_address` is the physical situs. The taxpayer mailing address (`taxpayer_addr_1`) is
 * deliberately not used as the property address: a cross-county join on a mailing address would
 * attach one owner's other properties to this one.
 */
export function ebrpTaxRoll(row: Record<string, string>, ctx: AdapterContext, line = "0"): PropertyRecord {
  const propertyNumber = text(row.assessment_no) ?? text(row.assessment_no_new);
  const taxYear = year(row.tax_year);
  const recordId = [propertyNumber ?? "unknown", taxYear === null ? "unknown" : String(taxYear), line].join(":");
  const provenance = {
    source: "ebrp-tax-roll" as SourceId,
    recordId,
    snapshot: ctx.snapshot,
    ...(ctx.url !== undefined ? { url: ctx.url } : {}),
  };

  const address = text(row.parcel_address);
  const assessed = int(row.total_value);
  const market = int(row.fair_market_val);
  const assessments: Assessment[] =
    taxYear === null || (assessed === null && market === null)
      ? []
      : [{ year: taxYear, assessed, market, provenance }];

  const taxpayer = text(row.taxpayer_name);
  const structure = text(row.structure_use);
  const unitType = text(row.unit_type);

  return {
    id: `ebrp-tax-roll:${recordId}`,
    jurisdiction: "East Baton Rouge Parish, Louisiana",
    state: "LA",
    parcelId: propertyNumber,
    addressKey: addressKey(address),
    address,
    use: structure === null && unitType === null ? null : { code: unitType, description: structure },
    owners: owner(taxpayer, provenance),
    assessments,
    provenance,
  };
}

/**
 * NYC 311 service requests (`nyc-311/rows.csv`).
 *
 * One row is one request. `bbl` (borough-block-lot) is the join to a parcel when the city supplies it;
 * `incident_address` is the human address and `addressKey` normalises it for the cross-county join.
 * A row with neither is still a request, so it is kept with `addressKey: null` and the borough.
 */
export function nyc311(row: Record<string, string>, ctx: AdapterContext): ServiceRequest {
  const uniqueKey = text(row.unique_key) ?? "unknown";
  const provenance = {
    source: "nyc-311" as SourceId,
    recordId: uniqueKey,
    snapshot: ctx.snapshot,
    ...(ctx.url !== undefined ? { url: ctx.url } : {}),
  };
  const address = text(row.incident_address);
  return {
    uniqueKey,
    createdAt: text(row.created_date) ?? "",
    closedAt: text(row.closed_date),
    agency: text(row.agency),
    complaintType: text(row.complaint_type),
    descriptor: text(row.descriptor),
    status: text(row.status),
    bbl: text(row.bbl),
    incidentAddress: address,
    addressKey: addressKey(address),
    borough: text(row.borough),
    provenance,
  };
}

/** Parse an address into its parts, for a caller that wants the unit separately. Exported for the route. */
export { parseAddress };

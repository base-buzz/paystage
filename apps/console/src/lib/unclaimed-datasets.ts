import registry from "./unclaimed-datasets.generated.json";

/**
 * #1954 — the state dataset access registry, mirrored from R857 (read 2026-12-24).
 *
 * The query-class manifest (`unclaimed-query-class.ts`) describes how a state's **public search**
 * answers (get / post / session / js-app / blocked). This registry is a different fact: whether the
 * **dataset** behind the search can be downloaded at all. Texas is the first measured row.
 *
 * R857 found `data.texas.gov 3un9-h9it` is a `blobby` view whose only blob is a 1,112-byte README
 * (`Unclaimed_Property_ReadMe.txt`); the rows API answers HTTP 410. Access is by email request to
 * up.dbrequests@cpa.texas.gov with the required contact details, the returned file is a zip of text
 * files by report year refreshed during the first 7 working days of each month, and the public
 * search is at ClaimItTexas.org. No row count and no owner columns are downloadable, so Texas is
 * not a free file and not a second free observation.
 *
 * Every row in this registry states its `access_class`; `datasetAccessGaps` and the module-level
 * check make a row without a class fail at import rather than render an unlabelled one. The JSON is
 * the paystage mirror of the R857 ops capture — the ops data already exists (repo=ops); this file is
 * the paystage label/registry half.
 */

export type DatasetAccessClass = "download" | "api" | "request-only" | "search-only";

export interface DatasetAccessClassMeta {
  id: DatasetAccessClass;
  label: string;
  definition: string;
}

export interface DatasetRecord {
  state: string;
  state_name: string;
  dataset: string;
  dataset_id: string;
  url: string;
  access_class: DatasetAccessClass;
  access_class_reason: string;
  view_type: string;
  blob_filename: string;
  blob_bytes: number;
  blob_mime_type: string;
  rows_api_url: string;
  rows_api_status: string;
  downloadable: boolean;
  row_count_downloadable: boolean;
  owner_columns_downloadable: boolean;
  free_observation: boolean;
  second_free_observation: boolean;
  readme_only_blob: boolean;
  request_email: string;
  required_contact_details: readonly string[];
  delivery: string;
  refresh: string;
  search_site: string;
  search_url: string;
  read_date: string;
  access_note: string;
  licence_citation: string;
  page_description: string;
  readme: string;
}

export interface DatasetRegistry {
  id: string;
  title: string;
  read_date: string;
  read_at: string;
  source: string;
  class_order: DatasetAccessClass[];
  classes: DatasetAccessClassMeta[];
  datasets: DatasetRecord[];
}

const data = registry as unknown as DatasetRegistry;

export const DATASET_REGISTRY_ID = data.id;
export const DATASET_REGISTRY_TITLE = data.title;
export const DATASET_READ_DATE = data.read_date;
export const DATASET_READ_AT = data.read_at;
export const DATASET_SOURCE = data.source;
export const DATASET_CLASS_ORDER = data.class_order;
export const DATASET_CLASSES = data.classes;
export const DATASETS = data.datasets;

export const DATASET_CLASS_LABELS = Object.fromEntries(
  DATASET_CLASSES.map((entry) => [entry.id, entry.label]),
) as Record<DatasetAccessClass, string>;

export const DATASET_BY_STATE = new Map(DATASETS.map((dataset) => [dataset.state, dataset]));

/**
 * A registry row without an access class is not a row this page may show. Missing and unknown classes
 * are both gaps; `download` / `api` are valid classes, so the Texas-specific test is what keeps Texas
 * from being relabelled as one of them.
 */
export function datasetAccessGaps(
  rows: ReadonlyArray<Partial<DatasetRecord>>,
  allowed: readonly string[] = DATASET_CLASS_ORDER,
): string[] {
  const gaps: string[] = [];
  for (const row of rows) {
    const label = typeof row.state === "string" && row.state.trim() ? row.state.trim() : "(no state)";
    if (typeof row.access_class !== "string" || row.access_class.trim() === "") {
      gaps.push(`${label}: no access_class`);
      continue;
    }
    if (!allowed.includes(row.access_class)) {
      gaps.push(`${label}: access_class "${row.access_class}" is not one of ${allowed.join(", ")}`);
    }
  }
  return gaps;
}

/**
 * Fail at import, not at render: the page iterates this registry, and an unlabelled row would show as
 * an empty badge. A dropped class is a broken registry, not a cosmetic gap.
 */
const registryGaps = datasetAccessGaps(DATASETS);
if (registryGaps.length > 0) {
  throw new Error(`unclaimed dataset access registry is invalid: ${registryGaps.join("; ")}`);
}

function requireDataset(state: string): DatasetRecord {
  const dataset = DATASET_BY_STATE.get(state);
  if (!dataset) throw new Error(`unclaimed dataset access registry has no ${state} row`);
  return dataset;
}

/** The Texas row the `/unclaimed` registry renders with `data-texas-access-class="request-only"`. */
export const TEXAS_DATASET = requireDataset("TX");

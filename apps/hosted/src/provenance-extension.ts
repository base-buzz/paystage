/**
 * `paystage.provenance` — PayStage's own convention for saying which dataset an answer was derived
 * from. x402 v1/v2 define no provenance field and none of the nine extension specs carries a
 * dataset source, version or as-of date (R780, measured 2026-12-21 against coinbase/x402 main
 * `26119fd9`), so this is NOT an x402 standard: it is a custom extension carried under
 * `PaymentRequired.extensions`, and x402scan/vAPI Call read only `bazaar` until they preserve
 * unknown keys (#1527, R501). The readable half therefore travels in the route `description` for
 * discoverers that strip unknown extensions.
 *
 * The payload shape is exactly `{ source, datasetVersion, as_of, snapshotId }`. The JSON Schema and
 * the two-track explanation live in `docs/specs/provenance-extension.md` and are served at
 * `https://paystage.xyz/specs/paystage-provenance-1.schema.json`.
 *
 * `INTEL402_SNAPSHOT_SHA256` is the sha256 of the committed snapshot bytes. It is a constant because
 * the Worker bundle cannot hash its own imported JSON at request time; `scripts/check-provenance-
 * extension.mjs` recomputes it from the file and fails when the snapshot is regenerated without
 * updating the id, so this literal cannot silently drift.
 */
import PROVENANCE_SCHEMA from "./paystage-provenance-1.schema.json";

export const PROVENANCE_EXTENSION_KEY = "paystage.provenance";

export const PROVENANCE_SCHEMA_URL = "https://paystage.xyz/specs/paystage-provenance-1.schema.json";

export const PROVENANCE_JSON_SCHEMA = PROVENANCE_SCHEMA as Record<string, unknown>;

export const INTEL402_SNAPSHOT_PATH = "apps/hosted/src/intel402-snapshot.generated.json";

export const INTEL402_SNAPSHOT_SHA256 =
  "4af8349e2eb3c0c6afcf15543f46e6626d6b14d44e6fefd14fb132bb37b8147f";

const INTEL402_DATASET_SLUG = "intel402-seller-snapshot";
const INTEL402_SNAPSHOT_SCHEMA = "intel402-seller-snapshot/v2";
const INTEL402_SNAPSHOT_AS_OF = "2026-12-01";

/** `slug@date#sha256:<64 hex>` — the same shape #669 gives every served record's snapshot_id. */
export const INTEL402_PROVENANCE = {
  source: INTEL402_SNAPSHOT_PATH,
  datasetVersion: INTEL402_SNAPSHOT_SCHEMA,
  as_of: INTEL402_SNAPSHOT_AS_OF,
  snapshotId: `${INTEL402_DATASET_SLUG}@${INTEL402_SNAPSHOT_AS_OF}#sha256:${INTEL402_SNAPSHOT_SHA256}`,
} as const;

/** The derived-data routes that must carry `paystage.provenance` (checked by scripts/check-provenance-extension.mjs). */
export const DERIVED_DATA_ROUTES = [
  "POST /v1/intel402/seller",
  "POST /v1/intel402/category",
  "POST /v1/intel402/cost",
] as const;

/** A readable provenance sentence for discoverers that display only the resource `description`. */
export function provenanceDescription(question: string): string {
  return `${question} Derived from PayStage intel402 snapshot (datasetVersion ${INTEL402_PROVENANCE.datasetVersion}, as_of ${INTEL402_PROVENANCE.as_of}); exact id in ${PROVENANCE_EXTENSION_KEY}.`;
}

/** Attach the four-field object under `extensions["paystage.provenance"]` beside the bazaar extension. */
export function withProvenance<T extends Record<string, unknown>>(
  extensions: T,
): T & { [PROVENANCE_EXTENSION_KEY]: typeof INTEL402_PROVENANCE } {
  return { ...extensions, [PROVENANCE_EXTENSION_KEY]: INTEL402_PROVENANCE };
}

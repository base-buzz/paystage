/**
 * The provenance block the two derived endpoints serve — #964.
 *
 * Both routes serve a payload derived from a committed artefact. Each response carries the same three-field
 * block so a saved copy can say where the numbers came from, which bytes of that source they came from, and
 * when the source was read:
 *
 *   { source: "apps/console/src/lib/<artefact>.json", version: "<sha256[0..12)>", readDate: "YYYY-MM-DD" }
 *
 * `version` is the sha256 of the artefact's bytes, computed by `scripts/gen-derived-provenance.mjs` at build
 * time (the app's `prebuild`) into `derived-provenance.generated.json`. `readDate` is copied from the
 * artefact's own date field by the same generator. **Nothing here is a literal**: this module only selects
 * the three served fields out of the generated sidecar, so the sidecar's `readDateField` bookkeeping never
 * reaches the wire and a route cannot add a fourth field.
 *
 * The endpoint list is closed on purpose. A third derived endpoint gets a block by being added to
 * `scripts/lib/derived-provenance.mjs` and to this union — not by typing one here.
 */

import GENERATED from "@/lib/derived-provenance.generated.json";

/** The endpoints the provenance block covers. */
export type DerivedEndpoint = "/api/provider-resources" | "/api/market/chain-split";

/** The exact shape on the wire. Three fields, fixed names, no extras. */
export interface EndpointProvenance {
  /** Repo-relative path of the committed artefact this payload was derived from. */
  source: string;
  /** First 12 hex characters of the sha256 of that artefact's bytes, computed at build time. */
  version: string;
  /** The date the artefact's own date field names, `YYYY-MM-DD`. */
  readDate: string;
}

type Generated = {
  schema: string;
  endpoints: Record<string, EndpointProvenance & { readDateField?: string }>;
};

const SIDECAR = GENERATED as Generated;

/**
 * The served block for one endpoint. It throws when the sidecar has no block — a route that loses its
 * provenance fails to build rather than serving a payload without one.
 */
export function endpointProvenance(endpoint: DerivedEndpoint): EndpointProvenance {
  const block = SIDECAR.endpoints[endpoint];
  if (!block) throw new Error(`derived provenance: no block for ${endpoint} — run scripts/gen-derived-provenance.mjs`);
  return { source: block.source, version: block.version, readDate: block.readDate };
}
